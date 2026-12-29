# APEX 3D Studio — Starter
A self-hosted AI-assisted 3D creation platform starter.

## Run
Backend: `cd backend && python -m venv .venv`, activate it, then `pip install -r requirements.txt` and `uvicorn app.main:app --reload`.
Frontend: `cd frontend && npm install && npm run dev`.

Set `VITE_API_BASE=http://127.0.0.1:8000` in `frontend/.env` if needed.

## Phase 1 + Phase 2 scope
- React/TypeScript studio UI and Three.js viewport
- Gemini BYOK request flow (key kept in page memory and sent per request)
- Gemini structured scene planning
- APEX Geometry Core module for deterministic parametric mesh construction
- Eight mesh types: box, sphere, cylinder, cone, torus, plane, capsule and icosphere
- Viewport and hierarchy selection
- Object inspector: rename, position, scale and base color
- Add, duplicate and delete objects
- GLB export of the editable scene

Gemini does not directly output a finished production 3D mesh. The current AI pipeline produces a structured scene plan which APEX converts into editable parametric meshes. Detailed image-to-3D reconstruction, arbitrary topology synthesis, sculpting, retopology, UV editing, rigging, texture baking, accounts, cloud projects and advanced exporters are not implemented yet. Do not market this starter as a complete Meshy/Tripo replacement.

Never deploy without HTTPS, authentication/rate limits, secret redaction and a security review. The API key is not stored by this starter.


## Phase 3 — Procedural Geometry & Materials

Phase 3 adds two local geometry types (`rock` and `pyramid`), including a deterministic irregular procedural rock mesh built from a subdivided dodecahedron. The object inspector now exposes PBR-style material controls for roughness, metalness, opacity and wireframe display. These material properties are retained in the scene state and included when exporting GLB. Gemini scene planning accepts the two additional primitive types.

This is still a procedural/blockout modelling workflow: it is not a sculpting suite, photogrammetry system, or general-purpose AI mesh reconstruction pipeline.

## Phase 4 — Advanced Mesh Modelling

Phase 4 adds an initial topology-editing workflow to the browser studio:

- Object, Vertex and Face interaction modes in the viewport.
- Vertex selection (nearest vertex on the clicked triangle) and numeric XYZ vertex movement.
- Triangle-face extrusion and inset operations that create editable custom geometry.
- Four-way triangle subdivision across the selected mesh.
- Bevel operation using a rounded-box replacement based on the selected object's dimensions.
- Smooth vertex-normal recalculation.
- Undo/redo history for topology operations and vertex movement.
- Custom geometry data is retained in the scene model and included in GLB export.

Limitations: face selection currently targets individual triangles, not polygon/ngon regions. Bevel currently rebuilds the selected object as a rounded box, so it is intended for blockout/box-like meshes rather than arbitrary edge-loop beveling. This is an early modelling toolset, not yet a full Blender-class topology system.


## Phase 5 — Sculpting & Mesh Utilities

Phase 5 extends the Phase 4 editor with:
- Edge interaction mode: click a triangle and select the nearest of its three edges.
- Vertex sculpt brushes: local radial Inflate and Smooth operations with adjustable radius and strength.
- Mirror X: duplicates custom mesh geometry across the local X axis with reversed winding on the mirrored copy.
- Merge Vertices: welds coincident/near-coincident vertices using a small positional tolerance and removes degenerate triangles.
- Flip Normals: reverses triangle winding for the selected custom mesh.
- Existing undo/redo and GLB export continue to operate on these custom geometry edits.

Limitations: edge mode currently provides edge selection, not full edge-loop/edge-ring editing. Sculpting is a selected-vertex radial brush workflow rather than continuous mouse-drag sculpting. Boolean operations, voxel remeshing, retopology and UV tools remain future work.


## Phase 6 — Boolean CSG, UV System & Edge Topology

Phase 6 completes the geometry editing foundation and fixes key issues found in the Phase 5 audit:

### Audit Fixes
- Fixed `backend/requirements.txt` (previously contained literal `\n` escapes on one line).
- Fixed `Viewport` WebGL context recreation bug in `App.tsx` (switching between Object/Vertex/Face/Edge modes no longer destroys the renderer or resets camera position).
- Fixed `extrudeTriangle` leaving the original base triangle inside the mesh (non-manifold face).
- Fixed `mirrorMeshX` flipping the original mesh half across X.
- Extended `MeshPart` and `GeometryData` with optional `uvs`, `normals`, `materialGroups`, `rotation`, and `visible` fields while remaining backward compatible with Phase 1–5 scenes.

### A. Boolean Modelling (`frontend/src/engine/boolean.ts`)
- Native BSP-tree CSG engine implementing **Union**, **Difference**, and **Intersection** with zero external CSG dependency.
- Supports transformed objects (`position`, `rotation`, `scale`) by transforming the secondary mesh into the primary object's local coordinate space.
- Validates primary, secondary, and result meshes (empty geometry, NaN/Infinity, zero-area degenerate triangles, open boundaries, non-manifold edges).
- Preserves material metadata (`materialGroups`) and UVs where possible.
- Supports non-destructive mode (keep secondary object) and full Undo/Redo history.

### B. UV System (`frontend/src/engine/uv.ts` & `frontend/src/components/UVEditor.tsx`)
- Projections: Planar (XY/XZ/YZ), Box (tri-planar), Cylindrical, and Spherical.
- UV coordinate editing (direct numeric input and drag-to-edit inside the interactive HTML5 Canvas UV Editor).
- UV island detection, island separation, scaling/rotation, and shelf packing into `[0, 1]²` with configurable padding.
- UV overlap detection highlighting overlapping triangles in red inside the UV Editor.

### C. Edge System (`frontend/src/engine/edges.ts`)
- Welded edge-topology graph (correctly handles split-normal primitives like `BoxGeometry`).
- Edge loop detection & selection and edge ring detection & selection with electric-yellow viewport highlighting.
- **Real Loop Cut**: splits crossed edges along the detected edge ring (1–5 cuts with slide position control), interpolates UVs, and retriangulates incident faces.
- **Edge Sliding**: slides selected edges/loops along non-loop adjacent edges with clamped factor (`-0.85..0.85`).
- **Edge Subdivision**: splits selected edges/loops by inserting midpoint vertices and subdividing incident triangles.

### Backend (`backend/app/main.py` v0.6.0)
- Added `POST /api/validate-scene` endpoint.
- Added graceful `503` response when `google-genai` SDK is not installed.
- Preserved request-scoped BYOK handling with no API key persistence or logging.

### Known Limitations
- Boolean CSG uses an in-house BSP-tree solver capped at 6,000 triangles per input mesh for interactive responsiveness; dense or heavily self-intersecting meshes may produce warnings.
- Edge bevel is still the Phase 5 rounded-box fallback; true geometry-based vertex/edge bevel is scheduled for Phase 7.
- Sculpting remains vertex-click based (Phase 8 upgrades to continuous brush-based sculpting with spatial acceleration).
- Image-to-3D is scheduled for Phase 11.


## Phase 7 — Advanced Mesh Modelling

Phase 7 introduces a dedicated, modular **Advanced Mesh Modelling** suite (`Phase7Panel.tsx`) backed by four new pure APEX Geometry Core modules:

### B. Geometry-Based Bevel System (`frontend/src/engine/bevel.ts`)
- True **Vertex Bevel** and **Edge Bevel** modifying actual vertices and triangle topology (no bounding-box rounded-cube replacement).
- Supports **width**, **segments** (1–6 in UI, up to 8 in core), **profile curve** (concave ↔ linear chamfer ↔ convex), and **clamp overlap**.
- Live **Bevel Preview** renders an electric-yellow wireframe overlay in the 3D viewport before committing to Undo/Redo history.

### A & C. Advanced Topology & Extrusion (`frontend/src/engine/meshOps.ts`)
- **Multi-selection** via `Shift+Click` for faces and vertices.
- **Knife Cut**: splits the selected face and adjacent edge-sharing triangles at configurable cut fraction `t`.
- **Merge / Weld Vertices**: welds selected vertices to centroid or first vertex.
- **Dissolve**: dissolve vertices (with hole fill), dissolve edges (midpoint collapse), and dissolve faces (with unused vertex cleanup).
- **Fill Holes**: extracts open boundary loops and caps each hole cleanly.
- **Bridge Edge Loops**: stores Loop A and bridges it to selected Loop B with a triangulated quad strip.
- **Connect Vertices**: connects two selected vertices across the mesh surface.
- **Separate Mesh** & **Join Meshes**: splits selected faces into a new independent object or merges primary + secondary geometries.
- **Extrusion System**: **Region Extrude** (removes internal shared faces, walls only outer boundary), **Individual Face Extrude**, **Edge Extrude**, **Inset**, and **Outset**.

### D. Normals & Shading (`frontend/src/engine/normals.ts`)
- **Recalculate Normals** (with signed-volume outward winding check), **Flip Normals**, **Smooth Shading**, **Flat Shading** (per-triangle unshared vertices), and **Area + Angle Weighted Normals**.
- **Normal Visualization** toggle renders cyan normal vectors directly in the viewport.

### E. Mesh Validation & Safe Repair (`frontend/src/engine/validation.ts`)
- Detects non-manifold edges, duplicate vertices, degenerate faces, zero-area triangles, open boundaries (with loop count), practical self-intersections, and invalid normals.
- Provides actionable repair suggestions plus **Remove Degenerates**, **Weld Duplicates**, **Fill Holes**, and **Auto-Repair**.

### Known Limitations
- Practical self-intersection check uses AABB centroid containment capped at 300 triangles for interactive performance.
- Sculpting remains vertex-click based until Phase 8 (continuous brush-based sculpting with spatial acceleration).
- Voxel remeshing, retopology, decimation, and Catmull-Clark subdivision arrive in Phase 9.


## Phase 8 — Sculpting System

Phase 8 upgrades vertex-selection sculpting to a **continuous brush-based sculpting studio** (`SculptPanel.tsx`) powered by spatial hashing:

### Spatial Acceleration (`frontend/src/engine/spatialHash.ts`)
- Implemented `SpatialHash3D` with O(1) cell insertion, incremental re-hashing of moved vertices during drags, and fast local radius queries.

### Sculpt Engine (`frontend/src/engine/sculpt.ts`)
- **9 brushes**: Draw, Inflate, Smooth, Grab, Flatten, Pinch, Crease, Clay, and Scrape.
- **Controls**: Radius, Strength, Falloff (`smooth`, `sharp`, `linear`, `constant`), Invert Brush (flips cursor ring to red `#ff4d6d`), Stylus Pressure support (`PointerEvent.pressure`).
- **Symmetry**: Independent X, Y, and Z axis mirroring (up to 8-way mirrored stamps).
- **Dynamic 3D Brush Cursor**: Surface-normal-oriented ring in the viewport scaling live with brush radius.
- **Sculpt Undo/Redo**: One continuous drag stroke commits as a single history step.
- **Mesh Density Info**: Live readout of vertices, triangles, surface area, average edge length, and triangles/m².

### Viewport Interaction
- Select **Sculpt** mode in the toolbar.
- Hovering over a mesh previews the 3D brush ring; dragging on the mesh sculpts continuously while dragging empty background continues to orbit.


## Phase 9 — Remeshing and Retopology

Phase 9 adds a dedicated **Remeshing & Retopology** panel (`Phase9Panel.tsx`) powered by two pure APEX Geometry Core modules:

### Remeshing, Decimation & Subdivision (`frontend/src/engine/remesh.ts`)
- **Voxel Remeshing**: Sparse 3D voxel occupancy grid sampling with exposed boundary face extraction, light Laplacian silhouette smoothing, live wireframe preview, and weighted normal recalculation (max grid span safely clamped to 36 cells across largest axis for responsive browser execution).
- **Decimation**: Adaptive vertex-clustering simplification supporting both percentage keep ratio (`10–95%`) and target triangle count via binary search on cell size.
- **Catmull-Clark Subdivision**: Face points, edge points, and smoothed vertex positions (`(F + 2R + (n-3)P)/n`), live wireframe preview, and level control (`1–3`) with a 4,000-triangle interactive cap.

### Retopology (`frontend/src/engine/retopology.ts`)
- Interactive `RetopoMesh` workspace supporting **vertex placement**, **edge creation**, **face creation**, closest-triangle **surface snapping** against the selected reference mesh, **X-axis symmetry**, and one-click conversion into a standard editable scene mesh.


## Phase 10 — Advanced Material & Texture System

Phase 10 upgrades rendering and shading to `MeshPhysicalMaterial` with a full **Material & Texture Studio** (`MaterialPanel.tsx` & `TexturePaintModal.tsx`):

### PBR Materials (`frontend/src/engine/materials.ts`)
- Base Color, Metallic, Roughness, Opacity, Emissive + Intensity, Normal Scale, Ambient Occlusion Intensity, Alpha Test, Transmission, and Wireframe.

### Texture System
- Load, preview, replace, and remove textures across 7 PBR slots (`map`, `normalMap`, `roughnessMap`, `metalnessMap`, `aoMap`, `emissiveMap`, `alphaMap`).
- Per-texture **scale (repeat X/Y)**, **offset X/Y**, **rotation**, and **filtering** (`linear` / `nearest`).

### Texture Painting Workspace (`TexturePaintModal.tsx`)
- 512×512 multi-layer HTML5 Canvas painter with **Paint Brush**, **Eraser**, **Brush Size**, **Brush Strength**, **Color Picker**, **Layers** (add/delete/visibility/opacity), **Undo/Redo**, and one-click assignment to the object's Base Color map.

### Material Library
- Built-in presets plus create, rename, duplicate, delete, save (`localStorage`), and apply to selected objects.


## Phase 11 — AI 3D Generation Upgrade

Phase 11 keeps geometry processing owned by **APEX Geometry Core** while using Gemini for prompt understanding, multimodal image analysis, and structured scene refinement:

- **Extensible Mesh Adapter Interface (`frontend/src/engine/meshAdapters.ts`)**: Register future direct mesh-generation providers via `registerMeshAdapter()` without modifying the studio UI.
- **Structured Scene & Refinement Engine (`frontend/src/engine/aiScene.ts`)**: Supports both `parts[]` and `scene.objects[]` schemas, plus local validation and execution of `scale`, `move`, `rotate`, `material`, `rename`, `add_part`, and `remove_part` instructions.
- **Backend Endpoints (`backend/app/main.py` v0.11.0)**: Added `POST /api/image-to-3d`, `POST /api/refine`, and `GET /api/adapters` (strict BYOK, no key persistence or logging).
- **UI (`frontend/src/components/Phase11AIPanel.tsx`)**: Image-to-3D reference upload & shape-estimated blockout (explicitly labeled as not photogrammetric/neural 3D reconstruction), AI Model Refinement with quick preset chips, and Mesh Adapters view.


## Phase 12 — Advanced Scene Editor

Phase 12 adds `SceneEditorPanel.tsx` and `frontend/src/engine/sceneConfig.ts`:

- **Viewport Presets**: Perspective, Orthographic, Front, Back, Left, Right, Top, Bottom, and Camera views.
- **Transform Tools**: Move, Rotate, Scale with Global/Local space toggle and numeric XYZ editors.
- **Cameras**: Multiple camera creation, positioning, synced **FOV ↔ Focal Length (mm)** conversion (35mm sensor), and active camera selection.
- **Lighting Rig**: Directional, Point, Spot, Ambient, and Environment lights with color, intensity, and enable/disable toggles.
- **Collections & Hierarchy**: Collections with visibility toggles, parent-child linking, object locking, visibility, renaming, and duplication.

## Phase 13 (`0.13.0`) — Animation System
- **Animation Engine (`frontend/src/engine/animation.ts`)**:
  - Keyframe tracks for `position`, `rotation`, `scale`, and `visibility` (stepped boolean).
  - Interpolation modes: `linear`, `easeIn` (cubic), `easeOut` (cubic), and `easeInOut` (cubic).
  - `evaluateClipAtFrame()` applies animated transforms and visibility cleanly without mutating original keyframe definitions.
  - `buildThreeAnimationClip()` converts APEX clips into sampled `THREE.AnimationClip` objects (`VectorKeyframeTrack`, `QuaternionKeyframeTrack`, `BooleanKeyframeTrack`) for embedded GLB export.
  - `exportAnimationJSON()` exports clip definitions as formatted JSON (`apex-animation-clip` v0.13.0).
- **Animation Workspace UI (`frontend/src/components/AnimationPanel.tsx`)**:
  - Clip name, frame rate (`12`/`24`/`30`/`60` fps), duration (`10`–`600` frames), and loop controls.
  - Playback controls (Play/Pause, Stop/Rewind, Previous/Next frame) driven by `requestAnimationFrame`.
  - Timeline scrubber with clickable diamond keyframe markers.
  - Per-property keyframing (`Set Key`, `Key All`, `Clear Object`), keyframe list with jump-to-frame and delete, plus `Export Anim JSON` and `Export Animated GLB`.
  - Note: GLB visibility track playback depends on the target glTF viewer.

## Phase 14 (`0.14.0`) — Import & Export
- **Asset I/O Engine (`frontend/src/engine/io.ts`)**:
  - **Import**: `.glb` and `.gltf` (`GLTFLoader`), `.obj` (`OBJLoader`), `.stl` (`STLLoader`), and best-effort `.fbx` (`FBXLoader`), converting imported meshes into `MeshPart` entries with normals computed when missing and basic PBR color/metalness/roughness preserved where available.
  - **Export**: `.glb` (binary glTF), `.gltf` (JSON), `.obj` (Wavefront), and `.stl` (binary mesh) with `onlyVisible`, `selectedOnly`, and optional embedded animation clip export for GLB/glTF.
- **Asset I/O Panel (`frontend/src/components/ImportExportPanel.tsx`)**:
  - File picker for importing `.glb`, `.gltf`, `.obj`, `.stl`, and `.fbx` with status and warning summary.
  - Export format selector, filename input, visibility/selection/animation toggles, and honest disclosure regarding best-effort FBX support.

## Deploy on Vercel (Full Stack)
This repository includes `vercel.json`, `api/index.py`, and root `requirements.txt` to deploy both the React/Vite frontend and FastAPI backend in a single Vercel project:
1. Push the `APEX_3D_Studio` folder to GitHub.
2. Import the repository on [Vercel](https://vercel.com) with **Root Directory** left as `.` (repo root).
3. Add Environment Variable `VITE_API_BASE` set to your Vercel deployment URL (e.g. `https://apex-3d-studio.vercel.app`, no trailing slash). Do **not** add `GEMINI_API_KEY` (BYOK — users enter their own key in Settings).
4. Click **Deploy**. FastAPI routes are served under `/api/*` and `/health`.
