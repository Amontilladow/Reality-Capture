using System.Text.Json;

namespace M4OS.CadAgent.Core.State;

/// <summary>
/// The job this workstation is working on, written when a job is claimed and removed when it ends. If the
/// agent, AutoCAD or Windows stops mid-job, the next start finds this file, stops any Core Console it had
/// started, tells M4OS the job was interrupted (it goes back to the queue) and cleans the folder.
/// </summary>
public sealed record CurrentJob(string JobId, string LeaseToken, string WorkDir, DateTime ClaimedUtc, int? ProcessId = null);

public sealed class LocalStateStore
{
    private readonly string _path;
    public LocalStateStore(string path) { _path = path; }

    public CurrentJob? Read()
    {
        try { return File.Exists(_path) ? JsonSerializer.Deserialize<CurrentJob>(File.ReadAllText(_path)) : null; }
        catch (JsonException) { return null; }
    }

    public void Write(CurrentJob job)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
        var tmp = _path + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(job));
        File.Move(tmp, _path, overwrite: true);
    }

    public void Clear() { if (File.Exists(_path)) File.Delete(_path); }
}
