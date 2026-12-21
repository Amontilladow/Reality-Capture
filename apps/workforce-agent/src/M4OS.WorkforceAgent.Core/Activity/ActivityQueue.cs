using System.Text.Json;
using M4OS.WorkforceAgent.Core.Api;

namespace M4OS.WorkforceAgent.Core.Activity;

/// <summary>
/// Closed segments waiting to be sent, one JSON object per line in queue.jsonl, so nothing is lost when the PC is
/// offline or restarts. Items leave the queue only after M4OS answered 2xx for them. Capped (oldest dropped) so a
/// long outage cannot fill the disk.
/// </summary>
public sealed class ActivityQueue
{
    public const int DefaultMaxItems = 20_000;

    private readonly string _path;
    private readonly int _maxItems;
    private readonly ILog? _log;
    private readonly object _gate = new();
    private readonly List<ActivityItem> _items = new();

    public ActivityQueue(string path, int maxItems = DefaultMaxItems, ILog? log = null)
    {
        _path = path;
        _maxItems = Math.Max(1, maxItems);
        _log = log;
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
        Load();
    }

    public int Count { get { lock (_gate) return _items.Count; } }

    /// <summary>Items dropped because the queue was full, since this process started.</summary>
    public int Dropped { get; private set; }

    public void Append(IEnumerable<ActivityItem> items)
    {
        var list = items.ToList();
        if (list.Count == 0) return;
        lock (_gate)
        {
            _items.AddRange(list);
            if (_items.Count > _maxItems)
            {
                var drop = _items.Count - _maxItems;
                _items.RemoveRange(0, drop);
                Dropped += drop;
                _log?.Warn($"Activity queue full: dropped the {drop} oldest item(s).");
                Rewrite();
            }
            else
            {
                File.AppendAllLines(_path, list.Select(Serialize));
            }
        }
    }

    public IReadOnlyList<ActivityItem> Peek(int max)
    {
        lock (_gate) return _items.Take(Math.Max(0, max)).ToList();
    }

    /// <summary>Removes the items M4OS accepted, by clientEventId (items queued meanwhile stay).</summary>
    public int Remove(IEnumerable<string> clientEventIds)
    {
        var ids = new HashSet<string>(clientEventIds, StringComparer.Ordinal);
        lock (_gate)
        {
            var removed = _items.RemoveAll(i => ids.Contains(i.ClientEventId));
            if (removed > 0) Rewrite();
            return removed;
        }
    }

    public void Clear()
    {
        lock (_gate)
        {
            _items.Clear();
            if (File.Exists(_path)) File.Delete(_path);
        }
    }

    private void Load()
    {
        if (!File.Exists(_path)) return;
        var bad = 0;
        foreach (var line in File.ReadLines(_path))
        {
            if (string.IsNullOrWhiteSpace(line)) continue;
            try
            {
                if (JsonSerializer.Deserialize<ActivityItem>(line, WorkforceApiClient.Wire) is { } item) _items.Add(item);
                else bad++;
            }
            catch (JsonException) { bad++; }
        }
        if (bad > 0) _log?.Warn($"Skipped {bad} unreadable line(s) in the activity queue.");
        if (_items.Count > _maxItems)
        {
            var drop = _items.Count - _maxItems;
            _items.RemoveRange(0, drop);
            Dropped += drop;
        }
        if (bad > 0 || Dropped > 0) Rewrite();
    }

    private void Rewrite()
    {
        var tmp = _path + ".tmp";
        File.WriteAllLines(tmp, _items.Select(Serialize));
        File.Move(tmp, _path, overwrite: true);
    }

    private static string Serialize(ActivityItem item) => JsonSerializer.Serialize(item, WorkforceApiClient.Wire);
}
