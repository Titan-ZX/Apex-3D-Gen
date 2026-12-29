import sys
from pathlib import Path

# Add backend/ to sys.path so FastAPI app.main resolves cleanly on Vercel.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
from app.main import app  # noqa: E402,F401
