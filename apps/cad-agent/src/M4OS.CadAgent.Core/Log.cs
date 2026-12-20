namespace M4OS.CadAgent.Core;

public interface ILog
{
    void Info(string message);
    void Warn(string message);
    void Error(string message, Exception? ex = null);
}

/// <summary>
/// Plain text log in the data folder, one file per day, 14 days kept. It records what the agent did with jobs
/// and AutoCAD, never anything about the employee's own work.
/// </summary>
public sealed class FileLog : ILog
{
    private readonly string _dir;
    private readonly object _gate = new();
    private readonly bool _echo;

    public FileLog(string dir, bool echoToConsole = false)
    {
        _dir = dir;
        _echo = echoToConsole;
        Directory.CreateDirectory(dir);
        foreach (var old in Directory.GetFiles(dir, "agent-*.log").Where(f => File.GetLastWriteTimeUtc(f) < DateTime.UtcNow.AddDays(-14)))
        {
            try { File.Delete(old); } catch (IOException) { }
        }
    }

    public void Info(string message) => Write("INFO", message);
    public void Warn(string message) => Write("WARN", message);
    public void Error(string message, Exception? ex = null) => Write("ERROR", ex is null ? message : $"{message}: {ex.GetType().Name}: {ex.Message}");

    private void Write(string level, string message)
    {
        var line = $"{DateTime.UtcNow:yyyy-MM-ddTHH:mm:ss.fffZ} {level} {message}";
        lock (_gate)
        {
            File.AppendAllText(Path.Combine(_dir, $"agent-{DateTime.UtcNow:yyyyMMdd}.log"), line + Environment.NewLine);
            if (_echo) Console.WriteLine(line);
        }
    }
}

/// <summary>Collects lines in memory (tests, and the per-job log that is uploaded with the results).</summary>
public sealed class MemoryLog : ILog
{
    private readonly ILog? _inner;
    private readonly List<string> _lines = new();
    public MemoryLog(ILog? inner = null) { _inner = inner; }
    public IReadOnlyList<string> Lines { get { lock (_lines) return _lines.ToList(); } }
    public void Info(string message) { Add("INFO", message); _inner?.Info(message); }
    public void Warn(string message) { Add("WARN", message); _inner?.Warn(message); }
    public void Error(string message, Exception? ex = null) { Add("ERROR", ex is null ? message : $"{message}: {ex.Message}"); _inner?.Error(message, ex); }
    private void Add(string level, string m) { lock (_lines) _lines.Add($"{DateTime.UtcNow:yyyy-MM-ddTHH:mm:ss.fffZ} {level} {m}"); }
}
