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
    private readonly PackageReader _packageReader = new() { ReadEntryBytes = false };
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
        var extension = Path.GetExtension(options.InputPath);
        using var stream = File.Open(options.InputPath, FileMode.Open, FileAccess.Read, FileShare.Read);
        using var reader = new BinaryReader(stream, Encoding.UTF8, leaveOpen: false);

        var magic = ReadPackageMagic(reader);
        if (!IsValidPackageMagic(extension, magic))
            throw new BridgeException("INVALID_PACKAGE", "文件魔术字与扩展名不匹配");

        Package package;
        try
        {
            stream.Seek(0, SeekOrigin.Begin);
            package = _packageReader.ReadFrom(reader);
        }
        catch (Exception exception) when (exception is not BridgeException)
        {
            throw new BridgeException("INVALID_PACKAGE", "无法解析文件", exception);
        }

        ValidatePackageEntries(package, stream.Length);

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
            stream.Seek((long)package.HeaderSize + entry.Offset, SeekOrigin.Begin);
            var entryBytes = ReadExactBytes(reader, entry.Length);

            WriteFileIfMissing(destinations[index], entryBytes);
            progress.Advance();

            if (options.ConvertTex && entry.Type == EntryType.Tex)
            {
                try
                {
                    ConvertTextureBytes(entryBytes, Path.Combine(
                        Path.GetDirectoryName(destinations[index])!,
                        Path.GetFileNameWithoutExtension(destinations[index])));
                }
                catch (BridgeException exception)
                {
                    Console.Error.WriteLine($"跳过无法转换的纹理 {entry.FullPath}: {exception}");
                }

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
        WriteFileIfMissing(copiedTexturePath, textureBytes);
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
        ImageResult result;
        string infoJson;
        try
        {
            using var memoryStream = new MemoryStream(textureBytes, writable: false);
            using var reader = new BinaryReader(memoryStream, Encoding.UTF8, leaveOpen: false);
            texture = _texReader.ReadFrom(reader);
            result = _texConverter.ConvertToImage(texture);
            infoJson = _texInfoGenerator.GenerateInfo(texture);
        }
        catch (Exception exception) when (exception is not BridgeException)
        {
            throw new BridgeException("EXTRACTION_FAILED", "无法转换 TEX 文件", exception);
        }

        WriteFileIfMissing($"{outputBasePath}.{result.Format.GetFileExtension()}", result.Bytes);
        WriteTextFileIfMissing($"{outputBasePath}.tex-json", infoJson);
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
            if (!document.RootElement.TryGetProperty("preview", out var previewElement)
                || previewElement.ValueKind != JsonValueKind.String)
                return;

            var preview = previewElement.GetString();
            if (string.IsNullOrWhiteSpace(preview))
                return;

            var previewPath = ResolveSafeEntryPath(inputDirectory, preview);
            if (File.Exists(previewPath))
                WriteFileIfMissing(Path.Combine(outputRoot, Path.GetFileName(previewPath)), File.ReadAllBytes(previewPath));
        }
        catch (Exception exception) when (exception is JsonException or BridgeException)
        {
            // project.json 本身仍然有效可复制；预览图字段无效或路径异常时按计划直接跳过。
        }
    }

    public static string ResolveSafeEntryPath(string outputRoot, string entryPath)
    {
        if (string.IsNullOrWhiteSpace(entryPath) || Path.IsPathRooted(entryPath))
            throw new BridgeException("PATH_TRAVERSAL", "包内路径无效");

        var normalizedEntry = entryPath.Replace('/', Path.DirectorySeparatorChar)
            .Replace('\\', Path.DirectorySeparatorChar);
        var depth = 0;
        foreach (var segment in normalizedEntry.Split(Path.DirectorySeparatorChar, StringSplitOptions.RemoveEmptyEntries))
        {
            if (segment == ".")
                continue;
            if (segment == "..")
            {
                depth--;
                if (depth < 0)
                    throw new BridgeException("PATH_TRAVERSAL", "包内路径越过输出目录");
            }
            else
            {
                depth++;
            }
        }

        var fullRoot = Path.GetFullPath(outputRoot);
        var rootPrefix = Path.EndsInDirectorySeparator(fullRoot)
            ? fullRoot
            : fullRoot + Path.DirectorySeparatorChar;
        var candidate = Path.GetFullPath(Path.Combine(rootPrefix, normalizedEntry));

        if (!candidate.StartsWith(rootPrefix, PathComparison))
            throw new BridgeException("PATH_TRAVERSAL", "包内路径越过输出目录");

        return candidate;
    }

    private static string ReadPackageMagic(BinaryReader reader)
    {
        try
        {
            if (reader.BaseStream.Length < sizeof(int))
                throw new BridgeException("INVALID_PACKAGE", "无法解析文件");

            var size = reader.ReadInt32();
            if (size <= 0 || size > 32)
                throw new BridgeException("INVALID_PACKAGE", "无法解析文件");

            var bytes = reader.ReadBytes(size);
            if (bytes.Length < size)
                throw new BridgeException("INVALID_PACKAGE", "无法解析文件");

            return Encoding.UTF8.GetString(bytes);
        }
        catch (Exception exception) when (exception is not BridgeException)
        {
            throw new BridgeException("INVALID_PACKAGE", "无法解析文件", exception);
        }
    }

    private static void ValidatePackageEntries(Package package, long streamLength)
    {
        foreach (var entry in package.Entries)
        {
            if (entry.Offset < 0 || entry.Length < 0)
                throw new BridgeException("INVALID_PACKAGE", "无法解析文件");

            var endOffset = (long)package.HeaderSize + entry.Offset + entry.Length;
            if (endOffset > streamLength)
                throw new BridgeException("INVALID_PACKAGE", "无法解析文件");
        }
    }

    private static byte[] ReadExactBytes(BinaryReader reader, int length)
    {
        var bytes = reader.ReadBytes(length);
        if (bytes.Length < length)
            throw new BridgeException("INVALID_PACKAGE", "无法解析文件");

        return bytes;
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

    private static void WriteTextFileIfMissing(string path, string content)
    {
        if (!File.Exists(path))
            WriteNewTextFile(path, content);
    }
}
