using System.Text;

namespace RePKG.Bridge;

public static class Program
{
    public static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false);
        var events = new NdjsonEventSink(Console.Out);

        try
        {
            var options = ParseArguments(args);
            new BridgeProcessor(events).Extract(options);
            return 0;
        }
        catch (Exception exception)
        {
            var bridgeException = BridgeProcessor.MapUnexpectedException(exception);
            Console.Error.WriteLine(exception);
            events.Send(new BridgeEvent
            {
                Type = "failed",
                Code = bridgeException.Code,
                Message = bridgeException.Message
            });
            return 1;
        }
    }

    internal static ExtractionOptions ParseArguments(IReadOnlyList<string> args)
    {
        if (args.Count == 0 || !string.Equals(args[0], "extract", StringComparison.OrdinalIgnoreCase))
            throw new BridgeException("UNSUPPORTED_FORMAT", "仅支持 extract 命令");

        var values = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (var index = 1; index < args.Count; index += 2)
        {
            if (index + 1 >= args.Count || !args[index].StartsWith("--", StringComparison.Ordinal))
                throw new BridgeException("EXTRACTION_FAILED", "命令参数不完整");
            values[args[index]] = args[index + 1];
        }

        if (!values.TryGetValue("--input", out var inputPath)
            || !values.TryGetValue("--output", out var outputPath))
        {
            throw new BridgeException("EXTRACTION_FAILED", "缺少输入或输出路径");
        }

        return new ExtractionOptions(
            Path.GetFullPath(inputPath),
            Path.GetFullPath(outputPath),
            ReadBoolean(values, "--convert-tex"),
            ReadBoolean(values, "--copy-project"));
    }

    private static bool ReadBoolean(IReadOnlyDictionary<string, string> values, string key)
    {
        if (!values.TryGetValue(key, out var value) || !bool.TryParse(value, out var result))
            throw new BridgeException("EXTRACTION_FAILED", $"参数 {key} 必须为 true 或 false");
        return result;
    }
}
