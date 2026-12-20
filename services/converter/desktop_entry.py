"""Desktop entrypoint for the CV Plus converter (also used by PyInstaller)."""

from __future__ import annotations

import os

import uvicorn


def main() -> None:
    port = int(os.environ.get("CONVERTER_PORT") or os.environ.get("PORT") or "8000")
    uvicorn.run("app.main:app", host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main()
