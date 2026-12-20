using System.Text;
using System.Text.RegularExpressions;

namespace M4OS.CadAgent.Core.Execution;

public sealed record QcRow(int Sno, string Category, string Description, int Count, string Layer);
public sealed record QcSummary(bool Parsed, string? ToolVersion, string? DrawingName, int? TotalErrors, int RowsTotal, IReadOnlyList<QcRow> Rows, IReadOnlyList<string> Problems);

/// <summary>
/// Local reading of the official .err (same rules as the M4OS server parser, apps/api cad-qc-parser.ts), used by
/// the pilot command to compare automated and manual runs. M4OS re-parses the uploaded original on the server;
/// the agent's reading is never trusted for the result.
/// </summary>
public static class QcReportSummary
{
    private static readonly Regex Row = new(@"^\|\s*(?<sno>\d+)\s*\|\s*(?<cat>General|Logical|Attribute)\s+error:\s+(?<text>.+?)\s*\|\s*(?<count>\d+)\s*\|(?<layer>[^|]*)\|\s*$", RegexOptions.Compiled);
    private static readonly Regex Total = new(@"Total\s+Errors\s+found\s*\|\s*(\d+)", RegexOptions.Compiled | RegexOptions.IgnoreCase);
    private static readonly Regex Version = new(@"^Version:\s*(.+?)\s*$", RegexOptions.Multiline | RegexOptions.Compiled);
    private static readonly Regex Drawing = new(@"Result of the Quality Check for drawing file:\s*(.+?)\s*$", RegexOptions.Multiline | RegexOptions.Compiled);

    public static QcSummary Read(string path) => Parse(File.ReadAllBytes(path));

    public static QcSummary Parse(byte[] bytes)
    {
        var text = Encoding.Latin1.GetString(bytes);
        var rows = new List<QcRow>();
        int? total = null;
        foreach (var raw in text.Split('\n'))
        {
            var line = raw.TrimEnd('\r').Replace('\t', ' ');
            var t = Total.Match(line);
            if (t.Success) { total = int.Parse(t.Groups[1].Value); continue; }
            var m = Row.Match(line);
            if (m.Success)
                rows.Add(new QcRow(int.Parse(m.Groups["sno"].Value), m.Groups["cat"].Value, Squash(m.Groups["text"].Value),
                                   int.Parse(m.Groups["count"].Value), m.Groups["layer"].Value.Trim()));
        }
        var problems = new List<string>();
        var version = Version.Match(text) is { Success: true } v ? v.Groups[1].Value : null;
        var sum = rows.Sum(r => r.Count);
        if (version is null) problems.Add("Report header (Version) not found.");
        if (total is null) problems.Add("\"Total Errors found\" line not found.");
        if (total is not null && rows.Count > 0 && sum != total) problems.Add($"Rows add up to {sum}, report total is {total}.");
        return new QcSummary(problems.Count == 0, version, Drawing.Match(text) is { Success: true } d ? d.Groups[1].Value : null, total, sum, rows, problems);
    }

    private static string Squash(string s) => string.Join(' ', s.Split(' ', StringSplitOptions.RemoveEmptyEntries));
}
