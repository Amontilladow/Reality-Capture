namespace M4OS.WorkforceAgent.Core;

public interface ILog
{
    void Info(string message);
    void Warn(string message);
    void Error(string message, Exception? ex = null);
}

/// <summary>
/// Plain text log in the data folder, one file per day, 7 days kept. It records what the agent did (enrolled, sent,
/// failed, stopped), never the device token, window titles or screenshot contents.
/// </summary>
public sealed class FileLog : ILog
{
    public static readonly TimeSpan Keep = TimeSpan.FromDays(7);
    private readonly string _dir;
    private readonly object _gate = new();
    private readonly bool _echo;
    private DateTime _day;

    public FileLog(string dir, bool echoToConsole = false)
    {
        _dir = dir;
        _echo = echoToConsole;
        Directory.CreateDirectory(dir);
        _day = DateTime.UtcNow.Date;
        Cleanup();
    }

    public void Info(string message) => Write("INFO", message);
    public void Warn(string message) => Write("WARN", message);
    public void Error(string message, Exception? ex = null) => Write("ERROR", ex is null ? message : $"{message}: {ex.GetType().Name}: {ex.Message}");

    private void Write(string level, string message)
    {
        var now = DateTime.UtcNow;
        var line = $"{now:yyyy-MM-ddTHH:mm:ss.fffZ} {level} {message}";
        lock (_gate)
        {
            if (now.Date != _day) { _day = now.Date; Cleanup(); }   // the agent runs for weeks: roll over at midnight UTC
            try { File.AppendAllText(Path.Combine(_dir, $"agent-{now:yyyyMMdd}.log"), line + Environment.NewLine); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            if (_echo) Console.WriteLine(line);
        }
    }

    private void Cleanup()
    {
        try
        {
            foreach (var old in Directory.GetFiles(_dir, "agent-*.log").Where(f => File.GetLastWriteTimeUtc(f) < DateTime.UtcNow - Keep))
            {
                try { File.Delete(old); } catch (IOException) { } catch (UnauthorizedAccessException) { }
            }
        }
        catch (IOException) { }
    }
}

/// <summary>Collects lines in memory (tests).</summary>
public sealed class MemoryLog : ILog
{
    private readonly List<string> _lines = new();
    public IReadOnlyList<string> Lines { get { lock (_lines) return _lines.ToList(); } }
    public void Info(string message) => Add("INFO", message);
    public void Warn(string message) => Add("WARN", message);
    public void Error(string message, Exception? ex = null) => Add("ERROR", ex is null ? message : $"{message}: {ex.Message}");
    private void Add(string level, string m) { lock (_lines) _lines.Add($"{level} {m}"); }
}
