using M4OS.WorkforceAgent.Core.Activity;
using M4OS.WorkforceAgent.Core.Api;
using Xunit;

namespace M4OS.WorkforceAgent.Tests;

public class ActivityQueueTests
{
    private readonly string _file = Path.Combine(Temp.Dir(), "queue.jsonl");

    private static ActivityItem Item(int n, string? title = null) => new()
    {
        ClientEventId = $"00000000-0000-0000-0000-{n:D12}",
        ApplicationNameRaw = "acad.exe",
        ActivityType = ActivityTypes.Active,
        WindowTitle = title,
        StartedAt = "2026-12-21T06:00:00.000Z",
        EndedAt = "2026-12-21T06:00:10.000Z",
    };

    [Fact]
    public void Items_survive_a_restart_and_leave_only_when_removed()
    {
        var q = new ActivityQueue(_file);
        q.Append(new[] { Item(1), Item(2, "A.dwg"), Item(3) });
        Assert.Equal(3, q.Count);

        var reloaded = new ActivityQueue(_file);
        Assert.Equal(3, reloaded.Count);
        Assert.Equal("A.dwg", reloaded.Peek(10)[1].WindowTitle);

        Assert.Equal(2, reloaded.Remove(new[] { Item(1).ClientEventId, Item(3).ClientEventId }));
        Assert.Equal(Item(2).ClientEventId, Assert.Single(new ActivityQueue(_file).Peek(10)).ClientEventId);
    }

    [Fact]
    public void The_queue_is_capped_and_drops_the_oldest()
    {
        var q = new ActivityQueue(_file, maxItems: 5);
        q.Append(Enumerable.Range(1, 3).Select(n => Item(n)));
        q.Append(Enumerable.Range(4, 5).Select(n => Item(n)));
        Assert.Equal(5, q.Count);
        Assert.Equal(3, q.Dropped);
        Assert.Equal(Item(4).ClientEventId, q.Peek(1)[0].ClientEventId);
        Assert.Equal(5, File.ReadAllLines(_file).Length);
        Assert.Equal(5, new ActivityQueue(_file, maxItems: 5).Count);
    }

    [Fact]
    public void Default_cap_is_twenty_thousand()
    {
        Assert.Equal(20_000, ActivityQueue.DefaultMaxItems);
    }

    [Fact]
    public void An_unreadable_line_is_skipped()
    {
        var q = new ActivityQueue(_file);
        q.Append(new[] { Item(1) });
        File.AppendAllText(_file, "{not json\n");
        q = new ActivityQueue(_file);
        q.Append(new[] { Item(2) });
        Assert.Equal(2, new ActivityQueue(_file).Count);
    }

    [Fact]
    public void Peek_returns_at_most_the_requested_number()
    {
        var q = new ActivityQueue(_file);
        q.Append(Enumerable.Range(1, 12).Select(n => Item(n)));
        Assert.Equal(5, q.Peek(5).Count);
        Assert.Equal(12, q.Count);
    }
}
