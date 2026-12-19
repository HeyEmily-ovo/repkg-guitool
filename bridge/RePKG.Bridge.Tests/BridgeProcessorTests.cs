using RePKG.Application.Package;
using RePKG.Application.Texture;
using RePKG.Application.Texture.Helpers;
using RePKG.Core.Package;
using RePKG.Core.Package.Enums;
using SixLabors.ImageSharp;
using SixLabors.ImageSharp.PixelFormats;
using Xunit;

namespace RePKG.Bridge.Tests;

public sealed class BridgeProcessorTests
{
    [Theory]
    [InlineData(".pkg", "PKGV0001")]
    [InlineData(".pkg", "PKGV0005")]
    [InlineData(".pkg", "PKGV0022")]
    [InlineData(".mpkg", "PKGM0019")]
    public void 提取包并转换纹理时输出完整且进度单调(string extension, string magic)
    {
        using var fixture = new TempFixture();
        var texBytes = CreateTextureBytes();
        var input = fixture.CreatePackage($"中文壁纸{extension}", magic,
        [
            ("scene.json", "{}"u8.ToArray()),
            ("materials/主纹理.tex", texBytes)
        ]);
        var output = fixture.PathOf("输出");
        var sink = new CollectingSink();

        new BridgeProcessor(sink).Extract(new ExtractionOptions(input, output, true, false));

        Assert.True(File.Exists(System.IO.Path.Combine(output, "scene.json")));
        Assert.True(File.Exists(System.IO.Path.Combine(output, "materials", "主纹理.tex")));
        Assert.True(File.Exists(System.IO.Path.Combine(output, "materials", "主纹理.png")));
        Assert.True(File.Exists(System.IO.Path.Combine(output, "materials", "主纹理.tex-json")));
        Assert.Equal("started", sink.Events.First().Type);
        Assert.Equal("completed", sink.Events.Last().Type);
        var percents = sink.Events.Where(item => item.Type == "progress").Select(item => item.Percent!.Value).ToArray();
        Assert.Equal(percents.Order().ToArray(), percents);
        Assert.Equal(100, percents.Last());
    }

    [Theory]
    [InlineData(".pkg", "PKGM0019")]
    [InlineData(".mpkg", "PKGV0005")]
    [InlineData(".pkg", "PKGVABCD")]
    [InlineData(".pkg", "PKGV00001")]
    public void 拒绝扩展名家族不符或格式异常的包头(string extension, string magic)
    {
        using var fixture = new TempFixture();
        var input = fixture.CreatePackage($"invalid{extension}", magic, [("scene.json", "{}"u8.ToArray())]);

        var exception = Assert.Throws<BridgeException>(() =>
            new BridgeProcessor(new CollectingSink()).Extract(
                new ExtractionOptions(input, fixture.PathOf("invalid-output"), false, false)));

        Assert.Equal("INVALID_PACKAGE", exception.Code);
    }

    [Fact]
    public void 独立纹理始终复制并可转换()
    {
        using var fixture = new TempFixture();
        var input = fixture.WriteFile("纹理.tex", CreateTextureBytes());
        var output = fixture.PathOf("texture-output");
        var sink = new CollectingSink();

        new BridgeProcessor(sink).Extract(new ExtractionOptions(input, output, true, true));

        Assert.True(File.Exists(System.IO.Path.Combine(output, "纹理.tex")));
        Assert.True(File.Exists(System.IO.Path.Combine(output, "纹理.png")));
        Assert.True(File.Exists(System.IO.Path.Combine(output, "纹理.tex-json")));
        Assert.Equal(2, sink.Events.Single(item => item.Type == "started").TotalSteps);
    }

    [Fact]
    public void 关闭转换时只复制独立纹理()
    {
        using var fixture = new TempFixture();
        var input = fixture.WriteFile("texture.tex", CreateTextureBytes());
        var output = fixture.PathOf("raw-output");
        var sink = new CollectingSink();

        new BridgeProcessor(sink).Extract(new ExtractionOptions(input, output, false, false));

        Assert.True(File.Exists(System.IO.Path.Combine(output, "texture.tex")));
        Assert.False(File.Exists(System.IO.Path.Combine(output, "texture.png")));
        Assert.Equal(100, sink.Events.Single(item => item.Type == "progress").Percent);
    }

    [Fact]
    public void 复制项目文件及其预览图()
    {
        using var fixture = new TempFixture();
        var input = fixture.CreatePackage("project.pkg", "PKGV0005",
        [
            ("scene.json", "{}"u8.ToArray())
        ]);
        var outerProject = "{\"preview\":\"preview.jpg\"}"u8.ToArray();
        var outerPreview = new byte[] { 1, 2, 3 };
        fixture.WriteFile("project.json", outerProject);
        fixture.WriteFile("preview.jpg", outerPreview);
        var output = fixture.PathOf("project-output");

        new BridgeProcessor(new CollectingSink()).Extract(new ExtractionOptions(input, output, false, true));

        Assert.Equal(outerProject, File.ReadAllBytes(System.IO.Path.Combine(output, "project.json")));
        Assert.Equal(outerPreview, File.ReadAllBytes(System.IO.Path.Combine(output, "preview.jpg")));
    }

    [Theory]
    [InlineData("{\"preview\":123}")]
    [InlineData("{\"preview\":\"../outside.jpg\"}")]
    public void 预览图字段异常时仍保留已提取文件并完成(string projectJson)
    {
        using var fixture = new TempFixture();
        var input = fixture.CreatePackage("bad-preview.pkg", "PKGV0005", [("scene.json", "{}"u8.ToArray())]);
        fixture.WriteFile("project.json", System.Text.Encoding.UTF8.GetBytes(projectJson));
        var output = fixture.PathOf("bad-preview-out");
        var sink = new CollectingSink();

        new BridgeProcessor(sink).Extract(new ExtractionOptions(input, output, false, true));

        Assert.Equal("completed", sink.Events.Last().Type);
        Assert.True(File.Exists(System.IO.Path.Combine(output, "project.json")));
    }

    [Fact]
    public void 包内存在同名碰撞或单个损坏纹理时仍能完成其余提取()
    {
        using var fixture = new TempFixture();
        var texBytes = CreateTextureBytes();
        var input = fixture.CreatePackage("mixed.pkg", "PKGV0005",
        [
            ("materials/bg.png", new byte[] { 9, 8, 7 }),
            ("materials/bg.tex", texBytes),
            ("materials/broken.tex", "not-a-tex"u8.ToArray()),
            ("scene.json", "{}"u8.ToArray())
        ]);
        var output = fixture.PathOf("mixed-out");
        var sink = new CollectingSink();

        new BridgeProcessor(sink).Extract(new ExtractionOptions(input, output, true, false));

        Assert.Equal("completed", sink.Events.Last().Type);
        Assert.Equal(new byte[] { 9, 8, 7 }, File.ReadAllBytes(System.IO.Path.Combine(output, "materials", "bg.png")));
        Assert.True(File.Exists(System.IO.Path.Combine(output, "scene.json")));
    }

    [Fact]
    public void 盘符根目录路径校验防止越界且不产生相对路径()
    {
        if (!OperatingSystem.IsWindows())
            return;

        Assert.Equal(@"D:\scene.json", BridgeProcessor.ResolveSafeEntryPath(@"D:\", "scene.json"));
        var exception = Assert.Throws<BridgeException>(() =>
            BridgeProcessor.ResolveSafeEntryPath(@"D:\", "../outside.txt"));
        Assert.Equal("PATH_TRAVERSAL", exception.Code);
    }

    [Fact]
    public void 项目文件缺失时不会使任务失败()
    {
        using var fixture = new TempFixture();
        var input = fixture.CreatePackage("no-project.pkg", "PKGV0005", [("scene.json", "{}"u8.ToArray())]);
        var sink = new CollectingSink();

        new BridgeProcessor(sink).Extract(new ExtractionOptions(input, fixture.PathOf("out"), false, true));

        Assert.Equal("completed", sink.Events.Last().Type);
        Assert.Equal(100, sink.Events.Where(item => item.Type == "progress").Last().Percent);
    }

    [Fact]
    public void 拒绝包内路径越界()
    {
        using var fixture = new TempFixture();
        var input = fixture.CreatePackage("unsafe.pkg", "PKGV0005", [("../outside.txt", "bad"u8.ToArray())]);

        var exception = Assert.Throws<BridgeException>(() =>
            new BridgeProcessor(new CollectingSink()).Extract(
                new ExtractionOptions(input, fixture.PathOf("safe"), false, false)));

        Assert.Equal("PATH_TRAVERSAL", exception.Code);
        Assert.False(File.Exists(fixture.PathOf("outside.txt")));
    }

    [Fact]
    public void 损坏包返回无效包错误()
    {
        using var fixture = new TempFixture();
        var input = fixture.WriteFile("broken.pkg", "not-a-package"u8.ToArray());

        var exception = Assert.Throws<BridgeException>(() =>
            new BridgeProcessor(new CollectingSink()).Extract(
                new ExtractionOptions(input, fixture.PathOf("out"), false, false)));

        Assert.Equal("INVALID_PACKAGE", exception.Code);
    }

    [Fact]
    public void 无权限异常映射为稳定错误码()
    {
        var exception = BridgeProcessor.MapUnexpectedException(new UnauthorizedAccessException());
        Assert.Equal("OUTPUT_ACCESS_DENIED", exception.Code);
    }

    private static byte[] CreateTextureBytes()
    {
        using var image = new Image<Rgba32>(2, 2, new Rgba32(51, 115, 229, 255));
        var texture = ImageToTexConverter.Convert(image);
        using var stream = new MemoryStream();
        using var writer = new BinaryWriter(stream);
        TexWriter.Default.WriteTo(writer, texture);
        return stream.ToArray();
    }

    private sealed class CollectingSink : IBridgeEventSink
    {
        public List<BridgeEvent> Events { get; } = [];
        public void Send(BridgeEvent bridgeEvent) => Events.Add(bridgeEvent);
    }

    private sealed class TempFixture : IDisposable
    {
        private readonly string _root = System.IO.Path.Combine(
            System.IO.Path.GetTempPath(),
            $"repkg-bridge-tests-{Guid.NewGuid():N}");

        public TempFixture() => Directory.CreateDirectory(_root);

        public string PathOf(string name) => System.IO.Path.Combine(_root, name);

        public string WriteFile(string name, byte[] bytes)
        {
            var path = PathOf(name);
            File.WriteAllBytes(path, bytes);
            return path;
        }

        public string CreatePackage(string name, string magic, (string Path, byte[] Bytes)[] entries)
        {
            var package = new Package { Magic = magic };
            foreach (var entry in entries)
            {
                package.Entries.Add(new PackageEntry
                {
                    FullPath = entry.Path,
                    Bytes = entry.Bytes,
                    Length = entry.Bytes.Length,
                    Type = PackageEntryTypeGetter.GetFromFileName(entry.Path)
                });
            }

            var path = PathOf(name);
            using var stream = File.Create(path);
            using var writer = new BinaryWriter(stream);
            new PackageWriter().WriteTo(writer, package);
            return path;
        }

        public void Dispose() => Directory.Delete(_root, recursive: true);
    }
}
