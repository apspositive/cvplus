"""Run pandoc as a subprocess for text conversions.

Pandoc reads the source from stdin and writes the converted text to stdout.
"""

from __future__ import annotations

import shutil
import subprocess
from typing import List, Optional


class PandocError(Exception):
    """Raised when pandoc is unavailable or exits non-zero."""


def run_pandoc(
    source: str,
    from_fmt: str,
    to_fmt: str,
    extra_args: Optional[List[str]] = None,
) -> str:
    """Convert `source` with pandoc; return the stdout text.

    Raises PandocError if pandoc is missing, fails to run, or exits non-zero.
    """
    path = shutil.which("pandoc")
    if not path:
        raise PandocError("pandoc is not installed")
    cmd = [path, "-f", from_fmt, "-t", to_fmt]
    if extra_args:
        cmd.extend(extra_args)
    try:
        proc = subprocess.run(
            cmd, input=source.encode("utf-8"), capture_output=True, timeout=120
        )
    except Exception as exc:
        raise PandocError("pandoc failed to run: %s" % exc)
    if proc.returncode != 0:
        stderr = proc.stderr.decode("utf-8", "replace").strip()
        raise PandocError("pandoc exited with code %d: %s" % (proc.returncode, stderr))
    return proc.stdout.decode("utf-8", "replace")
