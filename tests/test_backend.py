"""Backend syntax, schema, and endpoint verification tests for APEX 3D Studio v0.6.0."""
import ast
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

# 1. Syntax check via AST
main_py = ROOT / "backend" / "app" / "main.py"
source = main_py.read_text(encoding="utf-8")
ast.parse(source, filename=str(main_py))
print("[PASS] backend/app/main.py AST valid")

# 2. Check requirements.txt has real newlines (not literal \\n)
req_txt = (ROOT / "backend" / "requirements.txt").read_text(encoding="utf-8")
assert "\\n" not in req_txt, "requirements.txt contains literal backslash-n"
assert len(req_txt.strip().splitlines()) >= 4, "requirements.txt should have >= 4 lines"
print("[PASS] backend/requirements.txt formatting valid")

# 3. FastAPI TestClient / direct route tests
from app.main import app, health, validate_scene, ValidateSceneRequest, generate, GenerateRequest
from fastapi import HTTPException

h = health()
assert h["status"] == "ok"
assert h["version"] == "0.14.0"
print("[PASS] GET /health:", h)

valid_req = ValidateSceneRequest(
    scene={
        "title": "Test Tower",
        "description": "Unit test scene.",
        "parts": [
            {
                "primitive": "box",
                "name": "Base",
                "position": [0, 0, 0],
                "scale": [2, 1, 2],
                "color": "#7550bd",
            }
        ],
    }
)
v1 = validate_scene(valid_req)
assert v1["valid"] is True and v1["part_count"] == 1
print("[PASS] POST /api/validate-scene (valid)")

oob_req = ValidateSceneRequest(
    scene={
        "title": "Out Of Bounds",
        "description": "Invalid position and scale.",
        "parts": [
            {
                "primitive": "sphere",
                "name": "Huge Far Sphere",
                "position": [20, 0, 0],
                "scale": [10, 1, 1],
                "color": "#ff4d6d",
            }
        ],
    }
)
v2 = validate_scene(oob_req)
assert v2["valid"] is False and len(v2["issues"]) == 2
print("[PASS] POST /api/validate-scene (bounds caught):", v2["issues"])

# 4. Test /api/generate graceful handling (no SDK in sandbox) and no key leakage
secret_key = "TEST_SECRET_KEY_SHOULD_NOT_LEAK_12345"
try:
    generate(GenerateRequest(prompt="A simple cube", api_key=secret_key))
    raise AssertionError("Expected HTTPException when SDK is missing")
except HTTPException as exc:
    assert exc.status_code == 503
    assert secret_key not in str(exc.detail)
    print(f"[PASS] POST /api/generate graceful {exc.status_code} (API key not leaked)")

print("ALL BACKEND TESTS PASSED")
