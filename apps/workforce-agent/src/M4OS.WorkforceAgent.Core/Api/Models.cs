using System.Globalization;

namespace M4OS.WorkforceAgent.Core.Api;

// Wire models for {server}/api/v1/workforce-agent/v1 (docs/workforce-agent-api.md). camelCase JSON.

public static class ActivityTypes
{
    public const string Active = "ACTIVE";
    public const string Idle = "IDLE";
}

/// <summary>The server's capture settings ("Config" in the contract). Sent at enrollment and on every heartbeat.</summary>
public sealed record CaptureConfig
{
    public bool ScreenshotEnabled { get; init; }
    public int ScreenshotIntervalMinutes { get; init; } = 30;
    public bool WindowTitleEnabled { get; init; }
    public int SampleSeconds { get; init; } = 10;
    public int FlushSeconds { get; init; } = 60;

    /// <summary>Keeps values inside safe ranges whatever the server or a hand-edited config.json says.</summary>
    public CaptureConfig Normalized() => this with
    {
        ScreenshotIntervalMinutes = Math.Clamp(ScreenshotIntervalMinutes, 5, 240),
        SampleSeconds = SampleSeconds <= 0 ? 10 : Math.Clamp(SampleSeconds, 2, 300),
        FlushSeconds = FlushSeconds <= 0 ? 60 : Math.Clamp(FlushSeconds, 10, 3600),
    };
}

public sealed record EnrollRequest
{
    public required string Code { get; init; }
    public required string Hostname { get; init; }
    public required string AgentVersion { get; init; }
    public required string OsVersion { get; init; }
}

public sealed record EnrollResponse
{
    public string Token { get; init; } = "";
    public string DeviceId { get; init; } = "";
    public string? EmployeeName { get; init; }
    public CaptureConfig Config { get; init; } = new();
}

public sealed record HeartbeatRequest
{
    public required string AgentVersion { get; init; }
}

/// <summary>One closed segment of foreground activity. Also the line format of the local queue file.</summary>
public sealed record ActivityItem
{
    public required string ClientEventId { get; init; }
    public required string ApplicationNameRaw { get; init; }
    public required string ActivityType { get; init; }
    /// <summary>Only when the company turned window titles on; otherwise null and left out of the JSON.</summary>
    public string? WindowTitle { get; init; }
    public required string StartedAt { get; init; }
    public required string EndedAt { get; init; }
}

public sealed record ActivitiesRequest
{
    public required IReadOnlyList<ActivityItem> Activities { get; init; }
}

public sealed record ActivitiesResponse
{
    public int Inserted { get; init; }
    public int Duplicates { get; init; }
}

public sealed record UploadUrlResponse
{
    public string UploadUrl { get; init; } = "";
    public string StorageKey { get; init; } = "";
}

public sealed record ScreenshotRequest
{
    public required string StorageKey { get; init; }
    public required string CapturedAt { get; init; }
}

/// <summary>Body of POST /screenshots/upload-url: an empty JSON object.</summary>
public sealed record EmptyBody;

public static class WireTime
{
    /// <summary>ISO 8601 in UTC with a Z, e.g. 2026-12-21T06:00:10.000Z.</summary>
    public static string Format(DateTimeOffset value) =>
        value.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
}

public static class ErrorCodes
{
    public const string TokenMissing = "WORKFORCE_AGENT_TOKEN_MISSING";
    public const string TokenInvalid = "WORKFORCE_AGENT_TOKEN_INVALID";
    public const string Revoked = "WORKFORCE_AGENT_REVOKED";
    public const string ScreenshotsDisabled = "SCREENSHOTS_DISABLED";
    public const string EnrollmentCodeInvalid = "ENROLLMENT_CODE_INVALID";
}
