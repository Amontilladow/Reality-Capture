"""Starts one drawing-page read in its own process and keeps it inside the memory left.

Why a separate process: see drawing_page_extraction.py. This module adds the guard rail
that keeps a heavy drawing from taking the whole service down with it.

The 512 MB limit is the container's, shared by this web service (about 100 MB idle,
more once the search model is loaded), any GIS preparation or converter job, and the
reader. So the reader's allowance is worked out while it runs: the container limit,
less a safety margin, less what everything else is using at that moment. Its whole
process tree is measured (the reader and the Tesseract processes it starts), as
proportional set size (PSS) so libraries shared with this service are not counted twice.
If it goes over, its process group is stopped and the request fails with a clear
reason, instead of the kernel killing the web service.
"""
from __future__ import annotations

import asyncio
import logging
import os
import signal
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from app.config import settings

logger = logging.getLogger(__name__)

WORKER_MODULE = "app.services.drawing_extraction_worker"
# The directory that holds the `app` package, so `python -m app.services...` resolves.
APP_ROOT = Path(__file__).resolve().parents[2]

EXIT_REJECTED = 2  # mirrors drawing_extraction_worker.EXIT_REJECTED (not imported: it is the child's module)
EXIT_TOO_BIG = 3

POLL_S = 0.05
_CGROUP_LIMIT_FILES = ("/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes")


@dataclass
class WorkerResult:
    outcome: str  # 'ok' | 'rejected' | 'too_big' | 'busy' | 'timeout' | 'failed'
    result: dict[str, Any] | None = None
    message: str = ""
    peak_mb: float = 0.0
    seconds: float = 0.0


@dataclass
class _Watch:
    peak_mb: float = 0.0
    stopped_at_mb: float | None = None
    allowance_mb: float = 0.0
    other_jobs_mb: float = 0.0
    samples: list[float] = field(default_factory=list)


def container_memory_limit_mb() -> float:
    """The container's memory limit from its cgroup; the configured size when unreadable or unlimited."""
    for path in _CGROUP_LIMIT_FILES:
        try:
            raw = Path(path).read_text().strip()
        except OSError:
            continue
        if raw.isdigit():
            limit = int(raw) / (1024 * 1024)
            if limit < 1024 * 1024:  # cgroup v1 reports "unlimited" as a huge number
                return limit
    return float(settings.drawing_extraction_container_memory_mb)


def memory_mb(pid: int) -> float:
    """A process's PSS in MB (its share of shared pages), or its RSS where PSS is unavailable; 0 if gone."""
    try:
        with open(f"/proc/{pid}/smaps_rollup", encoding="ascii") as fh:
            for line in fh:
                if line.startswith("Pss:"):
                    return int(line.split()[1]) / 1024
    except (OSError, ValueError):
        pass
    try:
        with open(f"/proc/{pid}/status", encoding="ascii") as fh:
            for line in fh:
                if line.startswith("VmRSS:"):
                    return int(line.split()[1]) / 1024
    except (OSError, ValueError):
        pass
    return 0.0


def _children_by_parent() -> dict[int, list[int]]:
    children: dict[int, list[int]] = {}
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        try:
            with open(f"/proc/{entry}/stat", encoding="ascii", errors="replace") as fh:
                stat = fh.read()
        except OSError:
            continue
        # "pid (comm) state ppid ...": comm may itself contain spaces or parentheses.
        fields_after_comm = stat.rsplit(")", 1)[-1].split()
        if len(fields_after_comm) >= 2 and fields_after_comm[1].isdigit():
            children.setdefault(int(fields_after_comm[1]), []).append(int(entry))
    return children


def process_tree(root: int, children: dict[int, list[int]]) -> list[int]:
    """`root` and every process below it."""
    tree, stack = [], [root]
    while stack:
        pid = stack.pop()
        tree.append(pid)
        stack.extend(children.get(pid, []))
    return tree


def _kill_group(proc: asyncio.subprocess.Process) -> None:
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        try:
            proc.kill()
        except ProcessLookupError:
            pass


async def _watch(proc: asyncio.subprocess.Process, watch: _Watch) -> None:
    limit_mb = container_memory_limit_mb()
    margin_mb = settings.drawing_extraction_memory_margin_mb
    me = os.getpid()
    while proc.returncode is None:
        children = _children_by_parent()
        reader = set(process_tree(proc.pid, children))
        reader_mb = sum(memory_mb(pid) for pid in reader)
        other_jobs = [pid for pid in process_tree(me, children) if pid != me and pid not in reader]
        other_jobs_mb = sum(memory_mb(pid) for pid in other_jobs)
        allowance_mb = limit_mb - margin_mb - memory_mb(me) - other_jobs_mb
        watch.peak_mb = max(watch.peak_mb, reader_mb)
        if reader_mb > allowance_mb:
            watch.stopped_at_mb, watch.allowance_mb, watch.other_jobs_mb = reader_mb, allowance_mb, other_jobs_mb
            _kill_group(proc)
            return
        await asyncio.sleep(POLL_S)


def _too_big_or_busy(watch: _Watch) -> str:
    # Another job (GIS preparation, the converter) holding real memory means the drawing
    # may well fit later: 'busy' is answered 503, which apps/api retries with backoff.
    return 'busy' if watch.other_jobs_mb >= settings.drawing_extraction_busy_threshold_mb else 'too_big'


async def run_worker(pdf_path: Path, page: int, deep_ocr: bool, workdir: Path, timeout_s: float,
                     module: str = WORKER_MODULE, args: list[str] | None = None) -> WorkerResult:
    """Reads one page in a fresh process and returns what happened; never raises for the reader's own failure."""
    import json

    started = time.monotonic()
    env = dict(os.environ, TMPDIR=str(workdir), PYTHONDONTWRITEBYTECODE="1")
    proc = await asyncio.create_subprocess_exec(
        sys.executable, "-m", module, str(pdf_path.resolve()),
        *(args if args is not None else [str(page), "1" if deep_ocr else "0"]),
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        cwd=str(APP_ROOT), env=env, start_new_session=True,
    )
    watch = _Watch()
    watcher = asyncio.create_task(_watch(proc, watch))
    timed_out = False
    try:
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=timeout_s)
    except asyncio.TimeoutError:
        timed_out = True
        _kill_group(proc)
        stdout, stderr = await proc.communicate()
    finally:
        watcher.cancel()
        # The reader's Tesseract children share its process group; none may outlive it.
        _kill_group(proc)

    seconds = time.monotonic() - started
    message = stderr.decode("utf-8", "replace").strip()[-1000:]

    def done(outcome: str, result: dict[str, Any] | None = None, message: str = "") -> WorkerResult:
        return WorkerResult(outcome, result=result, message=message, peak_mb=watch.peak_mb, seconds=seconds)

    if watch.stopped_at_mb is not None:
        logger.warning(
            "drawing-extraction: reader stopped at %.0f MB (allowance %.0f MB, other jobs %.0f MB) after %.1fs",
            watch.stopped_at_mb, watch.allowance_mb, watch.other_jobs_mb, seconds,
        )
        return done(_too_big_or_busy(watch))
    if timed_out:
        return done('timeout')
    if proc.returncode == 0:
        try:
            return done('ok', result=json.loads(stdout))
        except ValueError:
            return done('failed', message="the reader returned an unreadable result")
    if proc.returncode == EXIT_REJECTED:
        return done('rejected', message=message)
    if proc.returncode == EXIT_TOO_BIG or proc.returncode == -signal.SIGKILL:
        # SIGKILL not sent by the watcher: the kernel's out-of-memory killer chose the reader.
        return done(_too_big_or_busy(watch))
    return done('failed', message=message or f"exit code {proc.returncode}")
