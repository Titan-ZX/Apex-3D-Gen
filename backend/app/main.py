import base64
import json
import os
import re
from typing import Any, Literal, Optional
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

try:
    from google import genai
    from google.genai import types
except ImportError:
    genai = None  # type: ignore[assignment]
    types = None  # type: ignore[assignment]

app = FastAPI(title="APEX 3D Studio API", version="0.14.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv(
        "CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
    ).split(","),
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


class Part(BaseModel):
    primitive: Literal[
        "box",
        "sphere",
        "cylinder",
        "cone",
        "torus",
        "plane",
        "capsule",
        "icosphere",
        "rock",
        "pyramid",
    ]
    name: str = Field(min_length=1, max_length=48)
    position: list[float] = Field(min_length=3, max_length=3)
    scale: list[float] = Field(min_length=3, max_length=3)
    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    rotation: Optional[list[float]] = Field(default=None, min_length=3, max_length=3)
    roughness: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    metalness: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    opacity: Optional[float] = Field(default=None, ge=0.05, le=1.0)


class Scene(BaseModel):
    title: str
    description: str
    parts: list[Part] = Field(min_length=1, max_length=24)


class GenerateRequest(BaseModel):
    prompt: str = Field(min_length=3, max_length=1200)
    api_key: str = Field(min_length=10, max_length=300)


class ImageTo3DRequest(BaseModel):
    image_base64: str = Field(min_length=16, max_length=8_000_000)
    mime_type: str = Field(default="image/png", max_length=64)
    hint: str = Field(default="", max_length=500)
    api_key: str = Field(min_length=10, max_length=300)


class RefineRequest(BaseModel):
    instruction: str = Field(min_length=2, max_length=800)
    parts: list[dict[str, Any]] = Field(min_length=1, max_length=32)
    api_key: str = Field(min_length=10, max_length=300)


class ValidateSceneRequest(BaseModel):
    scene: Scene


def _validate_scene_bounds(scene: Scene) -> list[str]:
    issues: list[str] = []
    for p in scene.parts:
        if any(not (abs(v) <= 8) for v in p.position):
            issues.append(f"Part '{p.name}' has position outside [-8, 8].")
        if any(not (0.05 <= v <= 5) for v in p.scale):
            issues.append(f"Part '{p.name}' has scale outside [0.05, 5].")
    return issues


def _strip_json(raw: str) -> str:
    return re.sub(r"^```(?:json)?\s*|\s*```$", "", (raw or "").strip(), flags=re.I)


def _handle_genai_error(exc: Exception):
    msg = str(exc).lower()
    if "api key" in msg or "authentication" in msg or "permission" in msg:
        raise HTTPException(401, "Gemini rejected this API key or the key lacks access.")
    raise HTTPException(502, "Generation failed. Check API key, model access and backend configuration.")


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "APEX 3D Studio API",
        "version": "0.14.0",
        "genai_sdk_available": genai is not None,
    }


@app.get("/api/adapters")
def adapters():
    return {
        "adapters": [
            {
                "id": "apex-gemini-planner",
                "name": "APEX + Gemini Scene Planner (BYOK)",
                "kind": "scene-planner",
                "supports_text": True,
                "supports_image": True,
                "direct_mesh_reconstruction": False,
            }
        ]
    }


@app.post("/api/validate-scene")
def validate_scene(req: ValidateSceneRequest):
    issues = _validate_scene_bounds(req.scene)
    return {
        "valid": len(issues) == 0,
        "issues": issues,
        "part_count": len(req.scene.parts),
    }


@app.post("/api/generate")
def generate(req: GenerateRequest):
    # Request-scoped BYOK: key is neither persisted nor logged.
    if genai is None or types is None:
        raise HTTPException(
            503,
            "Google GenAI SDK is not installed on the backend. Install backend requirements first.",
        )
    try:
        client = genai.Client(api_key=req.api_key)
        instruction = (
            "Convert the user request into ONLY JSON with shape:\n"
            '{"title":"short title","description":"one sentence","parts":[{"primitive":"box|sphere|cylinder|cone|torus|plane|capsule|icosphere|rock|pyramid","name":"short name","position":[x,y,z],"scale":[x,y,z],"color":"#RRGGBB","metalness":0.2,"roughness":0.5}]}\n'
            "Use 1-18 parts, finite positions from -8 to 8, positive scales from 0.1 to 5. No markdown.\n"
            "User request: "
            + req.prompt
        )
        result = client.models.generate_content(
            model=os.getenv("GEMINI_MODEL", "gemini-2.5-flash"),
            contents=instruction,
            config=types.GenerateContentConfig(
                response_mime_type="application/json", temperature=0.35
            ),
        )
        scene = Scene.model_validate(json.loads(_strip_json(result.text or "")))
        issues = _validate_scene_bounds(scene)
        if issues:
            raise ValueError("; ".join(issues))
        return {
            "scene": scene.model_dump(exclude_none=True),
            "note": "Gemini planned the scene; APEX builds supported primitive meshes locally.",
        }
    except json.JSONDecodeError:
        raise HTTPException(502, "AI returned invalid scene JSON. Try a simpler prompt.")
    except ValueError as exc:
        raise HTTPException(422, f"Generated scene failed validation: {exc}")
    except Exception as exc:
        _handle_genai_error(exc)


@app.post("/api/image-to-3d")
def image_to_3d(req: ImageTo3DRequest):
    if genai is None or types is None:
        raise HTTPException(
            503,
            "Google GenAI SDK is not installed on the backend. Install backend requirements first.",
        )
    try:
        img_bytes = base64.b64decode(req.image_base64)
        client = genai.Client(api_key=req.api_key)
        prompt = (
            "Analyze this reference image and produce ONLY a JSON shape-estimated 3D blockout scene plan "
            "using 1-16 parametric primitives:\n"
            '{"title":"identified object","description":"brief shape estimate","parts":[{"primitive":"box|sphere|cylinder|cone|torus|plane|capsule|icosphere|rock|pyramid","name":"part","position":[x,y,z],"scale":[x,y,z],"color":"#RRGGBB","metalness":0.2,"roughness":0.5}]}\n'
            f"Optional user hint: {req.hint or 'none'}. No markdown."
        )
        result = client.models.generate_content(
            model=os.getenv("GEMINI_MODEL", "gemini-2.5-flash"),
            contents=[
                types.Part.from_bytes(data=img_bytes, mime_type=req.mime_type),
                prompt,
            ],
            config=types.GenerateContentConfig(
                response_mime_type="application/json", temperature=0.3
            ),
        )
        scene = Scene.model_validate(json.loads(_strip_json(result.text or "")))
        return {
            "scene": scene.model_dump(exclude_none=True),
            "direct_mesh_reconstruction": False,
            "note": "Image analyzed by Gemini for shape estimation; APEX built an editable parametric blockout (not a photogrammetric 3D scan).",
        }
    except json.JSONDecodeError:
        raise HTTPException(502, "AI returned invalid image-analysis JSON.")
    except Exception as exc:
        _handle_genai_error(exc)


@app.post("/api/refine")
def refine(req: RefineRequest):
    if genai is None or types is None:
        raise HTTPException(
            503,
            "Google GenAI SDK is not installed on the backend. Install backend requirements first.",
        )
    try:
        client = genai.Client(api_key=req.api_key)
        prompt = (
            "Given the current 3D scene parts JSON and user modification request, return ONLY JSON:\n"
            '{"instructions":[{"action":"scale|move|rotate|material|rename|add_part|remove_part","target":"part name or *","values":[x,y,z],"material":{"color":"#RRGGBB","metalness":0.5,"roughness":0.3,"emissive":"#000000","emissiveIntensity":0},"newName":"optional","part":{"name":"x","primitive":"box","position":[0,1,0],"scale":[0.5,0.5,0.5],"color":"#ffdf55"}}]}\n'
            f"Current parts: {json.dumps(req.parts)[:3500]}\n"
            f"User request: {req.instruction}\nNo markdown."
        )
        result = client.models.generate_content(
            model=os.getenv("GEMINI_MODEL", "gemini-2.5-flash"),
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json", temperature=0.25
            ),
        )
        parsed = json.loads(_strip_json(result.text or ""))
        instructions = parsed.get("instructions", [])
        if not isinstance(instructions, list):
            raise ValueError("instructions must be a list")
        return {"instructions": instructions[:12]}
    except json.JSONDecodeError:
        raise HTTPException(502, "AI returned invalid refinement JSON.")
    except Exception as exc:
        _handle_genai_error(exc)
