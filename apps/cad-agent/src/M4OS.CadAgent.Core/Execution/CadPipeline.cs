using M4OS.CadAgent.Core.Api;
using M4OS.CadAgent.Core.AutoCad;

namespace M4OS.CadAgent.Core.Execution;

public sealed record ConvertResult(string DwgPath, string DwgFormat, ProcessResult Process, string ConsoleLogPath);
public sealed record QcResult(string ErrPath, string ErrSha256, ProcessResult Process, string ConsoleLogPath, bool Reopened);

/// <summary>
/// The two AutoCAD steps, independent of M4OS so the same code runs in the agent and in the offline pilot
/// command ("M4OS.CadAgent.exe poc"):
///   1. Core Console opens the prepared DXF and saves it as an AutoCAD 2018 DWG (AC1032).
///   2. Core Console reopens that DWG (proving it opens), loads the official QC tool unchanged and runs it.
///      The drawing is not saved afterwards; the .err the tool writes is copied byte for byte.
/// Nothing is substituted: if the official tool cannot run here, the step fails with the console evidence.
/// </summary>
public sealed class CadPipeline
{
    public const string SaveAsMarker = "M4OS_SAVEAS_DONE";
    public const string ReopenMarker = "M4OS_REOPEN_OK";

    private readonly AgentConfig _config;
    private readonly AutoCadInstall _install;
    private readonly IProcessRunner _runner;
    private readonly ILog _log;

    public CadPipeline(AgentConfig config, AutoCadInstall install, IProcessRunner runner, ILog log)
    {
        _config = config; _install = install; _runner = runner; _log = log;
    }

    public async Task<ConvertResult> ConvertAsync(string inputDxf, string outputDwg, string workDir, TimeSpan timeout, Action<int>? onStarted, CancellationToken ct)
    {
        var script = Path.Combine(workDir, "convert.scr");
        var body = ScriptBuilder.Convert(outputDwg, _config.ConvertStrategy, _config.ConvertStrategy == ConvertStrategy.DxfIn ? inputDxf : null)
                   + $"(princ \"\\n{SaveAsMarker}\")\n";
        await File.WriteAllTextAsync(script, body, ct);
        var args = CoreConsole.Arguments(_config.ConvertStrategy == ConvertStrategy.Open ? inputDxf : null, script, _config.ConsoleLanguage, Isolate(workDir));
        _log.Info($"Converting {Path.GetFileName(inputDxf)} to DWG 2018 with {_install.Product}.");
        var result = await _runner.RunAsync(_install.AccoreconsolePath, args, workDir, timeout, onStarted, ct);
        var logPath = Path.Combine(workDir, "console-convert.log");
        await File.WriteAllTextAsync(logPath, Header("convert", args, result) + result.Output, CancellationToken.None);
        ct.ThrowIfCancellationRequested();

        if (result.TimedOut) throw new JobFailure(FailureReason.Timeout, $"DWG conversion did not finish within {timeout.TotalMinutes:0} minutes.", true);
        if (!File.Exists(outputDwg))
        {
            var crashed = result.ExitCode != 0;
            var problems = string.Join(" | ", CoreConsole.ProblemLines(result.Output));
            throw new JobFailure(crashed ? FailureReason.AutoCadCrashed : FailureReason.DwgNotCreated,
                $"Core Console did not create the DWG (exit code {result.ExitCode}). {problems}".Trim(), crashed);
        }
        var format = DwgHeader.Read(outputDwg) ?? "";
        if (format != "AC1032") throw new JobFailure(FailureReason.DwgWrongFormat, $"The DWG was saved as {format}, not AC1032 (AutoCAD 2018).", false);
        _log.Info($"DWG created: {Path.GetFileName(outputDwg)} ({new FileInfo(outputDwg).Length} bytes, {format}).");
        return new ConvertResult(outputDwg, format, result, logPath);
    }

    public async Task<QcResult> RunQcAsync(string dwgPath, string workDir, TimeSpan timeout, Action<int>? onStarted, CancellationToken ct)
    {
        if (!File.Exists(_config.QcToolPath)) throw new JobFailure(FailureReason.AgentNotReady, "The official QC tool file is missing on this workstation.", true);
        Directory.CreateDirectory(_config.QcReportDirectory);   // the tool writes its report here (c:\temp for v2.3)
        var stem = Path.GetFileNameWithoutExtension(dwgPath);
        var script = Path.Combine(workDir, "qc.scr");
        var body = $"(princ (strcat \"\\n{ReopenMarker} \" (getvar \"DWGNAME\")))\n"
                   + ScriptBuilder.Qc(_config.QcToolPath, _config.QcCommand, _config.QcExtraInput);
        string exe;
        IReadOnlyList<string> args;
        if (_config.QcEngine == QcEngine.HiddenFullAutoCad)
        {
            // Approved fallback, used only if the pilot shows the official tool cannot run in Core Console. A separate
            // full AutoCAD process (never the employee's open AutoCAD), started minimised without the splash screen,
            // runs the same script and quits without saving. Requires acad.exe; a dialog that needs a click still
            // blocks it, which the timeout turns into a failure rather than a hang.
            exe = _install.AcadExePath ?? throw new JobFailure(FailureReason.AgentNotReady, "Full AutoCAD (acad.exe) was not found for the fallback QC engine.", true);
            body += "_.QUIT\n_N\n";
            args = new[] { dwgPath, "/nologo", "/b", script };
        }
        else
        {
            exe = _install.AccoreconsolePath;
            args = CoreConsole.Arguments(dwgPath, script, _config.ConsoleLanguage, Isolate(workDir));
        }
        await File.WriteAllTextAsync(script, body, ct);
        var started = DateTime.UtcNow;
        _log.Info($"Running the official QC tool ({Path.GetFileName(_config.QcToolPath)}, command {_config.QcCommand}, engine {_config.QcEngine}) on {Path.GetFileName(dwgPath)}.");
        var result = await _runner.RunAsync(exe, args, workDir, timeout, onStarted, ct);
        var logPath = Path.Combine(workDir, "console-qc.log");
        await File.WriteAllTextAsync(logPath, Header("qc", args, result) + result.Output, CancellationToken.None);
        ct.ThrowIfCancellationRequested();

        var reopened = result.Output.Contains(ReopenMarker, StringComparison.Ordinal);
        if (result.TimedOut) throw new JobFailure(FailureReason.Timeout, $"The official QC did not finish within {timeout.TotalMinutes:0} minutes.", true);
        var found = QcReportLocator.Find(new[] { _config.QcReportDirectory, Path.GetDirectoryName(dwgPath)!, workDir }, stem, started);
        if (found is null)
        {
            var problems = string.Join(" | ", CoreConsole.ProblemLines(result.Output));
            if (result.ExitCode != 0) throw new JobFailure(FailureReason.AutoCadCrashed, $"Core Console stopped during QC (exit code {result.ExitCode}). {problems}".Trim(), true);
            throw new JobFailure(FailureReason.QcReportMissing,
                $"The official QC tool wrote no .err report. {(reopened ? "" : "The DWG may not have reopened. ")}{problems}".Trim(), false);
        }
        // Preserve the original report: copy bytes unchanged, check the copy, then remove the tool's file so the
        // next run cannot pick it up.
        var errCopy = Path.Combine(workDir, "out", stem + ".err");
        Directory.CreateDirectory(Path.GetDirectoryName(errCopy)!);
        File.Copy(found, errCopy, overwrite: true);
        var sha = Hashing.Sha256File(errCopy);
        if (sha != Hashing.Sha256File(found)) throw new JobFailure(FailureReason.QcFailed, "The copied .err does not match the tool's report.", true);
        if (!string.Equals(Path.GetDirectoryName(found), Path.GetDirectoryName(errCopy), StringComparison.OrdinalIgnoreCase))
        {
            try { File.Delete(found); } catch (IOException) { }
        }
        _log.Info($"Official QC report captured: {Path.GetFileName(errCopy)} (sha256 {sha[..12]}…).");
        return new QcResult(errCopy, sha, result, logPath, reopened);
    }

    private string? Isolate(string workDir) => _config.IsolateProfile ? Path.Combine(workDir, "acad-profile") : null;

    private string Header(string step, IReadOnlyList<string> args, ProcessResult r) =>
        $"# M4OS CAD Agent {AgentInfo.Version} - step {step}{Environment.NewLine}"
        + $"# exe: {_install.AccoreconsolePath}{Environment.NewLine}"
        + $"# args: {string.Join(' ', args.Select(a => a.Contains(' ') ? $"\"{a}\"" : a))}{Environment.NewLine}"
        + $"# exit code: {r.ExitCode}, duration: {r.Duration.TotalSeconds:0.0}s, timed out: {r.TimedOut}{Environment.NewLine}"
        + "# ---- console output ----" + Environment.NewLine;
}
