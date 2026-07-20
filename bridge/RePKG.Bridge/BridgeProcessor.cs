using System.Text;
using System.Text.Json;
using RePKG.Application.Package;
using RePKG.Application.Texture;
using RePKG.Core.Package;
using RePKG.Core.Package.Enums;
using RePKG.Core.Texture;

namespace RePKG.Bridge;

public sealed class BridgeProcessor(IBridgeEventSink events)
{
    private static readonly StringComparison PathComparison = StringComparison.OrdinalIgnoreCase;
    private readonly PackageReader _packageReader = new();
    private readonly TexReader _texReader = TexReader.Default;
    private readonly TexToImageConverter _texConverter = new();
    private readonly TexJsonInfoGenerator _texInfoGenerator = new();

    public void Extract(ExtractionOptions options)
    {
        ValidateInput(options.InputPath);

        try
        {
            var extension = Path.GetExtension(options.InputPath);
            if (extension.Equals(".tex", StringComparison.OrdinalIgnoreCase))
                ExtractTexture(options);
            else
                ExtractPackage(options);
        }
        catch (BridgeException)
        {
            throw;
        }
        catch (UnauthorizedAccessException exception)
        {
            throw new BridgeException("OUTPUT_ACCESS_DENIED", "无法写入输出目录", exception);
        }
        catch (IOException exception)
        {
            throw new BridgeException("EXTRACTION_FAILED", "提取文件时发生读写错误", exception);
        }
    }

    public static BridgeException MapUnexpectedException(Exception exception) => exception switch
    {
        BridgeException bridgeException => bridgeException,
        UnauthorizedAccessException => new BridgeException("OUTPUT_ACCESS_DENIED", "无法写入输出目录", exception),
        _ => new BridgeException("EXTRACTION_FAILED", "提取失败", exception)
    };

    private void ExtractPackage(ExtractionOptions options)
    {
        Package package;
        try
        {
            using var stream = File.Open(options.InputPath, FileMode.Open, FileAccess.Read, FileShare.Read);
            using var reader = new BinaryReader(stream, Encoding.UTF8, leaveOpen: false);
            package = _packageReader.ReadFrom(reader);
        }
        catch (Exception exception) when (exception is not BridgeException)
        {
            throw new BridgeException("INVALID_PACKAGE", "无法解析文件", exception);
        }

        var extension = Path.GetExtension(options.InputPath);
        if (!IsValidPackageMagic(extension, package.Magic))
            throw new BridgeException("INVALID_PACKAGE", "文件魔术字与扩展名不匹配");

        var outputRoot = Path.GetFullPath(options.OutputPath);
        var destinations = package.Entries
            .Select(entry => ResolveSafeEntryPath(outputRoot, entry.FullPath))
            .ToArray();
        var conversionCount = options.ConvertTex
            ? package.Entries.Count(entry => entry.Type == EntryType.Tex)
            : 0;
        var totalSteps = package.Entries.Count + conversionCount + (options.CopyProject ? 1 : 0);
        var progress = new ProgressTracker(totalSteps, events);

        Directory.CreateDirectory(outputRoot);
        progress.Started();

        for (var index = 0; index < package.Entries.Count; index++)
        {
            var entry = package.Entries[index];
            WriteNewFile(destinations[index], entry.Bytes);
            progress.Advance();

            if (options.ConvertTex && entry.Type == EntryType.Tex)
            {
                ConvertTextureBytes(entry.Bytes, Path.Combine(
                    Path.GetDirectoryName(destinations[index])!,
                    Path.GetFileNameWithoutExtension(destinations[index])));
                progress.Advance();
            }
        }

        if (options.CopyProject)
        {
            CopyProjectFiles(options.InputPath, outputRoot);
            progress.Advance();
        }

        events.Send(new BridgeEvent { Type = "completed", OutputPath = outputRoot });
    }

    private void ExtractTexture(ExtractionOptions options)
    {
        var outputRoot = Path.GetFullPath(options.OutputPath);
        var totalSteps = options.ConvertTex ? 2 : 1;
        var progress = new ProgressTracker(totalSteps, events);
        var textureBytes = File.ReadAllBytes(options.InputPath);

        Directory.CreateDirectory(outputRoot);
        progress.Started();

        var copiedTexturePath = Path.Combine(outputRoot, Path.GetFileName(options.InputPath));
        WriteNewFile(copiedTexturePath, textureBytes);
        progress.Advance();

        if (options.ConvertTex)
        {
            ConvertTextureBytes(textureBytes, Path.Combine(outputRoot, Path.GetFileNameWithoutExtension(options.InputPath)));
            progress.Advance();
        }

        events.Send(new BridgeEvent { Type = "completed", OutputPath = outputRoot });
    }

    private void ConvertTextureBytes(byte[] textureBytes, string outputBasePath)
    {
        ITex texture;
        try
        {
            using var memoryStream = new MemoryStream(textureBytes, writable: false);
            using var reader = new BinaryReader(memoryStream, Encoding.UTF8, leaveOpen: false);
            texture = _texReader.ReadFrom(reader);
        }
        catch (Exception exception)
        {
            throw new BridgeException("EXTRACTION_FAILED", "无法转换 TEX 文件", exception);
        }

        try
        {
            var result = _texConverter.ConvertToImage(texture);
            WriteNewFile($"{outputBasePath}.{result.Format.GetFileExtension()}", result.Bytes);
            WriteNewTextFile($"{outputBasePath}.tex-json", _texInfoGenerator.GenerateInfo(texture));
        }
        catch (Exception exception) when (exception is not BridgeException)
        {
            throw new BridgeException("EXTRACTION_FAILED", "无法转换 TEX 文件", exception);
        }
    }

    private static void CopyProjectFiles(string inputPath, string outputRoot)
    {
        var inputDirectory = Path.GetDirectoryName(Path.GetFullPath(inputPath));
        if (inputDirectory is null)
            return;

        var projectPath = Path.Combine(inputDirectory, "project.json");
        if (!File.Exists(projectPath))
            return;

        WriteFileIfMissing(Path.Combine(outputRoot, "project.json"), File.ReadAllBytes(projectPath));

        try
        {
            using var document = JsonDocument.Parse(File.ReadAllText(projectPath));
            if (!document.RootElement.TryGetProperty("preview", out var previewElement))
                return;

            var preview = previewElement.GetString();
            if (string.IsNullOrWhiteSpace(preview))
                return;

            var previewPath = ResolveSafeEntryPath(inputDirectory, preview);
            if (File.Exists(previewPath))
                WriteFileIfMissing(Path.Combine(outputRoot, Path.GetFileName(previewPath)), File.ReadAllBytes(previewPath));
        }
        catch (JsonException)
        {
            // project.json 本身仍然有效可复制；无法读取预览图时按计划直接跳过。
        }
    }

    internal static string ResolveSafeEntryPath(string outputRoot, string entryPath)
    {
        if (string.IsNullOrWhiteSpace(entryPath) || Path.IsPathRooted(entryPath))
            throw new BridgeException("PATH_TRAVERSAL", "包内路径无效");

        var normalizedEntry = entryPath.Replace('/', Path.DirectorySeparatorChar)
            .Replace('\\', Path.DirectorySeparatorChar);
        var normalizedRoot = Path.GetFullPath(outputRoot)
            .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        var candidate = Path.GetFullPath(Path.Combine(normalizedRoot, normalizedEntry));
        var rootPrefix = normalizedRoot + Path.DirectorySeparatorChar;

        if (!candidate.StartsWith(rootPrefix, PathComparison))
            throw new BridgeException("PATH_TRAVERSAL", "包内路径越过输出目录");

        return candidate;
    }

    private static bool IsValidPackageMagic(string extension, string magic)
    {
        var expectedPrefix = extension.Equals(".mpkg", StringComparison.OrdinalIgnoreCase)
            ? "PKGM"
            : "PKGV";
        return magic.Length == 8
            && magic.StartsWith(expectedPrefix, StringComparison.Ordinal)
            && magic[4..].All(char.IsAsciiDigit);
    }

    private static void ValidateInput(string inputPath)
    {
        if (!File.Exists(inputPath))
            throw new BridgeException("INPUT_NOT_FOUND", "输入文件不存在");

        var extension = Path.GetExtension(inputPath);
        if (!extension.Equals(".pkg", StringComparison.OrdinalIgnoreCase)
            && !extension.Equals(".mpkg", StringComparison.OrdinalIgnoreCase)
            && !extension.Equals(".tex", StringComparison.OrdinalIgnoreCase))
        {
            throw new BridgeException("UNSUPPORTED_FORMAT", "不支持的文件格式");
        }
    }

    private static void WriteNewFile(string path, byte[] bytes)
    {
        var directory = Path.GetDirectoryName(path);
        if (directory is not null)
            Directory.CreateDirectory(directory);

        using var stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        stream.Write(bytes);
    }

    private static void WriteNewTextFile(string path, string content)
    {
        var directory = Path.GetDirectoryName(path);
        if (directory is not null)
            Directory.CreateDirectory(directory);

        using var stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        using var writer = new StreamWriter(stream, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
        writer.Write(content);
    }

    private static void WriteFileIfMissing(string path, byte[] bytes)
    {
        if (!File.Exists(path))
            WriteNewFile(path, bytes);
    }
}
