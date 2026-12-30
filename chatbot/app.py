"""Compatibility entrypoint forwarding to the unified root CarePulse Flask app."""

import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app import app, create_app  # noqa: E402,F401

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=3100, debug=False)
