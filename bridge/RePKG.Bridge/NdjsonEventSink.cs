using System.Text.Json;

namespace RePKG.Bridge;

public sealed class NdjsonEventSink(TextWriter writer) : IBridgeEventSink
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public void Send(BridgeEvent bridgeEvent)
    {
        writer.WriteLine(JsonSerializer.Serialize(bridgeEvent, JsonOptions));
        writer.Flush();
    }
}

internal sealed class ProgressTracker(int totalSteps, IBridgeEventSink events)
{
    private int _completedSteps;

    public void Started() => events.Send(new BridgeEvent
    {
        Type = "started",
        TotalSteps = totalSteps
    });

    public void Advance()
    {
        _completedSteps++;
        var percent = totalSteps == 0
            ? 100
            : (int)Math.Floor(_completedSteps * 100d / totalSteps);

        events.Send(new BridgeEvent
        {
            Type = "progress",
            CompletedSteps = _completedSteps,
            TotalSteps = totalSteps,
            Percent = percent
        });
    }
}
