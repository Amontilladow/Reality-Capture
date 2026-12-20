namespace M4OS.CadAgent.Core.Api;

// Wire models for /api/v1/cad-agent/v1 (apps/api/src/modules/cad-agents). camelCase JSON.

/// <summary>What the workstation reports. Operational facts only.</summary>
public record AgentFacts
{
    public required string Name { get; init; }
    public string? AgentVersion { get; init; }
    public string? OsVersion { get; init; }
    public string? AutocadProduct { get; init; }
    public string? AutocadVersion { get; init; }
    public string? AccoreconsolePath { get; init; }
    public bool AccoreconsoleFound { get; init; }
    public string? QcToolSha256 { get; init; }
}

public sealed record EnrollRequest : AgentFacts { public required string Code { get; init; } }

public sealed record HeartbeatRequest : AgentFacts
{
    public required string Availability { get; init; }
    public string? AvailabilityReason { get; init; }
    public int? CpuLoadPct { get; init; }
    public int? MemoryAvailableMb { get; init; }
    public Dictionary<string, object>? Health { get; init; }
}

public sealed record AgentPolicy
{
    public string WorkingHoursStart { get; init; } = "";
    public string WorkingHoursEnd { get; init; } = "";
    public int[] WorkingDays { get; init; } = Array.Empty<int>();
    public int IdleMinutes { get; init; } = 5;
    public int PreferIdleGraceSeconds { get; init; } = 120;
    public int MinFreeMemoryMb { get; init; } = 2048;
    public int MaxCpuLoadPct { get; init; } = 85;
}

public sealed record UpdateDirective(string Version, string Url, string Sha256);

public sealed record Directives
{
    public int HeartbeatSeconds { get; init; } = 30;
    public int LeaseSeconds { get; init; } = 120;
    public int LeaseRenewSeconds { get; init; } = 30;
    public AgentPolicy Policy { get; init; } = new();
    public string? ApprovedQcToolSha256 { get; init; }
    public UpdateDirective? Update { get; init; }
}

public sealed record EnrollResponse(string AgentId, string Token, Directives Directives);

public sealed record ClaimedJob
{
    public required string JobId { get; init; }
    public required string LeaseToken { get; init; }
    public int Attempt { get; init; }
    public int MaxAttempts { get; init; }
    public required string SourceFilename { get; init; }
    public string? SourceSha256 { get; init; }
    public required string InputUrl { get; init; }
    public int TimeoutSeconds { get; init; } = 1800;
    public int LeaseSeconds { get; init; } = 120;
    public int LeaseRenewSeconds { get; init; } = 30;
    public string DwgFormat { get; init; } = "AC1032";
    public string? ApprovedQcToolSha256 { get; init; }
}

public sealed record ClaimResponse(ClaimedJob? Job);
public sealed record ProgressResponse(string Status, string LeaseExpiresAt);
public sealed record UploadSlot(string Name, string StorageKey, string UploadUrl, string ContentType);
public sealed record UploadUrlsResponse(List<UploadSlot> Files);
public sealed record OutputFile(string Kind, string Name, string StorageKey, string Sha256, long SizeBytes);
public sealed record CompleteResponse(string Status, int? QcErrorCount, bool QcReportParsed);
public sealed record FailResponse(string Status, bool WillRetry);

/// <summary>Reasons the server understands (CAD_FAILURE_REASONS in the API).</summary>
public static class FailureReason
{
    public const string InputDownloadFailed = "INPUT_DOWNLOAD_FAILED";
    public const string InputHashMismatch = "INPUT_HASH_MISMATCH";
    public const string ConversionFailed = "CONVERSION_FAILED";
    public const string DwgNotCreated = "DWG_NOT_CREATED";
    public const string DwgWrongFormat = "DWG_WRONG_FORMAT";
    public const string QcFailed = "QC_FAILED";
    public const string QcReportMissing = "QC_REPORT_MISSING";
    public const string Timeout = "TIMEOUT";
    public const string AutoCadCrashed = "AUTOCAD_CRASHED";
    public const string AgentNotReady = "AGENT_NOT_READY";
    public const string AgentRestarted = "AGENT_RESTARTED";
    public const string UploadFailed = "UPLOAD_FAILED";
    public const string Other = "OTHER";
}
