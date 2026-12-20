using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Text.Json;
using M4OS.CadAgent.Core;
using M4OS.CadAgent.Core.Api;
using M4OS.CadAgent.Core.AutoCad;
using M4OS.CadAgent.Core.Execution;
using M4OS.CadAgent.Core.Platform;

namespace M4OS.CadAgent;

/// <summary>
/// M4OS.CadAgent.exe [run]                         background agent (started at sign-in by the installer)
/// M4OS.CadAgent.exe enroll --code CODE [--server URL] [--qc-tool PATH]
/// M4OS.CadAgent.exe health                        local readiness report
/// M4OS.CadAgent.exe poc --dxf FILE [--out DIR]    pilot run on one drawing, no server involved
/// M4OS.CadAgent.exe pause | resume                stop / restart taking jobs on this workstation
/// </summary>
[SupportedOSPlatform("windows")]
public static class Program
{
    public static async Task<int> Main(string[] args)
    {
        AttachConsole(-1);   // WinExe: print to the console it was started from, if any
        var paths = AgentPaths.Default();
        Directory.CreateDirectory(paths.DataRoot);
        var command = args.FirstOrDefault()?.ToLowerInvariant() ?? "run";
        var interactive = command != "run";
        var log = new FileLog(paths.LogDir, echoToConsole: interactive);
        var config = AgentConfig.Load(paths.ConfigFile);
        var credentials = new DpapiCredentialStore(paths.CredentialFile);
        try
        {
            return command switch
            {
                "run" => await RunAsync(config, paths, credentials, log),
                "enroll" => await EnrollAsync(args, config, paths, credentials, log),
                "health" => Health(config, paths, log),
                "poc" => await PocAsync(args, config, log),
                "pause" => Touch(paths.PauseFlag, true, log),
                "resume" => Touch(paths.PauseFlag, false, log),
                _ => Usage(),
            };
        }
        catch (Exception ex)
        {
            log.Error($"Command {command} failed", ex);
            return 1;
        }
    }

    private static async Task<int> RunAsync(AgentConfig config, AgentPaths paths, ICredentialStore credentials, ILog log)
    {
        using var single = new Mutex(true, @"Local\M4OS.CadAgent", out var first);
        if (!first) { log.Info("Another copy of the CAD agent is already running in this session."); return 0; }
        using var cts = new CancellationTokenSource();
        Console.CancelKeyPress += (_, e) => { e.Cancel = true; cts.Cancel(); };
        AppDomain.CurrentDomain.ProcessExit += (_, _) => cts.Cancel();   // sign-out / shutdown
        var api = new CadApiClient(config.ServerUrl, credentials.Read);
        var host = new AgentHost(config, paths, api, credentials, new WindowsSystemProbe(), new ProcessRunner(), log, updater: new InstallerUpdater(log));
        var exit = await host.RunAsync(cts.Token);
        return exit is HostExit.Stopped or HostExit.UpdateStarted ? 0 : 2;
    }

    private static async Task<int> EnrollAsync(string[] args, AgentConfig config, AgentPaths paths, ICredentialStore credentials, ILog log)
    {
        var code = Arg(args, "--code") ?? throw new ArgumentException("--code is required (create one in M4OS: CAD Workstations > Add workstation).");
        if (Arg(args, "--server") is { } server) config.ServerUrl = server;
        if (Arg(args, "--qc-tool") is { } fas) config.QcToolPath = fas;
        config.Save(paths.ConfigFile);
        var install = AutoCadLocator.Choose(AutoCadLocator.FindAll(), config.PreferredAutoCad, config.AccoreconsolePath);
        var api = new CadApiClient(config.ServerUrl, () => null);
        var result = await api.EnrollAsync(new EnrollRequest
        {
            Code = code, Name = AgentInfo.MachineName, AgentVersion = AgentInfo.Version, OsVersion = AgentInfo.OsVersion,
            AutocadProduct = install?.Product, AutocadVersion = install?.Version, AccoreconsolePath = install?.AccoreconsolePath,
            AccoreconsoleFound = install is not null, QcToolSha256 = File.Exists(config.QcToolPath) ? Hashing.Sha256File(config.QcToolPath) : null,
        }, CancellationToken.None);
        credentials.Write(result.Token);
        log.Info($"Enrolled as {AgentInfo.MachineName} (agent {result.AgentId}). The device token is stored encrypted for this Windows user.");
        if (install is null) log.Warn("AutoCAD Core Console was not found: this workstation will not receive jobs until it is.");
        return 0;
    }

    private static int Health(AgentConfig config, AgentPaths paths, ILog log)
    {
        var all = AutoCadLocator.FindAll();
        var install = AutoCadLocator.Choose(all, config.PreferredAutoCad, config.AccoreconsolePath);
        var report = new
        {
            agentVersion = AgentInfo.Version, os = AgentInfo.OsVersion, enrolled = new DpapiCredentialStore(paths.CredentialFile).Read() is not null,
            server = config.ServerUrl, autocadInstalls = all, selected = install,
            qcTool = new { path = config.QcToolPath, exists = File.Exists(config.QcToolPath), sha256 = File.Exists(config.QcToolPath) ? Hashing.Sha256File(config.QcToolPath) : null },
            checks = HealthCheck.Run(config, paths, install, new WindowsSystemProbe()),
            paused = File.Exists(paths.PauseFlag),
            privacyPolicy = Path.Combine(AppContext.BaseDirectory, "PRIVACY.txt"),
            endUserAgreement = Path.Combine(AppContext.BaseDirectory, "EULA.txt"),
        };
        Console.WriteLine(JsonSerializer.Serialize(report, AgentConfig.Json));
        return install is not null && File.Exists(config.QcToolPath) ? 0 : 3;
    }

    /// <summary>
    /// Milestone 1 on the real workstation, with the production code path: DXF -> AC1032 DWG -> official QC -> .err.
    /// Writes everything (DWG, .err, console logs, result.json with hashes) to --out for comparison with the manual run.
    /// </summary>
    private static async Task<int> PocAsync(string[] args, AgentConfig config, ILog log)
    {
        var dxf = Path.GetFullPath(Arg(args, "--dxf") ?? throw new ArgumentException("--dxf is required."));
        if (Arg(args, "--qc-tool") is { } fas) config.QcToolPath = fas;
        if (Arg(args, "--qc-command") is { } cmd) config.QcCommand = cmd;
        if (Arg(args, "--engine") is { } engine) config.QcEngine = Enum.Parse<QcEngine>(engine, ignoreCase: true);
        var stem = Path.GetFileNameWithoutExtension(dxf);
        var outDir = Path.GetFullPath(Arg(args, "--out") ?? Path.Combine(Environment.CurrentDirectory, $"poc-{stem}-{DateTime.Now:yyyyMMdd-HHmmss}"));
        Directory.CreateDirectory(Path.Combine(outDir, "out"));
        var install = AutoCadLocator.Choose(AutoCadLocator.FindAll(), config.PreferredAutoCad, config.AccoreconsolePath)
                      ?? throw new InvalidOperationException("AutoCAD Core Console (accoreconsole.exe) was not found.");
        var input = Path.Combine(outDir, Path.GetFileName(dxf));
        File.Copy(dxf, input, overwrite: true);
        var pipeline = new CadPipeline(config, install, new ProcessRunner(), log);
        var result = new Dictionary<string, object?>
        {
            ["agentVersion"] = AgentInfo.Version, ["autocad"] = install, ["input"] = new { file = Path.GetFileName(dxf), sha256 = Hashing.Sha256File(dxf) },
            ["qcTool"] = new { file = config.QcToolPath, sha256 = File.Exists(config.QcToolPath) ? Hashing.Sha256File(config.QcToolPath) : null, command = config.QcCommand, engine = config.QcEngine.ToString() },
            ["startedUtc"] = DateTime.UtcNow,
        };
        var exitCode = 0;
        try
        {
            var convert = await pipeline.ConvertAsync(input, Path.Combine(outDir, "out", stem + ".dwg"), outDir, TimeSpan.FromMinutes(20), null, CancellationToken.None);
            result["dwg"] = new { path = convert.DwgPath, format = convert.DwgFormat, sha256 = Hashing.Sha256File(convert.DwgPath), exitCode = convert.Process.ExitCode, seconds = convert.Process.Duration.TotalSeconds };
            var qc = await pipeline.RunQcAsync(convert.DwgPath, outDir, TimeSpan.FromMinutes(20), null, CancellationToken.None);
            result["err"] = new { path = qc.ErrPath, sha256 = qc.ErrSha256, exitCode = qc.Process.ExitCode, seconds = qc.Process.Duration.TotalSeconds, dwgReopened = qc.Reopened };
            var parsed = QcReportSummary.Read(qc.ErrPath);
            result["officialQc"] = parsed;
            log.Info($"POC finished: DWG {convert.DwgFormat}, official QC total errors {parsed.TotalErrors?.ToString() ?? "UNREADABLE"}.");
        }
        catch (JobFailure f)
        {
            result["failure"] = new { f.Reason, f.Message, f.Retryable };
            log.Error($"POC stopped: {f.Reason}: {f.Message}");
            exitCode = 4;
        }
        result["finishedUtc"] = DateTime.UtcNow;
        await File.WriteAllTextAsync(Path.Combine(outDir, "result.json"), JsonSerializer.Serialize(result, AgentConfig.Json));
        Console.WriteLine($"Results: {outDir}");
        return exitCode;
    }

    private static int Touch(string flag, bool on, ILog log)
    {
        if (on) File.WriteAllText(flag, DateTime.UtcNow.ToString("O")); else if (File.Exists(flag)) File.Delete(flag);
        log.Info(on ? "Paused: this workstation will not take CAD jobs until resumed." : "Resumed: this workstation can take CAD jobs.");
        return 0;
    }

    private static int Usage()
    {
        Console.WriteLine("Usage: M4OS.CadAgent.exe [run | enroll --code CODE [--server URL] [--qc-tool PATH] | health | poc --dxf FILE [--out DIR] [--qc-command QC] [--engine CoreConsole|HiddenFullAutoCad] | pause | resume]");
        return 64;
    }

    private static string? Arg(string[] args, string name)
    {
        var i = Array.FindIndex(args, a => a.Equals(name, StringComparison.OrdinalIgnoreCase));
        return i >= 0 && i + 1 < args.Length ? args[i + 1] : null;
    }

    [DllImport("kernel32.dll")] private static extern bool AttachConsole(int processId);
}
