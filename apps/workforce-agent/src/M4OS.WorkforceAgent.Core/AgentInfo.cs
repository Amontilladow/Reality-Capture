using System.Reflection;
using System.Runtime.InteropServices;

namespace M4OS.WorkforceAgent.Core;

public static class AgentInfo
{
    public static string Version { get; } =
        typeof(AgentInfo).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion.Split('+')[0] ?? "0.0.0";

    public static string OsVersion => RuntimeInformation.OSDescription.Trim();
    public static string MachineName => Environment.MachineName;
}
