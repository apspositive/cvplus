"""Tool detection: which conversion engines are available on this machine."""

from __future__ import annotations

import functools
import importlib.util
import shutil
import subprocess

from .. import schemas

_lru_cache = functools.lru_cache(maxsize=1)


def _pandoc_version():
    """Return pandoc's version banner (e.g. 'pandoc 3.1.8') or None."""
    path = shutil.which("pandoc")
    if not path:
        return None
    try:
        proc = subprocess.run(
            [path, "--version"], capture_output=True, timeout=15
        )
        if proc.returncode == 0:
            lines = proc.stdout.decode("utf-8", "replace").splitlines()
            if lines:
                return lines[0].strip()
    except Exception:
        pass
    return None


def _which(name):
    return shutil.which(name) or None


def tools() -> schemas.ToolsInfo:
    """Detect all engines and return a ToolsInfo (mirrors the shared type).

    Cached: engine detection spawns subprocesses (pandoc --version), so it is
    run at most once per process.
    """
    return _detect()


@_lru_cache
def _detect() -> schemas.ToolsInfo:
    return schemas.ToolsInfo(
        pandoc=_pandoc_version(),
        pdflatex=_which("pdflatex"),
        xelatex=_which("xelatex"),
        weasyprint=importlib.util.find_spec("weasyprint") is not None,
        reportlab=importlib.util.find_spec("reportlab") is not None,
        pypdf=importlib.util.find_spec("pypdf") is not None,
        pdfminer=importlib.util.find_spec("pdfminer") is not None,
    )
