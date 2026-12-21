using System.Diagnostics;
using M4OS.CadAgent.Core.Api;
using M4OS.CadAgent.Core.AutoCad;
using M4OS.CadAgent.Core.Execution;
using M4OS.CadAgent.Core.Platform;
using M4OS.CadAgent.Core.Scheduling;
using M4OS.CadAgent.Core.State;

namespace M4OS.CadAgent.Core;

public enum HostExit { Stopped, Revoked, NotEnrolled, UpdateStarted }

/// <summary>
/// The background loop: recover after a crash, heartbeat, claim one job when the workstation is available,
/// run it, clean up old job folders, apply a controlled update when M4OS offers one and the workstation is idle.
/// </summary>
public sealed class AgentHost
{
    private readonly AgentConfig _config;
    private readonly AgentPaths _paths;
    private readonly ICadApi _api;
    private readonly ICredentialStore _credentials;
    private readonly ISystemProbe _probe;
    private readonly IProcessRunner _runner;
    private readonly ILog _log;
    private readonly LocalStateStore _state;
    private readonly Func<IReadOnlyList<AutoCadInstall>> _findAutoCad;
    private readonly IUpdater? _updater;
    private Directives _directives = new();
    private volatile bool _busy;
    private (DateTime Stamp, string? Hash) _qcHashCache;

    public AgentHost(AgentConfig config, AgentPaths paths, ICadApi api, ICredentialStore credentials, ISystemProbe probe, IProcessRunner runner, ILog log,
                     Func<IReadOnlyList<AutoCadInstall>>? findAutoCad = null, IUpdater? updater = null)
    {
        _config = config; _paths = paths; _api = api; _credentials = credentials; _probe = probe; _runner = runner; _log = log;
        _state = new LocalStateStore(paths.StateFile);
        _findAutoCad = findAutoCad ?? (() => AutoCadLocator.FindAll());
        _updater = updater;
    }

    public TimeSpan PollInterval { get; init; } = TimeSpan.FromSeconds(15);

    public AutoCadInstall? Install => AutoCadLocator.Choose(_findAutoCad(), _config.PreferredAutoCad, _config.AccoreconsolePath);

    public string? QcToolSha256()
    {
        if (!File.Exists(_config.QcToolPath)) return null;
        var stamp = File.GetLastWriteTimeUtc(_config.QcToolPath);
        if (_qcHashCache.Stamp != stamp) _qcHashCache = (stamp, Hashing.Sha256File(_config.QcToolPath));
        return _qcHashCache.Hash;
    }

    public async Task<HostExit> RunAsync(CancellationToken ct)
    {
        if (_credentials.Read() is null) { _log.Warn("Not enrolled. Run: M4OS.CadAgent.exe enroll --code <CODE>"); return HostExit.NotEnrolled; }
        _log.Info($"M4OS CAD Agent {AgentInfo.Version} starting.");
        await RecoverAsync(ct);

        using var loopCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        var exit = HostExit.Stopped;
        var heartbeat = Task.Run(async () =>
        {
            while (!loopCts.IsCancellationRequested)
            {
                var r = await HeartbeatOnceAsync(loopCts.Token);
                if (r is HostExit.Revoked) { exit = HostExit.Revoked; loopCts.Cancel(); return; }
                try { await Task.Delay(TimeSpan.FromSeconds(Math.Max(10, _directives.HeartbeatSeconds)), loopCts.Token); } catch (OperationCanceledException) { return; }
            }
        });

        var lastCleanup = DateTime.MinValue;
        while (!loopCts.IsCancellationRequested)
        {
            try
            {
                if (DateTime.UtcNow - lastCleanup > TimeSpan.FromHours(1))
                {
                    var n = JobExecutor.CleanOldWorkDirs(_config.ResolveWorkRoot(_paths), TimeSpan.FromHours(_config.KeepWorkDirsHours), DateTime.UtcNow);
                    if (n > 0) _log.Info($"Removed {n} job folder(s) older than {_config.KeepWorkDirsHours} h.");
                    lastCleanup = DateTime.UtcNow;
                }
                var availability = Evaluate();
                if (!_busy && _updater is not null && _directives.Update is { } update && availability.Idle && IsNewer(update.Version))
                {
                    if (await _updater.ApplyAsync(update, loopCts.Token)) { exit = HostExit.UpdateStarted; break; }
                }
                if (availability.CanTakeJob)
                {
                    var job = await _api.ClaimAsync(availability.Idle, loopCts.Token);
                    if (job is not null)
                    {
                        _busy = true;
                        try
                        {
                            var executor = new JobExecutor(_api, _config, _paths, _state, Install, QcToolSha256(), _runner, _log);
                            await executor.RunAsync(job, loopCts.Token);
                        }
                        finally { _busy = false; }
                        continue;   // look for the next job straight away
                    }
                }
            }
            catch (CadApiException ex) when (ex.Revoked) { _log.Warn("This workstation was revoked in M4OS. Stopping."); exit = HostExit.Revoked; break; }
            catch (OperationCanceledException) when (loopCts.IsCancellationRequested) { break; }
            catch (Exception ex) { _log.Warn($"Polling failed: {ex.Message}"); }
            try { await Task.Delay(PollInterval, loopCts.Token); } catch (OperationCanceledException) { break; }
        }
        loopCts.Cancel();
        try { await heartbeat; } catch (Exception) { }
        if (exit == HostExit.Revoked) _credentials.Delete();
        _log.Info($"M4OS CAD Agent stopped ({exit}).");
        return exit;
    }

    public Availability Evaluate()
    {
        var install = Install;
        var ready = new Readiness(install is not null, File.Exists(_config.QcToolPath), QcToolSha256(), _directives.ApprovedQcToolSha256);
        return AvailabilityEvaluator.Evaluate(_directives.Policy, ready, _probe, _busy, File.Exists(_paths.PauseFlag), _config.SkipWhenAutoCadOpen);
    }

    public async Task<HostExit?> HeartbeatOnceAsync(CancellationToken ct)
    {
        try
        {
            var a = Evaluate();
            var install = Install;
            _directives = await _api.HeartbeatAsync(new HeartbeatRequest
            {
                Name = AgentInfo.MachineName, AgentVersion = AgentInfo.Version, OsVersion = AgentInfo.OsVersion,
                AutocadProduct = install?.Product, AutocadVersion = install?.Version, AccoreconsolePath = install?.AccoreconsolePath,
                AccoreconsoleFound = install is not null, QcToolSha256 = QcToolSha256(),
                Availability = a.State, AvailabilityReason = a.Reason, CpuLoadPct = a.CpuLoadPct, MemoryAvailableMb = a.MemoryAvailableMb,
                Health = HealthCheck.Run(_config, _paths, install, _probe).ToDictionary(k => k.Key, v => v.Value),
            }, ct);
            return null;
        }
        catch (CadApiException ex) when (ex.Revoked) { _log.Warn("Heartbeat refused: this workstation was revoked."); return HostExit.Revoked; }
        catch (OperationCanceledException) { return null; }
        catch (Exception ex) { _log.Warn($"Heartbeat failed: {ex.Message}"); return null; }
    }

    /// <summary>After a crash or restart: stop the Core Console we started, report the job as interrupted, clean up.</summary>
    public async Task RecoverAsync(CancellationToken ct)
    {
        var stale = _state.Read();
        if (stale is null) return;
        _log.Warn($"Found unfinished job {stale.JobId} from a previous run; reporting it as interrupted.");
        if (stale.ProcessId is int pid)
        {
            try
            {
                using var p = Process.GetProcessById(pid);
                if (p.ProcessName.StartsWith("accoreconsole", StringComparison.OrdinalIgnoreCase) || (p.ProcessName.Equals("acad", StringComparison.OrdinalIgnoreCase) && p.MainWindowHandle == IntPtr.Zero))
                    p.Kill(entireProcessTree: true);
            }
            catch (ArgumentException) { }          // no longer running
            catch (InvalidOperationException) { }
        }
        try
        {
            await _api.FailAsync(stale.JobId, stale.LeaseToken, FailureReason.AgentRestarted, "The workstation or the CAD agent restarted during the job.", true, null, ct);
        }
        catch (CadApiException ex) when (ex.LeaseLost) { /* already swept back into the queue */ }
        catch (Exception ex) { _log.Warn($"Could not report the interrupted job ({ex.Message}); its lease will expire and it will be retried."); }
        try { if (Directory.Exists(stale.WorkDir)) Directory.Delete(stale.WorkDir, recursive: true); } catch (IOException) { }
        _state.Clear();
    }

    private static bool IsNewer(string version) =>
        Version.TryParse(version, out var offered) && Version.TryParse(AgentInfo.Version, out var mine) && offered > mine;
}

public static class HealthCheck
{
    /// <summary>Local readiness checks, as booleans and numbers only.</summary>
    public static IReadOnlyDictionary<string, object> Run(AgentConfig config, AgentPaths paths, AutoCadInstall? install, ISystemProbe probe)
    {
        var workRoot = config.ResolveWorkRoot(paths);
        return new Dictionary<string, object>
        {
            ["accoreconsole"] = install is not null,
            ["acadExe"] = install?.AcadExePath is not null,
            ["qcTool"] = File.Exists(config.QcToolPath),
            ["workDirWritable"] = CanWrite(workRoot),
            ["qcReportDirWritable"] = CanWrite(config.QcReportDirectory),
            ["freeDiskMb"] = probe.FreeDiskMb(workRoot),
            ["isolateProfile"] = config.IsolateProfile,
        };
    }

    private static bool CanWrite(string dir)
    {
        try
        {
            Directory.CreateDirectory(dir);
            var f = Path.Combine(dir, $".m4os-write-test-{Guid.NewGuid():N}");
            File.WriteAllText(f, "x");
            File.Delete(f);
            return true;
        }
        catch (Exception) { return false; }
    }
}
