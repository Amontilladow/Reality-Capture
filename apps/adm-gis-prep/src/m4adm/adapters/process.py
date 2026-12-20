"""Running an external converter under a memory and time ceiling, and explaining how it exited."""
from __future__ import annotations

import subprocess
import sys


def _rss_mb(pid: int) -> float:
    """Resident memory of a process in MB (Linux /proc); 0.0 where it cannot be read."""
    try:
        with open(f"/proc/{pid}/status", encoding="ascii") as fh:
            for line in fh:
                if line.startswith("VmRSS:"):
                    return int(line.split()[1]) / 1024
    except (OSError, ValueError):
        pass
    return 0.0


def exit_hint(returncode: int) -> str:
    """Plain words for converter exit codes that mean something specific."""
    if returncode in (0xC0000135, -1073741515):       # STATUS_DLL_NOT_FOUND
        return (" The converter could not start because a library file it needs (a .dll) is missing. Keep every file "
                "that came in the zip together in one folder, next to m4adm.exe.")
    if returncode in (0xC0000005, -1073741819):       # access violation
        return " The converter crashed while reading this drawing."
    return ""


class ConverterLimitExceeded(RuntimeError):
    """The DWG converter was stopped for using too much memory or time."""


def run_limited(cmd: list[str], *, rss_limit_mb: float | None, timeout_s: float, poll_s: float = 0.1,
                address_space_mb: float | None = None) -> subprocess.CompletedProcess:
    """Run `cmd`, killing it when its resident memory passes `rss_limit_mb` or it runs past `timeout_s`.
    The service that hosts the engine shares its memory with other work, so a converter must never be left to
    grow until the whole container is killed."""
    import time

    if sys.platform == "win32":
        import ctypes

        # SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX, inherited by the converter: a missing library or a crash then
        # makes it exit with an error code instead of opening a modal "System Error" box that waits for a click.
        ctypes.windll.kernel32.SetErrorMode(0x0001 | 0x0002)

    limit = int(address_space_mb * 1024 * 1024) if address_space_mb else 0

    def _ceiling() -> None:     # runs in the child before exec: from here malloc beyond the ceiling just fails
        import resource
        resource.setrlimit(resource.RLIMIT_AS, (limit, limit))

    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                            preexec_fn=_ceiling if address_space_mb else None)
    start, peak, reason = time.monotonic(), 0.0, None
    while proc.poll() is None:
        rss = _rss_mb(proc.pid)
        peak = max(peak, rss)
        if rss_limit_mb and rss > rss_limit_mb:
            reason = f"used more than {rss_limit_mb:.0f} MB of memory"
        elif time.monotonic() - start > timeout_s:
            reason = f"ran longer than {timeout_s:.0f} s"
        if reason:
            proc.kill()
            break
        time.sleep(poll_s)
    out, err = proc.communicate()
    if reason:
        raise ConverterLimitExceeded(f"stopped: it {reason} (peak {peak:.0f} MB)")
    return subprocess.CompletedProcess(cmd, proc.returncode, out, err)
