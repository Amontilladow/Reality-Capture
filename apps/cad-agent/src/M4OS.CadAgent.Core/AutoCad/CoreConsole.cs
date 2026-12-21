namespace M4OS.CadAgent.Core.AutoCad;

/// <summary>Builds the accoreconsole.exe command line.</summary>
public static class CoreConsole
{
    /// <param name="drawing">Drawing to open (/i). Null starts with an empty drawing.</param>
    /// <param name="isolateDir">With /isolate, Core Console keeps its profile changes (TRUSTEDPATHS, etc.) in this folder
    /// instead of the employee's AutoCAD profile.</param>
    public static IReadOnlyList<string> Arguments(string? drawing, string script, string language, string? isolateDir)
    {
        var args = new List<string>();
        if (drawing is not null) { args.Add("/i"); args.Add(drawing); }
        args.Add("/s"); args.Add(script);
        if (!string.IsNullOrWhiteSpace(language)) { args.Add("/l"); args.Add(language); }
        if (isolateDir is not null) { args.Add("/isolate"); args.Add("M4OSCadAgent"); args.Add(isolateDir); }
        return args;
    }

    /// <summary>Lines in Core Console output that mean a command did not do what the script asked.</summary>
    public static IReadOnlyList<string> ProblemLines(string output) =>
        output.Split('\n').Select(l => l.Trim())
            .Where(l => l.Contains("Unknown command", StringComparison.OrdinalIgnoreCase)
                     || l.Contains("error:", StringComparison.OrdinalIgnoreCase)
                     || l.Contains("Invalid", StringComparison.OrdinalIgnoreCase)
                     || l.Contains("not found", StringComparison.OrdinalIgnoreCase)
                     || l.Contains("cannot", StringComparison.OrdinalIgnoreCase)
                     || l.Contains("dialog", StringComparison.OrdinalIgnoreCase))
            .Distinct().Take(20).ToList();
}
