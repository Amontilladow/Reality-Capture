using System.Text;

namespace M4OS.CadAgent.Core.Execution;

public static class DwgHeader
{
    /// <summary>The first six bytes of a DWG name its format: AC1032 = AutoCAD 2018 to 2025 drawing.</summary>
    public static string? Read(string path)
    {
        if (!File.Exists(path)) return null;
        using var f = File.OpenRead(path);
        var b = new byte[6];
        return f.Read(b, 0, 6) == 6 ? Encoding.ASCII.GetString(b) : null;
    }
}

public static class QcReportLocator
{
    /// <summary>
    /// Finds the .err the official tool wrote during this run: in the tool's report folder (c:\temp for v2.3) or
    /// next to the drawing, written after the QC step started. A file with the drawing's name wins.
    /// </summary>
    public static string? Find(IEnumerable<string> folders, string drawingStem, DateTime startedUtc)
    {
        var since = startedUtc.AddSeconds(-2);
        var candidates = folders.Where(Directory.Exists)
            .SelectMany(d => Directory.GetFiles(d, "*.err"))
            .Select(f => new FileInfo(f))
            .Where(f => f.LastWriteTimeUtc >= since && f.Length > 0)
            .ToList();
        return candidates.FirstOrDefault(f => Path.GetFileNameWithoutExtension(f.Name).Equals(drawingStem, StringComparison.OrdinalIgnoreCase))?.FullName
            ?? candidates.OrderByDescending(f => f.LastWriteTimeUtc).FirstOrDefault()?.FullName;
    }
}

/// <summary>A failure with the reason the server understands and whether a retry could help.</summary>
public sealed class JobFailure : Exception
{
    public JobFailure(string reason, string message, bool retryable) : base(message) { Reason = reason; Retryable = retryable; }
    public string Reason { get; }
    public bool Retryable { get; }
}

/// <summary>The job was taken away (lease lost, cancelled by an administrator, agent revoked): stop and clean up.</summary>
public sealed class JobAbandoned : Exception
{
    public JobAbandoned(string message) : base(message) { }
}
