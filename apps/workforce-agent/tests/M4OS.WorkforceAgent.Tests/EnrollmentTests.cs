using System.Net;
using M4OS.WorkforceAgent.Core;
using M4OS.WorkforceAgent.Core.Activity;
using M4OS.WorkforceAgent.Core.Api;
using Xunit;

namespace M4OS.WorkforceAgent.Tests;

public class EnrollmentTests
{
    private readonly AgentPaths _paths = new(Path.Combine(Temp.Dir(), "data"));

    [Fact]
    public async Task Enroll_stores_the_token_device_server_and_config()
    {
        var handler = new StubHandler(_ => StubHandler.Data(
            "{\"token\":\"wfa_secret\",\"deviceId\":\"0f6c-device\",\"employeeName\":\"Rahul K\",\"config\":{\"screenshotEnabled\":true,\"screenshotIntervalMinutes\":30,\"windowTitleEnabled\":false,\"sampleSeconds\":10,\"flushSeconds\":60}}"));
        var creds = new MemoryCredentialStore();
        var config = new LocalConfig();
        new ActivityQueue(_paths.QueueFile).Append(new[]
        {
            new ActivityItem { ClientEventId = "old", ApplicationNameRaw = "x.exe", ActivityType = ActivityTypes.Active, StartedAt = "2026-12-20T06:00:00.000Z", EndedAt = "2026-12-20T06:00:10.000Z" },
        });

        var result = await Enrollment.EnrollAsync(" k7q2-9mxa-4trb-h3zp ", "https://staging.m4os.com/", config, _paths, creds,
            server => new WorkforceApiClient(server, () => null, handler), new MemoryLog(), CancellationToken.None);

        Assert.Equal("wfa_secret", creds.Read());
        Assert.Equal("0f6c-device", result.DeviceId);
        var saved = LocalConfig.Load(_paths.ConfigFile);
        Assert.Equal("https://staging.m4os.com", saved.ServerUrl);
        Assert.Equal("0f6c-device", saved.DeviceId);
        Assert.Equal("Rahul K", saved.EmployeeName);
        Assert.True(saved.Capture.ScreenshotEnabled);
        Assert.DoesNotContain("wfa_secret", File.ReadAllText(_paths.ConfigFile));   // the token is never in config.json
        Assert.Equal(0, new ActivityQueue(_paths.QueueFile).Count);                 // nothing from an earlier enrollment is sent

        var req = Assert.Single(handler.Requests);
        Assert.Equal("https://staging.m4os.com/api/v1/workforce-agent/v1/enroll", req.Uri.ToString());
        Assert.Contains("\"code\":\"K7Q2-9MXA-4TRB-H3ZP\"", req.Text);
        Assert.Contains($"\"hostname\":\"{Environment.MachineName}\"", req.Text);
    }

    [Fact]
    public async Task The_default_server_is_api_m4os_com()
    {
        var handler = new StubHandler(_ => StubHandler.Data("{\"token\":\"wfa_x\",\"deviceId\":\"d\",\"config\":{}}"));
        var config = new LocalConfig();
        await Enrollment.EnrollAsync("CODE-CODE-CODE-CODE", null, config, _paths, new MemoryCredentialStore(),
            server => new WorkforceApiClient(server, () => null, handler), new MemoryLog(), CancellationToken.None);
        Assert.Equal("https://api.m4os.com", LocalConfig.Load(_paths.ConfigFile).ServerUrl);
        Assert.StartsWith("https://api.m4os.com/api/v1/workforce-agent/v1/enroll", handler.Requests.Single().Uri.ToString());
    }

    [Fact]
    public async Task A_refused_code_stores_nothing()
    {
        var handler = new StubHandler(_ => StubHandler.Error(HttpStatusCode.BadRequest, ErrorCodes.EnrollmentCodeInvalid));
        var creds = new MemoryCredentialStore();
        var ex = await Assert.ThrowsAsync<WorkforceApiException>(() => Enrollment.EnrollAsync("USED-USED-USED-USED", null, new LocalConfig(), _paths, creds,
            server => new WorkforceApiClient(server, () => null, handler), new MemoryLog(), CancellationToken.None));
        Assert.Equal(ErrorCodes.EnrollmentCodeInvalid, ex.Code);
        Assert.Null(creds.Read());
        Assert.False(File.Exists(_paths.ConfigFile));
    }

    [Fact]
    public void Dpapi_store_round_trips_for_this_user()
    {
        var store = new DpapiCredentialStore(_paths.CredentialFile);
        store.Write("wfa_round_trip");
        Assert.Equal("wfa_round_trip", store.Read());
        Assert.DoesNotContain("wfa_round_trip", System.Text.Encoding.UTF8.GetString(File.ReadAllBytes(_paths.CredentialFile)));
        store.Delete();
        Assert.Null(store.Read());
    }
}
