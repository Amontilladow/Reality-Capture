using System.Net;
using M4OS.CadAgent.Core;
using M4OS.CadAgent.Core.Api;
using M4OS.CadAgent.Core.AutoCad;
using M4OS.CadAgent.Core.State;
using Xunit;

namespace M4OS.CadAgent.Tests;

public class AgentHostTests
{
    private readonly string _root = Fixture.TempDir();

    private (AgentHost Host, FakeApi Api, MemoryCredentialStore Creds, AgentPaths Paths) Make()
    {
        var paths = new AgentPaths(Path.Combine(_root, "data"));
        var fas = Path.Combine(_root, "DRM_CPDQC_V2.3.fas");
        File.WriteAllBytes(fas, new byte[] { 9 });
        var config = new AgentConfig { QcToolPath = fas, QcReportDirectory = Path.Combine(_root, "temp") };
        var api = new FakeApi();
        var creds = new MemoryCredentialStore();
        creds.Write("cad_test");
        var install = new AutoCadInstall("AutoCAD 2025", "R25.0", "C:/acad", "C:/acad/accoreconsole.exe", null);
        var host = new AgentHost(config, paths, api, creds, new FakeProbe(), new FakeAutoCad(config.QcReportDirectory), new MemoryLog(),
            findAutoCad: () => new[] { install }) { PollInterval = TimeSpan.FromMilliseconds(50) };
        return (host, api, creds, paths);
    }

    [Fact]
    public async Task After_a_crash_the_interrupted_job_is_reported_and_its_folder_removed()
    {
        var (host, api, _, paths) = Make();
        var dir = Directory.CreateDirectory(Path.Combine(_root, "work", "job-7-a2")).FullName;
        new LocalStateStore(paths.StateFile).Write(new CurrentJob("job-7", "lease-7", dir, DateTime.UtcNow, ProcessId: 999_999));
        await host.RecoverAsync(CancellationToken.None);
        Assert.Equal(FailureReason.AgentRestarted, api.Failures.Single().Reason);
        Assert.True(api.Failures.Single().Retryable);
        Assert.False(Directory.Exists(dir));
        Assert.Null(new LocalStateStore(paths.StateFile).Read());
    }

    [Fact]
    public async Task A_revoked_workstation_stops_and_forgets_its_device_token()
    {
        var (host, api, creds, _) = Make();
        api.OnHeartbeat = () => new CadApiException(HttpStatusCode.Unauthorized, "CAD_AGENT_REVOKED", "revoked");
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var exit = await host.RunAsync(cts.Token);
        Assert.Equal(HostExit.Revoked, exit);
        Assert.Null(creds.Read());
    }

    [Fact]
    public async Task An_unenrolled_workstation_does_not_poll()
    {
        var (host, api, creds, _) = Make();
        creds.Delete();
        Assert.Equal(HostExit.NotEnrolled, await host.RunAsync(CancellationToken.None));
        Assert.Empty(api.Calls);
    }

    [Fact]
    public async Task Heartbeat_reports_operational_facts_only()
    {
        var (host, api, _, _) = Make();
        await host.HeartbeatOnceAsync(CancellationToken.None);
        var hb = api.LastHeartbeat!;
        Assert.Equal("AVAILABLE", hb.Availability);
        Assert.True(hb.AccoreconsoleFound);
        Assert.NotNull(hb.QcToolSha256);
        Assert.All(hb.Health!, kv => Assert.True(kv.Value is bool or long or int, $"{kv.Key} is {kv.Value?.GetType().Name}"));
    }

    [Fact]
    public void The_wire_model_has_no_field_that_could_carry_activity_data()
    {
        // Privacy guard: if someone adds e.g. WindowTitle or Screenshot to the heartbeat, this fails.
        var allowed = new HashSet<string> { "Name", "AgentVersion", "OsVersion", "AutocadProduct", "AutocadVersion", "AccoreconsolePath",
            "AccoreconsoleFound", "QcToolSha256", "Availability", "AvailabilityReason", "CpuLoadPct", "MemoryAvailableMb", "Health", "EqualityContract" };
        var props = typeof(HeartbeatRequest).GetProperties(System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)
            .Select(p => p.Name);
        Assert.All(props, p => Assert.Contains(p, allowed));
    }
}
