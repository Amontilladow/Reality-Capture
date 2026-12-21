using System.Net;
using System.Text.Json;
using M4OS.WorkforceAgent.Core.Api;
using Xunit;

namespace M4OS.WorkforceAgent.Tests;

/// <summary>The wire format must match docs/workforce-agent-api.md exactly.</summary>
public class ApiClientTests
{
    private const string Base = "https://api.m4os.com/api/v1/workforce-agent/v1";

    private static (WorkforceApiClient Client, StubHandler Handler) Make(Func<HttpRequestMessage, HttpResponseMessage> respond, string? token = "wfa_test")
    {
        var handler = new StubHandler(respond);
        return (new WorkforceApiClient("https://api.m4os.com", () => token, handler), handler);
    }

    private static string[] Names(JsonElement e) => e.EnumerateObject().Select(p => p.Name).OrderBy(n => n, StringComparer.Ordinal).ToArray();

    private static string[] Sorted(params string[] names) => names.OrderBy(n => n, StringComparer.Ordinal).ToArray();

    [Theory]
    [InlineData("https://api.m4os.com")]
    [InlineData("https://api.m4os.com/")]
    [InlineData("https://api.m4os.com/api/v1")]
    [InlineData("https://api.m4os.com/api/v1/")]
    public void The_base_path_is_api_v1_workforce_agent_v1(string server)
    {
        Assert.Equal(Base, WorkforceApiClient.BuildBaseUrl(server));
    }

    [Fact]
    public async Task Activities_use_the_contract_field_names()
    {
        var (client, handler) = Make(_ => StubHandler.Data("{\"inserted\":2,\"duplicates\":0}"));
        var result = await client.SendActivitiesAsync(new ActivitiesRequest
        {
            Activities = new[]
            {
                new ActivityItem { ClientEventId = "a1", ApplicationNameRaw = "acad.exe", ActivityType = ActivityTypes.Active, WindowTitle = "A.dwg", StartedAt = "2026-12-21T06:00:00.000Z", EndedAt = "2026-12-21T06:00:10.000Z" },
                new ActivityItem { ClientEventId = "a2", ApplicationNameRaw = "chrome.exe", ActivityType = ActivityTypes.Idle, StartedAt = "2026-12-21T06:00:10.000Z", EndedAt = "2026-12-21T06:05:10.000Z" },
            },
        }, CancellationToken.None);

        Assert.Equal(2, result.Inserted);
        var req = Assert.Single(handler.Requests);
        Assert.Equal(HttpMethod.Post, req.Method);
        Assert.Equal($"{Base}/activities", req.Uri.ToString());
        Assert.Equal("Bearer wfa_test", req.Authorization);
        Assert.Equal("application/json", req.ContentType);

        using var doc = JsonDocument.Parse(req.Text);
        Assert.Equal(Sorted("activities"), Names(doc.RootElement));
        var items = doc.RootElement.GetProperty("activities").EnumerateArray().ToArray();
        Assert.Equal(Sorted("clientEventId", "applicationNameRaw", "activityType", "windowTitle", "startedAt", "endedAt"), Names(items[0]));
        Assert.Equal(Sorted("clientEventId", "applicationNameRaw", "activityType", "startedAt", "endedAt"), Names(items[1]));   // no title: field left out
        Assert.Equal("ACTIVE", items[0].GetProperty("activityType").GetString());
        Assert.Equal("IDLE", items[1].GetProperty("activityType").GetString());
    }

    [Fact]
    public async Task Enroll_uses_the_contract_field_names_and_no_token()
    {
        var (client, handler) = Make(_ => StubHandler.Data(
            "{\"token\":\"wfa_new\",\"deviceId\":\"8d7c\",\"employeeName\":\"Rahul K\",\"config\":{\"screenshotEnabled\":true,\"screenshotIntervalMinutes\":15,\"windowTitleEnabled\":false,\"sampleSeconds\":10,\"flushSeconds\":60}}"),
            token: null);
        var r = await client.EnrollAsync(new EnrollRequest { Code = "K7Q2-9MXA-4TRB-H3ZP", Hostname = "DRAFT-PC-07", AgentVersion = "0.1.0", OsVersion = "Windows 11" }, CancellationToken.None);

        Assert.Equal("wfa_new", r.Token);
        Assert.Equal("8d7c", r.DeviceId);
        Assert.Equal("Rahul K", r.EmployeeName);
        Assert.True(r.Config.ScreenshotEnabled);
        Assert.Equal(15, r.Config.ScreenshotIntervalMinutes);
        var req = Assert.Single(handler.Requests);
        Assert.Equal($"{Base}/enroll", req.Uri.ToString());
        Assert.Null(req.Authorization);
        using var doc = JsonDocument.Parse(req.Text);
        Assert.Equal(Sorted("code", "hostname", "agentVersion", "osVersion"), Names(doc.RootElement));
    }

    [Fact]
    public async Task Heartbeat_sends_agent_version_and_returns_the_config()
    {
        var (client, handler) = Make(_ => StubHandler.Data(
            "{\"screenshotEnabled\":true,\"screenshotIntervalMinutes\":20,\"windowTitleEnabled\":true,\"sampleSeconds\":15,\"flushSeconds\":120}"));
        var config = await client.HeartbeatAsync(new HeartbeatRequest { AgentVersion = "0.1.0" }, CancellationToken.None);
        Assert.Equal(new CaptureConfig { ScreenshotEnabled = true, ScreenshotIntervalMinutes = 20, WindowTitleEnabled = true, SampleSeconds = 15, FlushSeconds = 120 }, config);
        var req = Assert.Single(handler.Requests);
        Assert.Equal($"{Base}/heartbeat", req.Uri.ToString());
        using var doc = JsonDocument.Parse(req.Text);
        Assert.Equal(Sorted("agentVersion"), Names(doc.RootElement));
    }

    [Fact]
    public async Task Screenshot_calls_use_the_contract_paths_and_names()
    {
        var (client, handler) = Make(r => r.RequestUri!.AbsolutePath.EndsWith("upload-url")
            ? StubHandler.Data("{\"uploadUrl\":\"https://r2.example/put?sig=1\",\"storageKey\":\"co/ws/1.jpg\"}")
            : StubHandler.Data("{\"id\":\"row-1\"}"));
        var slot = await client.CreateScreenshotUploadUrlAsync(CancellationToken.None);
        await client.RecordScreenshotAsync(new ScreenshotRequest { StorageKey = slot.StorageKey, CapturedAt = "2026-12-21T06:00:00.000Z" }, CancellationToken.None);

        Assert.Equal("https://r2.example/put?sig=1", slot.UploadUrl);
        Assert.Equal($"{Base}/screenshots/upload-url", handler.Requests[0].Uri.ToString());
        Assert.Equal("{}", handler.Requests[0].Text);
        Assert.Equal($"{Base}/screenshots", handler.Requests[1].Uri.ToString());
        using var doc = JsonDocument.Parse(handler.Requests[1].Text);
        Assert.Equal(Sorted("storageKey", "capturedAt"), Names(doc.RootElement));
        Assert.All(handler.Requests, r => Assert.Equal("Bearer wfa_test", r.Authorization));
    }

    [Fact]
    public async Task The_screenshot_put_is_a_jpeg_without_the_device_token()
    {
        var (client, handler) = Make(_ => new HttpResponseMessage(HttpStatusCode.OK));
        var bytes = new byte[] { 0xFF, 0xD8, 1, 2, 3, 0xFF, 0xD9 };
        await client.UploadScreenshotAsync("https://r2.example/put?sig=1", bytes, CancellationToken.None);
        var req = Assert.Single(handler.Requests);
        Assert.Equal(HttpMethod.Put, req.Method);
        Assert.Null(req.Authorization);
        Assert.Equal("image/jpeg", req.ContentType);
        Assert.Equal(bytes, req.Body);
    }

    [Theory]
    [InlineData(ErrorCodes.Revoked, true, true)]
    [InlineData(ErrorCodes.TokenInvalid, true, false)]
    [InlineData(ErrorCodes.TokenMissing, true, false)]
    public async Task Unauthorized_codes_are_auth_failures(string code, bool auth, bool revoked)
    {
        var (client, _) = Make(_ => StubHandler.Error(HttpStatusCode.Unauthorized, code));
        var ex = await Assert.ThrowsAsync<WorkforceApiException>(() => client.HeartbeatAsync(new HeartbeatRequest { AgentVersion = "0.1.0" }, CancellationToken.None));
        Assert.Equal(code, ex.Code);
        Assert.Equal(auth, ex.IsAuthFailure);
        Assert.Equal(revoked, ex.Revoked);
    }

    [Fact]
    public async Task Screenshots_disabled_is_recognised()
    {
        var (client, _) = Make(_ => StubHandler.Error(HttpStatusCode.Forbidden, ErrorCodes.ScreenshotsDisabled));
        var ex = await Assert.ThrowsAsync<WorkforceApiException>(() => client.CreateScreenshotUploadUrlAsync(CancellationToken.None));
        Assert.True(ex.ScreenshotsDisabled);
        Assert.False(ex.IsAuthFailure);
        Assert.Equal(HttpStatusCode.Forbidden, ex.Status);
    }

    [Fact]
    public async Task A_missing_token_fails_locally_without_calling_the_server()
    {
        var (client, handler) = Make(_ => StubHandler.Data("{}"), token: null);
        var ex = await Assert.ThrowsAsync<WorkforceApiException>(() => client.HeartbeatAsync(new HeartbeatRequest { AgentVersion = "0.1.0" }, CancellationToken.None));
        Assert.Equal(ErrorCodes.TokenMissing, ex.Code);
        Assert.Empty(handler.Requests);
    }

    [Fact]
    public async Task A_server_error_without_envelope_keeps_the_status()
    {
        var (client, _) = Make(_ => new HttpResponseMessage(HttpStatusCode.BadGateway) { Content = new StringContent("<html>bad gateway</html>") });
        var ex = await Assert.ThrowsAsync<WorkforceApiException>(() => client.HeartbeatAsync(new HeartbeatRequest { AgentVersion = "0.1.0" }, CancellationToken.None));
        Assert.Equal(HttpStatusCode.BadGateway, ex.Status);
        Assert.Null(ex.Code);
        Assert.False(ex.IsAuthFailure);
    }
}
