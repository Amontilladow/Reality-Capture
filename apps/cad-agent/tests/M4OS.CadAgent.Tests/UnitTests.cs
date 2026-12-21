using System.Net;
using System.Text;
using M4OS.CadAgent.Core;
using M4OS.CadAgent.Core.Api;
using M4OS.CadAgent.Core.AutoCad;
using M4OS.CadAgent.Core.Execution;
using M4OS.CadAgent.Core.Scheduling;
using Xunit;

namespace M4OS.CadAgent.Tests;

public class QcReportSummaryTests
{
    [Fact]
    public void Reads_the_Trial_01_official_report_104_errors_in_15_rows()
    {
        var s = QcReportSummary.Read(Fixture.ErrPath);
        Assert.True(s.Parsed, string.Join("; ", s.Problems));
        Assert.Equal(104, s.TotalErrors);
        Assert.Equal(15, s.Rows.Count);
        Assert.Equal(104, s.RowsTotal);
        Assert.Equal("2.3", s.ToolVersion);
        Assert.Equal("CONVERSION_DRAFT", s.DrawingName);
    }

    [Fact]
    public void A_report_that_does_not_add_up_or_cannot_be_read_is_not_parsed()
    {
        var tampered = Encoding.Latin1.GetBytes(Encoding.Latin1.GetString(Fixture.Err).Replace("|104 ", "|105 "));
        Assert.False(QcReportSummary.Parse(tampered).Parsed);
        Assert.False(QcReportSummary.Parse(Encoding.ASCII.GetBytes("garbage")).Parsed);
    }
}

public class ScriptTests
{
    [Fact]
    public void Convert_script_saves_as_2018_with_dialogs_off_and_a_quoted_path()
    {
        var s = ScriptBuilder.Convert(@"C:\work\job 1\out\A B.dwg", ConvertStrategy.Open);
        var lines = s.Split('\n').Select(l => l.TrimEnd('\r')).ToList();
        Assert.Contains("_.FILEDIA 0", lines);
        Assert.Contains("_.CMDDIA 0", lines);
        var i = lines.IndexOf("_.SAVEAS");
        Assert.Equal("2018", lines[i + 1]);
        Assert.Equal("\"C:\\work\\job 1\\out\\A B.dwg\"", lines[i + 2]);
        Assert.DoesNotContain("_.DXFIN", s);
    }

    [Fact]
    public void DxfIn_fallback_imports_the_drawing_first()
    {
        var s = ScriptBuilder.Convert(@"C:\o\a.dwg", ConvertStrategy.DxfIn, @"C:\i\a.dxf");
        Assert.True(s.IndexOf("_.DXFIN") < s.IndexOf("_.SAVEAS"));
        Assert.Contains("\"C:\\i\\a.dxf\"", s);
    }

    [Fact]
    public void Qc_script_loads_the_official_tool_unchanged_trusts_only_its_folder_and_runs_the_configured_command()
    {
        var s = ScriptBuilder.Qc(@"C:\M4OS\QC\DRM_CPDQC_V2.3.fas", "QC", new[] { "Y" });
        Assert.Contains("(load \"C:/M4OS/QC/DRM_CPDQC_V2.3.fas\")", s);
        Assert.Contains("TRUSTEDPATHS", s);
        Assert.Contains(";C:/M4OS/QC", s);
        var lines = s.Split('\n').Select(l => l.TrimEnd('\r')).Where(l => l.Length > 0).ToList();
        Assert.Equal("QC", lines[^2]);
        Assert.Equal("Y", lines[^1]);
        Assert.DoesNotContain("_.QSAVE", s);   // the QC markers must never be saved into the DWG
        Assert.DoesNotContain("_.SAVE", s);
        Assert.Throws<ArgumentException>(() => ScriptBuilder.Qc(@"C:\q.fas", "QC\n(command \"_.ERASE\")", Array.Empty<string>()));
    }

    [Fact]
    public void Core_Console_arguments_open_the_drawing_run_the_script_and_isolate_the_profile()
    {
        var a = CoreConsole.Arguments(@"C:\in\a.dxf", @"C:\w\convert.scr", "en-US", @"C:\w\acad-profile");
        Assert.Equal(new[] { "/i", @"C:\in\a.dxf", "/s", @"C:\w\convert.scr", "/l", "en-US", "/isolate", "M4OSCadAgent", @"C:\w\acad-profile" }, a);
        Assert.DoesNotContain("/i", CoreConsole.Arguments(null, "s.scr", "", null));
    }

    [Fact]
    public void Core_Console_UTF16_output_is_decoded()
    {
        Assert.Equal("Command: _.SAVEAS", ConsoleText.Decode(Encoding.Unicode.GetBytes("Command: _.SAVEAS")));
        Assert.Equal("plain", ConsoleText.Decode(Encoding.UTF8.GetBytes("plain")));
    }

    [Fact]
    public void Dwg_header_is_read_from_the_first_six_bytes()
    {
        var f = Path.Combine(Fixture.TempDir(), "a.dwg");
        File.WriteAllBytes(f, Encoding.ASCII.GetBytes("AC1032").Concat(new byte[10]).ToArray());
        Assert.Equal("AC1032", DwgHeader.Read(f));
        Assert.Null(DwgHeader.Read(f + ".missing"));
    }

    [Fact]
    public void The_err_written_during_this_run_with_the_drawing_name_is_chosen()
    {
        var d = Fixture.TempDir();
        var start = DateTime.UtcNow;
        var old = Path.Combine(d, "A.err"); File.WriteAllText(old, "x"); File.SetLastWriteTimeUtc(old, start.AddHours(-1));
        Assert.Null(QcReportLocator.Find(new[] { d }, "A", start));
        File.WriteAllText(Path.Combine(d, "Other.err"), "y");
        File.WriteAllText(Path.Combine(d, "A.err"), "z");
        Assert.EndsWith("A.err", QcReportLocator.Find(new[] { d, Path.Combine(d, "missing") }, "A", start));
    }
}

public class AvailabilityTests
{
    private static readonly Readiness Ready = new(true, true, "abc", null);

    [Fact]
    public void Available_when_ready_idle_and_resources_are_free()
    {
        var a = AvailabilityEvaluator.Evaluate(new AgentPolicy(), Ready, new FakeProbe(), false, false, false);
        Assert.Equal(("AVAILABLE", "OK", true), (a.State, a.Reason, a.Idle));
    }

    [Fact]
    public void Each_blocking_condition_gives_its_coarse_reason()
    {
        var p = new AgentPolicy { MinFreeMemoryMb = 4096, MaxCpuLoadPct = 50 };
        Assert.Equal("AUTOCAD_NOT_FOUND", AvailabilityEvaluator.Evaluate(p, Ready with { AutoCadFound = false }, new FakeProbe(), false, false, false).Reason);
        Assert.Equal("QC_TOOL_MISSING", AvailabilityEvaluator.Evaluate(p, Ready with { QcToolFound = false }, new FakeProbe(), false, false, false).Reason);
        Assert.Equal("QC_TOOL_HASH_MISMATCH", AvailabilityEvaluator.Evaluate(p, Ready with { ApprovedQcToolSha256 = "zzz" }, new FakeProbe(), false, false, false).Reason);
        Assert.Equal("RUNNING_JOB", AvailabilityEvaluator.Evaluate(p, Ready, new FakeProbe(), true, false, false).Reason);
        Assert.Equal("PAUSED_LOCALLY", AvailabilityEvaluator.Evaluate(p, Ready, new FakeProbe(), false, true, false).Reason);
        Assert.Equal("LOW_MEMORY", AvailabilityEvaluator.Evaluate(p, Ready, new FakeProbe { Memory = 1000 }, false, false, false).Reason);
        Assert.Equal("HIGH_CPU", AvailabilityEvaluator.Evaluate(p, Ready, new FakeProbe { Cpu = 90 }, false, false, false).Reason);
        // The employee's open AutoCAD is reported only as a generic local pause.
        Assert.Equal("PAUSED_LOCALLY", AvailabilityEvaluator.Evaluate(p, Ready, new FakeProbe { AcadRunning = true }, false, false, true).Reason);
        Assert.Equal("OK", AvailabilityEvaluator.Evaluate(p, Ready, new FakeProbe { AcadRunning = true }, false, false, false).Reason);
    }

    [Fact]
    public void Idle_is_a_yes_no_from_the_configured_minutes()
    {
        var p = new AgentPolicy { IdleMinutes = 10 };
        Assert.False(AvailabilityEvaluator.Evaluate(p, Ready, new FakeProbe { Idle = TimeSpan.FromMinutes(2) }, false, false, false).Idle);
        Assert.True(AvailabilityEvaluator.Evaluate(p, Ready, new FakeProbe { Idle = TimeSpan.FromMinutes(12) }, false, false, false).Idle);
    }

    [Theory]
    [InlineData("08:00", "17:00", 10, true)]
    [InlineData("08:00", "17:00", 18, false)]
    [InlineData("18:00", "07:00", 23, true)]   // overnight window
    [InlineData("18:00", "07:00", 12, false)]
    [InlineData("", "", 3, true)]
    public void Working_hours_including_overnight_windows(string start, string end, int hour, bool expected)
    {
        var p = new AgentPolicy { WorkingHoursStart = start, WorkingHoursEnd = end };
        Assert.Equal(expected, AvailabilityEvaluator.WithinWorkingTime(p, new DateTime(2026, 12, 21, hour, 30, 0)));
    }

    [Fact]
    public void Working_days()
    {
        var p = new AgentPolicy { WorkingDays = new[] { 1, 2, 3, 4, 5 } };   // Mon-Fri
        Assert.True(AvailabilityEvaluator.WithinWorkingTime(p, new DateTime(2026, 12, 21, 10, 0, 0)));   // Monday
        Assert.False(AvailabilityEvaluator.WithinWorkingTime(p, new DateTime(2026, 12, 20, 10, 0, 0)));  // Sunday
    }
}

public class ApiClientTests
{
    [Fact]
    public async Task Sends_the_device_token_to_M4OS_and_reads_the_data_envelope()
    {
        var h = new StubHandler(_ => StubHandler.Json(HttpStatusCode.OK, "{\"data\":{\"job\":null},\"error\":null}"));
        var api = new CadApiClient("https://api.m4os.com/api/v1/", () => "cad_secret", h);
        Assert.Null(await api.ClaimAsync(true, CancellationToken.None));
        var req = h.Requests.Single();
        Assert.Equal("https://api.m4os.com/api/v1/cad-agent/v1/jobs/claim", req.RequestUri!.ToString());
        Assert.Equal("Bearer cad_secret", req.Headers.Authorization!.ToString());
    }

    [Fact]
    public async Task Error_codes_from_M4OS_are_kept_so_the_agent_can_act_on_them()
    {
        var h = new StubHandler(_ => StubHandler.Json(HttpStatusCode.Conflict, "{\"data\":null,\"error\":{\"code\":\"CAD_LEASE_LOST\",\"message\":\"This workstation no longer holds this job.\"}}"));
        var api = new CadApiClient("https://x/api/v1", () => "cad_t", h, delay: _ => TimeSpan.Zero);
        var ex = await Assert.ThrowsAsync<CadApiException>(() => api.ProgressAsync("j", "l", null, null, CancellationToken.None));
        Assert.True(ex.LeaseLost);
        Assert.Single(h.Requests);   // 409 is final, not retried
    }

    [Fact]
    public async Task Transient_failures_are_retried()
    {
        var n = 0;
        var h = new StubHandler(_ => ++n < 3 ? new HttpResponseMessage(HttpStatusCode.ServiceUnavailable) : StubHandler.Json(HttpStatusCode.OK, "{\"data\":{\"status\":\"CONVERTING\",\"leaseExpiresAt\":\"x\"}}"));
        var api = new CadApiClient("https://x/api/v1", () => "cad_t", h, delay: _ => TimeSpan.Zero);
        var r = await api.ProgressAsync("j", "l", "CONVERTING", null, CancellationToken.None);
        Assert.Equal("CONVERTING", r.Status);
        Assert.Equal(3, n);
    }

    [Fact]
    public async Task Uploads_go_to_the_presigned_URL_with_the_signed_content_type_and_never_the_device_token()
    {
        var h = new StubHandler(_ => new HttpResponseMessage(HttpStatusCode.OK));
        var api = new CadApiClient("https://x/api/v1", () => "cad_secret", h);
        var f = Path.Combine(Fixture.TempDir(), "a.err");
        File.WriteAllBytes(f, Fixture.Err);
        await api.UploadAsync(new UploadSlot("a.err", "k", "https://r2.example/put?sig=1", "text/plain; charset=windows-1252"), f, CancellationToken.None);
        var req = h.Requests.Single();
        Assert.Equal(HttpMethod.Put, req.Method);
        Assert.Null(req.Headers.Authorization);
        Assert.Equal("text/plain; charset=windows-1252", req.Content!.Headers.ContentType!.ToString());
    }

    [Fact]
    public async Task Without_enrollment_nothing_is_sent()
    {
        var h = new StubHandler(_ => new HttpResponseMessage(HttpStatusCode.OK));
        var api = new CadApiClient("https://x/api/v1", () => null, h);
        var ex = await Assert.ThrowsAsync<CadApiException>(() => api.ClaimAsync(true, CancellationToken.None));
        Assert.Equal("CAD_AGENT_TOKEN_MISSING", ex.Code);
        Assert.Empty(h.Requests);
    }
}

public class UpdaterAndLocatorTests
{
    [Fact]
    public async Task An_update_whose_sha256_differs_from_the_approved_one_is_refused()
    {
        var h = new StubHandler(_ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(new byte[] { 1, 2, 3 }) });
        var u = new InstallerUpdater(new MemoryLog(), h);
        Assert.False(await u.ApplyAsync(new UpdateDirective("9.9.9", "https://downloads.example/setup.exe", new string('0', 64)), CancellationToken.None));
        Assert.False(await u.ApplyAsync(new UpdateDirective("9.9.9", "http://insecure.example/setup.exe", new string('0', 64)), CancellationToken.None));
    }

    [Fact]
    public void AutoCAD_choice_explicit_path_then_preferred_then_newest()
    {
        var all = new[]
        {
            new AutoCadInstall("AutoCAD 2025", "R25.0", "C:/A2025", "C:/A2025/accoreconsole.exe", null),
            new AutoCadInstall("AutoCAD 2022", "R24.1", "C:/A2022", "C:/A2022/accoreconsole.exe", null),
        };
        Assert.Equal(2025, AutoCadLocator.Choose(all, null, null)!.Year);
        Assert.Equal(2022, AutoCadLocator.Choose(all, "2022", null)!.Year);
        Assert.Equal("C:/X/accoreconsole.exe", AutoCadLocator.Choose(all, null, "C:/X/accoreconsole.exe", _ => true)!.AccoreconsolePath);
        Assert.Null(AutoCadLocator.Choose(Array.Empty<AutoCadInstall>(), null, null));
    }

    [Fact]
    public void Config_round_trips_and_defaults_match_the_pilot_kit()
    {
        var c = new AgentConfig();
        Assert.Equal("QC", c.QcCommand);
        Assert.Equal(@"C:\temp", c.QcReportDirectory);
        Assert.True(c.IsolateProfile);
        var f = Path.Combine(Fixture.TempDir(), "agent.json");
        c.QcExtraInput.Add("Y");
        c.Save(f);
        Assert.Equal("Y", AgentConfig.Load(f).QcExtraInput.Single());
    }
}
