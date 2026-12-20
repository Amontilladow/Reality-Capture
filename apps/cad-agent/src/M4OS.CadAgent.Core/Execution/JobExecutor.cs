using System.Text.Json;
using M4OS.CadAgent.Core.Api;
using M4OS.CadAgent.Core.AutoCad;
using M4OS.CadAgent.Core.State;

namespace M4OS.CadAgent.Core.Execution;

/// <summary>
/// Runs one claimed job end to end in its own folder, holding the lease the whole time:
/// download (short-lived URL) → verify SHA-256 → CONVERTING → RUNNING_QC → UPLOADING → complete.
/// Every failure is reported with a reason and whether a retry could help; a lost lease (job taken back,
/// cancelled or the device revoked) stops the work immediately, kills Core Console and cleans up.
/// </summary>
public sealed class JobExecutor
{
    private readonly ICadApi _api;
    private readonly AgentConfig _config;
    private readonly AgentPaths _paths;
    private readonly LocalStateStore _state;
    private readonly AutoCadInstall? _install;
    private readonly string? _qcToolSha256;
    private readonly IProcessRunner _runner;
    private readonly ILog _log;
    private readonly Func<DateTime> _utcNow;

    public JobExecutor(ICadApi api, AgentConfig config, AgentPaths paths, LocalStateStore state, AutoCadInstall? install, string? qcToolSha256,
                       IProcessRunner runner, ILog log, Func<DateTime>? utcNow = null)
    {
        _api = api; _config = config; _paths = paths; _state = state; _install = install; _qcToolSha256 = qcToolSha256;
        _runner = runner; _log = log; _utcNow = utcNow ?? (() => DateTime.UtcNow);
    }

    public async Task<string> RunAsync(ClaimedJob job, CancellationToken shutdown)
    {
        var jobLog = new MemoryLog(_log);
        var workDir = Path.Combine(_config.ResolveWorkRoot(_paths), $"{job.JobId}-a{job.Attempt}");
        Directory.CreateDirectory(Path.Combine(workDir, "in"));
        Directory.CreateDirectory(Path.Combine(workDir, "out"));
        var current = new CurrentJob(job.JobId, job.LeaseToken, workDir, _utcNow());
        _state.Write(current);
        var execution = new Dictionary<string, object?> { ["agentVersion"] = AgentInfo.Version, ["attempt"] = job.Attempt };
        var deadline = _utcNow().AddSeconds(job.TimeoutSeconds);

        using var jobCts = CancellationTokenSource.CreateLinkedTokenSource(shutdown);
        var lease = new LeaseKeeper(_api, job, jobLog, jobCts, _utcNow);
        var leaseTask = lease.RunAsync();
        jobLog.Info($"Job {job.JobId} attempt {job.Attempt}/{job.MaxAttempts}: {job.SourceFilename}.");
        // Remember each Core Console process so a restart after a crash can stop it (see AgentHost.RecoverAsync).
        void OnStarted(int pid) { lease.TrackProcess(pid); _state.Write(current with { ProcessId = pid }); }

        try
        {
            if (_install is null) throw new JobFailure(FailureReason.AgentNotReady, "AutoCAD Core Console was not found on this workstation.", true);
            if (job.ApprovedQcToolSha256 is not null && !string.Equals(job.ApprovedQcToolSha256, _qcToolSha256, StringComparison.OrdinalIgnoreCase))
                throw new JobFailure(FailureReason.AgentNotReady, "The QC tool on this workstation is not the approved file (SHA-256 differs).", true);

            // 1. Input: short-lived URL, then the SHA-256 recorded when the job was created.
            var input = Path.Combine(workDir, "in", SafeFileName(job.SourceFilename));
            try { await _api.DownloadAsync(job.InputUrl, input, jobCts.Token); }
            catch (Exception ex) when (ex is not OperationCanceledException) { throw new JobFailure(FailureReason.InputDownloadFailed, $"Input download failed: {ex.Message}", true); }
            var inputSha = Hashing.Sha256File(input);
            execution["inputSha256"] = inputSha;
            if (job.SourceSha256 is not null && !string.Equals(inputSha, job.SourceSha256, StringComparison.OrdinalIgnoreCase))
                throw new JobFailure(FailureReason.InputHashMismatch, "The downloaded drawing does not match its recorded SHA-256.", true);
            jobLog.Info($"Input verified (sha256 {inputSha[..12]}…).");

            var pipeline = new CadPipeline(_config, _install, _runner, jobLog);
            var stem = Path.GetFileNameWithoutExtension(input);

            // 2. DXF -> DWG 2018 (AC1032)
            await Step(lease, "CONVERTING", jobCts.Token);
            var convert = await pipeline.ConvertAsync(input, Path.Combine(workDir, "out", stem + ".dwg"), workDir, Remaining(deadline), OnStarted, jobCts.Token);
            execution["convertExitCode"] = convert.Process.ExitCode;
            execution["convertSeconds"] = Math.Round(convert.Process.Duration.TotalSeconds, 1);

            // 3. Official QC on the DWG
            await Step(lease, "RUNNING_QC", jobCts.Token);
            var qc = await pipeline.RunQcAsync(convert.DwgPath, workDir, Remaining(deadline), OnStarted, jobCts.Token);
            execution["qcExitCode"] = qc.Process.ExitCode;
            execution["qcSeconds"] = Math.Round(qc.Process.Duration.TotalSeconds, 1);
            execution["dwgReopened"] = qc.Reopened;
            execution["qcEngine"] = _config.QcEngine.ToString();

            // 4. Upload and complete
            await Step(lease, "UPLOADING", jobCts.Token);
            var metadataPath = Path.Combine(workDir, "metadata.json");
            var agentLogPath = Path.Combine(workDir, "agent-job.log");
            var files = new List<(string Kind, string Path)>
            {
                ("dwg", convert.DwgPath), ("err", qc.ErrPath), ("log", convert.ConsoleLogPath), ("log", qc.ConsoleLogPath),
            };
            await File.WriteAllTextAsync(metadataPath, JsonSerializer.Serialize(new
            {
                product = "M4OS CAD Agent", agentVersion = AgentInfo.Version, jobId = job.JobId, attempt = job.Attempt,
                autocad = new { _install.Product, _install.Version, _install.AccoreconsolePath },
                qcTool = new { file = Path.GetFileName(_config.QcToolPath), sha256 = _qcToolSha256, command = _config.QcCommand, engine = _config.QcEngine.ToString() },
                input = new { filename = job.SourceFilename, sha256 = inputSha },
                dwg = new { format = convert.DwgFormat, sha256 = Hashing.Sha256File(convert.DwgPath), sizeBytes = new FileInfo(convert.DwgPath).Length },
                err = new { sha256 = qc.ErrSha256 },
                execution,
                finishedUtc = _utcNow(),
            }, AgentConfig.Json), CancellationToken.None);
            jobLog.Info("Uploading results.");
            await File.WriteAllLinesAsync(agentLogPath, jobLog.Lines, CancellationToken.None);
            files.Add(("log", agentLogPath));
            files.Add(("metadata", metadataPath));

            var slots = await Call(() => _api.UploadUrlsAsync(job.JobId, job.LeaseToken, files.Select(f => Path.GetFileName(f.Path)), jobCts.Token));
            var outputs = new List<OutputFile>();
            foreach (var (kind, path) in files)
            {
                var name = Path.GetFileName(path);
                var slot = slots.Single(s => s.Name == name);
                try { await _api.UploadAsync(slot, path, jobCts.Token); }
                catch (Exception ex) when (ex is not OperationCanceledException) { throw new JobFailure(FailureReason.UploadFailed, $"Upload of {name} failed: {ex.Message}", true); }
                outputs.Add(new OutputFile(kind, name, slot.StorageKey, Hashing.Sha256File(path), new FileInfo(path).Length));
            }
            var done = await Call(() => _api.CompleteAsync(job.JobId, job.LeaseToken, outputs, _install.Version, _qcToolSha256, execution, jobCts.Token));
            _log.Info($"Job {job.JobId} finished: {done.Status}, official QC errors {done.QcErrorCount?.ToString() ?? "unreadable"}.");
            return done.Status;
        }
        catch (Exception ex) when (lease.Abandoned)
        {
            _log.Warn($"Job {job.JobId} stopped: {lease.AbandonReason} ({ex.GetType().Name}).");
            return "ABANDONED";
        }
        catch (JobAbandoned ex)
        {
            _log.Warn($"Job {job.JobId} stopped: {ex.Message}");
            return "ABANDONED";
        }
        catch (OperationCanceledException) when (shutdown.IsCancellationRequested)
        {
            await TryFail(job, FailureReason.AgentRestarted, "The CAD agent was stopped during the job.", true, execution);
            return "INTERRUPTED";
        }
        catch (JobFailure f)
        {
            _log.Warn($"Job {job.JobId} failed: {f.Reason}: {f.Message}");
            var r = await TryFail(job, f.Reason, f.Message, f.Retryable, execution);
            return r?.Status ?? "FAILED";
        }
        catch (Exception ex)
        {
            _log.Error($"Job {job.JobId} failed unexpectedly", ex);
            var r = await TryFail(job, FailureReason.Other, $"{ex.GetType().Name}: {ex.Message}", true, execution);
            return r?.Status ?? "FAILED";
        }
        finally
        {
            lease.Stop();
            try { await leaseTask; } catch (Exception) { /* the lease loop never decides the outcome */ }
            _state.Clear();
        }
    }

    private async Task Step(LeaseKeeper lease, string status, CancellationToken ct) =>
        await Call(() => _api.ProgressAsync(lease.Job.JobId, lease.Job.LeaseToken, status, null, ct));

    private static async Task<T> Call<T>(Func<Task<T>> call)
    {
        try { return await call(); }
        catch (CadApiException ex) when (ex.LeaseLost || ex.Revoked) { throw new JobAbandoned($"M4OS took the job back ({ex.Code})."); }
    }

    private async Task<FailResponse?> TryFail(ClaimedJob job, string reason, string message, bool retryable, IDictionary<string, object?> execution)
    {
        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromMinutes(2));
            return await _api.FailAsync(job.JobId, job.LeaseToken, reason, message, retryable, execution, cts.Token);
        }
        catch (Exception ex)
        {
            // The lease will expire and the server's sweeper puts the job back in the queue anyway.
            _log.Warn($"Could not report the failure of job {job.JobId} ({ex.Message}); its lease will expire and it will be retried.");
            return null;
        }
    }

    private TimeSpan Remaining(DateTime deadline)
    {
        var left = deadline - _utcNow();
        if (left <= TimeSpan.Zero) throw new JobFailure(FailureReason.Timeout, "The job ran out of time.", true);
        return left;
    }

    internal static string SafeFileName(string name)
    {
        var last = name[(name.LastIndexOfAny(new[] { '\\', '/' }) + 1)..];   // Windows and URL separators on any OS
        var clean = new string(last.Select(c => Path.GetInvalidFileNameChars().Contains(c) || c is '\\' or '/' or ':' ? '_' : c).ToArray());
        return string.IsNullOrWhiteSpace(clean) ? "drawing.dxf" : clean;
    }

    /// <summary>Removes job folders older than the retention period.</summary>
    public static int CleanOldWorkDirs(string workRoot, TimeSpan keep, DateTime utcNow)
    {
        if (!Directory.Exists(workRoot)) return 0;
        var removed = 0;
        foreach (var dir in Directory.GetDirectories(workRoot))
        {
            if (utcNow - Directory.GetLastWriteTimeUtc(dir) < keep) continue;
            try { Directory.Delete(dir, recursive: true); removed++; } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
        return removed;
    }
}

/// <summary>
/// Renews the lease every LeaseRenewSeconds. If M4OS answers that the lease is lost or the device is revoked,
/// or no renewal has succeeded for almost a full lease (network down), it cancels the job: someone else may
/// get it now, so continuing would only waste the workstation's time.
/// </summary>
internal sealed class LeaseKeeper
{
    private readonly ICadApi _api;
    private readonly ILog _log;
    private readonly CancellationTokenSource _jobCts;
    private readonly CancellationTokenSource _stop = new();
    private readonly Func<DateTime> _utcNow;
    private DateTime _lastOk;

    public LeaseKeeper(ICadApi api, ClaimedJob job, ILog log, CancellationTokenSource jobCts, Func<DateTime> utcNow)
    {
        _api = api; Job = job; _log = log; _jobCts = jobCts; _utcNow = utcNow; _lastOk = utcNow();
    }

    public ClaimedJob Job { get; }
    public bool Abandoned { get; private set; }
    public string? AbandonReason { get; private set; }
    public int? ProcessId { get; private set; }

    public void TrackProcess(int pid) => ProcessId = pid;
    public void Stop() => _stop.Cancel();

    public async Task RunAsync()
    {
        var interval = TimeSpan.FromSeconds(Math.Max(5, Job.LeaseRenewSeconds));
        var tolerance = TimeSpan.FromSeconds(Math.Max(10, Job.LeaseSeconds - 10));
        while (!_stop.IsCancellationRequested && !_jobCts.IsCancellationRequested)
        {
            try { await Task.Delay(interval, _stop.Token); } catch (OperationCanceledException) { return; }
            try
            {
                await _api.ProgressAsync(Job.JobId, Job.LeaseToken, null, null, _stop.Token);
                _lastOk = _utcNow();
            }
            catch (CadApiException ex) when (ex.LeaseLost || ex.Revoked)
            {
                Abandon($"M4OS took the job back ({ex.Code})");
                return;
            }
            catch (OperationCanceledException) when (_stop.IsCancellationRequested) { return; }
            catch (Exception ex)
            {
                _log.Warn($"Lease renewal failed: {ex.Message}");
                if (_utcNow() - _lastOk > tolerance) { Abandon("no lease renewal for almost a full lease (network?)"); return; }
            }
        }
    }

    private void Abandon(string reason)
    {
        Abandoned = true;
        AbandonReason = reason;
        _log.Warn($"Stopping job {Job.JobId}: {reason}.");
        _jobCts.Cancel();
    }
}
