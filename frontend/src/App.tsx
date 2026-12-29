import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import {
  Sparkles,
  Settings2,
  Download,
  Layers3,
  FolderOpen,
  Box,
  Grid2X2,
  Plus,
  ImagePlus,
  LockKeyhole,
  X,
  Menu,
  WandSparkles,
  Copy,
  Trash2,
  MousePointer2,
  Combine,
  Scissors,
  Grid3X3,
  Eye,
  EyeOff,
} from 'lucide-react';
import {
  createMesh,
  createGeometry,
  disposeObject,
  extractGeometryData,
  getMeshStats,
  newPart,
  type MeshPart,
  type Primitive,
} from './engine/geometry';
import {
  bevelMesh,
  extrudeTriangle,
  geometryToData,
  insetTriangle,
  moveVertex,
  smoothMesh,
  subdivideMesh,
  sculptVertex,
  mirrorMeshX,
  mergeVertices,
  flipNormals,
} from './engine/topology';
import {
  runBooleanCSG,
  validateMeshForBoolean,
  type BooleanOperation,
} from './engine/boolean';
import {
  applyLoopCut,
  detectEdgeLoop,
  detectEdgeRing,
  slideEdgeLoop,
  subdivideEdges,
  type EdgePair,
} from './engine/edges';
import { UVEditor } from './components/UVEditor';
import { Phase7Panel } from './components/Phase7Panel';
import { Phase9Panel } from './components/Phase9Panel';
import { MaterialPanel } from './components/MaterialPanel';
import { Phase11AIPanel } from './components/Phase11AIPanel';
import { SceneEditorPanel } from './components/SceneEditorPanel';
import { AnimationPanel } from './components/AnimationPanel';
import { ImportExportPanel } from './components/ImportExportPanel';
import {
  buildThreeAnimationClip,
  createDefaultClip,
  evaluateClipAtFrame,
  type AnimationClip,
} from './engine/animation';
import {
  createDefaultCameras,
  createDefaultCollections,
  createDefaultLights,
  type SceneCamera,
  type SceneCollection,
  type SceneLight,
  type TransformSpace,
  type TransformTool,
  type ViewportPreset,
} from './engine/sceneConfig';
import { TexturePaintModal } from './components/TexturePaintModal';
import { SculptPanel } from './components/SculptPanel';
import { SpatialHash3D } from './engine/spatialHash';
import {
  applySculptDab,
  buildVertexAdjacency,
  computeVertexNormalsFast,
  type SculptBrush,
  type SculptFalloff,
  type SculptSymmetry,
} from './engine/sculpt';
import { buildNormalVisualizationSegments } from './engine/normals';
import type { GeometryData } from './engine/geometry';

type SceneData = { title: string; description: string; parts: MeshPart[] };
type EditMode = 'object' | 'vertex' | 'face' | 'edge' | 'sculpt';

const API = import.meta.env.VITE_API_BASE || 'http://127.0.0.1:8000';
const starter: SceneData = {
  title: 'Untitled Scene',
  description: 'Your creative space is ready.',
  parts: [
    {
      id: 'base',
      primitive: 'box',
      name: 'Foundation',
      position: [0, -0.45, 0],
      rotation: [0, 0, 0],
      scale: [3, 0.25, 2.2],
      color: '#7550bd',
      visible: true,
    },
    {
      id: 'body',
      primitive: 'box',
      name: 'Main Block',
      position: [0, 0.65, 0],
      rotation: [0, 0, 0],
      scale: [1.5, 2, 1.25],
      color: '#a78bfa',
      visible: true,
    },
    {
      id: 'top',
      primitive: 'cone',
      name: 'Top Detail',
      position: [0, 2.1, 0],
      rotation: [0, 0, 0],
      scale: [1.2, 0.8, 1.2],
      color: '#38d9f5',
      visible: true,
    },
  ],
};

function Viewport({
  scene,
  selectedId,
  secondaryId,
  selectedFace,
  highlightedEdges,
  showNormals,
  previewGeometry,
  sculptConfig,
  onSculptCommit,
  onSelect,
  onFaceSelect,
  onExport,
  editMode,
}: {
  scene: SceneData;
  selectedId: string | null;
  secondaryId: string | null;
  selectedFace: number | null;
  highlightedEdges: EdgePair[];
  showNormals: boolean;
  previewGeometry: GeometryData | null;
  sculptConfig: {
    brush: SculptBrush;
    radius: number;
    strength: number;
    falloff: SculptFalloff;
    symmetry: SculptSymmetry;
    invert: boolean;
    pressureEnabled: boolean;
  };
  onSculptCommit: (id: string, geometry: GeometryData) => void;
  onSelect: (id: string | null) => void;
  onFaceSelect: (id: string, faceIndex: number, point: THREE.Vector3, additive: boolean) => void;
  onExport: () => void;
  editMode: EditMode;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const worldRef = useRef<THREE.Scene | null>(null);
  const meshMap = useRef(new Map<string, THREE.Mesh>());
  const faceHighlight = useRef<THREE.LineSegments | null>(null);
  const edgeHighlight = useRef<THREE.LineSegments | null>(null);
  const normalLines = useRef<THREE.LineSegments | null>(null);
  const previewMesh = useRef<THREE.Mesh | null>(null);
  const brushCursor = useRef<THREE.LineLoop | null>(null);
  const sculptConfigRef = useRef(sculptConfig);
  sculptConfigRef.current = sculptConfig;
  const onSculptCommitRef = useRef(onSculptCommit);
  onSculptCommitRef.current = onSculptCommit;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const sceneRefVp = useRef(scene);
  sceneRefVp.current = scene;

  // Keep latest callbacks & editMode in refs so WebGLRenderer is never torn down on mode switches.
  const editModeRef = useRef(editMode);
  editModeRef.current = editMode;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onFaceSelectRef = useRef(onFaceSelect);
  onFaceSelectRef.current = onFaceSelect;

  useEffect(() => {
    const host = mount.current;
    if (!host) return;
    const world = new THREE.Scene();
    world.background = new THREE.Color('#11101b');
    worldRef.current = world;
    const camera = new THREE.PerspectiveCamera(
      42,
      host.clientWidth / Math.max(host.clientHeight, 1),
      0.1,
      100,
    );
    camera.position.set(7, 6, 9);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(host.clientWidth, host.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(renderer.domElement);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    world.add(new THREE.HemisphereLight(0xc6caff, 0x292035, 2));
    const light = new THREE.DirectionalLight(0xffffff, 3);
    light.position.set(5, 9, 6);
    world.add(light);
    const grid = new THREE.GridHelper(20, 40, 0x66518a, 0x30283f);
    world.add(grid);

    // Dynamic 3D Sculpt Brush Cursor Ring (electric yellow)
    const ringPts: THREE.Vector3[] = [];
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      ringPts.push(new THREE.Vector3(Math.cos(a), Math.sin(a), 0));
    }
    const cursorGeo = new THREE.BufferGeometry().setFromPoints(ringPts);
    const cursor = new THREE.LineLoop(
      cursorGeo,
      new THREE.LineBasicMaterial({ color: 0xffdf55, depthTest: false }),
    );
    cursor.visible = false;
    cursor.renderOrder = 40;
    world.add(cursor);
    brushCursor.current = cursor;

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const pick = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const visibleMeshes = [...meshMap.current.values()].filter((m) => m.visible);
      const hits = raycaster.intersectObjects(visibleMeshes);
      const hit = hits[0];
      if (!hit) {
        onSelectRef.current(null);
        return;
      }
      const id = String(hit.object.userData.apexPartId);
      onSelectRef.current(id);
      if (editModeRef.current !== 'object' && hit.faceIndex !== undefined) {
        onFaceSelectRef.current(id, hit.faceIndex, hit.point.clone(), event.shiftKey);
      }
    };
    // Active continuous sculpt stroke state (reuses SpatialHash3D across pointermove events)
    let sculpting: {
      id: string;
      mesh: THREE.Mesh;
      positions: number[];
      indices: number[];
      uvs?: number[];
      normals: number[];
      adjacency: number[][];
      hash: SpatialHash3D;
      lastLocal: THREE.Vector3;
    } | null = null;

    const updateCursor = (hit: THREE.Intersection | null) => {
      if (editModeRef.current !== 'sculpt' || !hit || !hit.face) {
        cursor.visible = false;
        return;
      }
      cursor.visible = true;
      cursor.position.copy(hit.point);
      const wn = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
      cursor.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), wn);
      const r = sculptConfigRef.current.radius;
      cursor.scale.set(r, r, r);
      (cursor.material as THREE.LineBasicMaterial).color.set(
        sculptConfigRef.current.invert ? 0xff4d6d : 0xffdf55,
      );
    };

    const raycastAt = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const visibleMeshes = [...meshMap.current.values()].filter((m) => m.visible);
      return raycaster.intersectObjects(visibleMeshes)[0] ?? null;
    };

    const onSculptDown = (event: PointerEvent) => {
      if (editModeRef.current !== 'sculpt' || event.button !== 0) {
        pick(event);
        return;
      }
      const hit = raycastAt(event);
      if (!hit || !hit.face) {
        return; // Let OrbitControls drag empty background
      }
      const id = String(hit.object.userData.apexPartId);
      const part = sceneRefVp.current.parts.find((pt) => pt.id === id);
      const mesh = meshMap.current.get(id);
      if (!part || !mesh) return;
      onSelectRef.current(id);
      const data = extractGeometryData(part);
      const normals = computeVertexNormalsFast(data.positions, data.indices);
      const adjacency = buildVertexAdjacency(data.indices, Math.floor(data.positions.length / 3));
      const hash = new SpatialHash3D(Math.max(0.08, sculptConfigRef.current.radius * 0.5));
      hash.build(data.positions);
      mesh.updateMatrixWorld(true);
      const localPt = hit.point.clone().applyMatrix4(mesh.matrixWorld.clone().invert());
      const localN = hit.face.normal.clone().normalize();
      sculpting = {
        id,
        mesh,
        positions: [...data.positions],
        indices: [...data.indices],
        uvs: data.uvs ? [...data.uvs] : undefined,
        normals,
        adjacency,
        hash,
        lastLocal: localPt.clone(),
      };
      controls.enabled = false;
      const cfg = sculptConfigRef.current;
      const pressure = cfg.pressureEnabled && event.pressure > 0 ? event.pressure : 1;
      applySculptDab(sculpting.positions, sculpting.normals, sculpting.adjacency, sculpting.hash, {
        brush: cfg.brush,
        center: [localPt.x, localPt.y, localPt.z],
        normal: [localN.x, localN.y, localN.z],
        radius: cfg.radius,
        strength: cfg.strength,
        falloff: cfg.falloff,
        symmetry: cfg.symmetry,
        invert: cfg.invert,
        pressure,
      });
      mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute(sculpting.positions, 3));
      mesh.geometry.attributes.position.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
      updateCursor(hit);
    };

    const onSculptMove = (event: PointerEvent) => {
      const hit = raycastAt(event);
      updateCursor(hit);
      if (!sculpting || !hit || !hit.face) return;
      sculpting.mesh.updateMatrixWorld(true);
      const localPt = hit.point.clone().applyMatrix4(sculpting.mesh.matrixWorld.clone().invert());
      const delta = localPt.clone().sub(sculpting.lastLocal);
      sculpting.lastLocal.copy(localPt);
      const localN = hit.face.normal.clone().normalize();
      const cfg = sculptConfigRef.current;
      const pressure = cfg.pressureEnabled && event.pressure > 0 ? event.pressure : 1;
      applySculptDab(sculpting.positions, sculpting.normals, sculpting.adjacency, sculpting.hash, {
        brush: cfg.brush,
        center: [localPt.x, localPt.y, localPt.z],
        normal: [localN.x, localN.y, localN.z],
        delta: [delta.x, delta.y, delta.z],
        radius: cfg.radius,
        strength: cfg.strength,
        falloff: cfg.falloff,
        symmetry: cfg.symmetry,
        invert: cfg.invert,
        pressure,
      });
      sculpting.mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute(sculpting.positions, 3));
      sculpting.mesh.geometry.attributes.position.needsUpdate = true;
      sculpting.mesh.geometry.computeVertexNormals();
    };

    const onSculptUp = () => {
      if (!sculpting) return;
      const s = sculpting;
      sculpting = null;
      controls.enabled = true;
      const normals = computeVertexNormalsFast(s.positions, s.indices);
      onSculptCommitRef.current(s.id, {
        positions: s.positions,
        indices: s.indices,
        uvs: s.uvs,
        normals,
      });
    };

    renderer.domElement.addEventListener('pointerdown', onSculptDown);
    renderer.domElement.addEventListener('pointermove', onSculptMove);
    window.addEventListener('pointerup', onSculptUp);

    let frame = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      controls.update();
      renderer.render(world, camera);
    };
    draw();

    const resize = () => {
      camera.aspect = host.clientWidth / Math.max(host.clientHeight, 1);
      camera.updateProjectionMatrix();
      renderer.setSize(host.clientWidth, host.clientHeight);
    };
    window.addEventListener('resize', resize);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
      renderer.domElement.removeEventListener('pointerdown', onSculptDown);
      renderer.domElement.removeEventListener('pointermove', onSculptMove);
      window.removeEventListener('pointerup', onSculptUp);
      if (brushCursor.current) {
        brushCursor.current.geometry.dispose();
        (brushCursor.current.material as THREE.Material).dispose();
        brushCursor.current = null;
      }
      controls.dispose();
      meshMap.current.forEach(disposeObject);
      meshMap.current.clear();
      renderer.dispose();
      host.innerHTML = '';
      worldRef.current = null;
    };
  }, []);

  useEffect(() => {
    const world = worldRef.current;
    if (!world) return;
    const incoming = new Set(scene.parts.map((p) => p.id));
    for (const [id, mesh] of meshMap.current) {
      if (!incoming.has(id)) {
        world.remove(mesh);
        disposeObject(mesh);
        meshMap.current.delete(id);
      }
    }
    scene.parts.forEach((part) => {
      let mesh = meshMap.current.get(part.id);
      if (!mesh) {
        mesh = createMesh(part);
        mesh.userData.apexGeometryData = part.geometryData;
        meshMap.current.set(part.id, mesh);
        world.add(mesh);
      } else {
        if (mesh.userData.apexGeometryData !== part.geometryData) {
          mesh.geometry.dispose();
          mesh.geometry = createGeometry(part);
          mesh.userData.apexGeometryData = part.geometryData;
        }
        mesh.name = part.name;
        mesh.position.set(...part.position);
        mesh.rotation.set(...(part.rotation ?? [0, 0, 0]));
        mesh.scale.set(...part.scale);
        mesh.visible = part.visible ?? true;
        const mat = mesh.material as THREE.MeshPhysicalMaterial;
        mat.color.set(part.pbr?.color ?? part.color);
        mat.roughness = part.pbr?.roughness ?? part.roughness ?? 0.55;
        mat.metalness = part.pbr?.metalness ?? part.metalness ?? 0.12;
        mat.opacity = part.pbr?.opacity ?? part.opacity ?? 1;
        mat.transmission = part.pbr?.transmission ?? 0;
        mat.transparent = mat.opacity < 1 || mat.transmission > 0;
        mat.alphaTest = part.pbr?.alphaTest ?? 0;
        mat.aoMapIntensity = part.pbr?.aoMapIntensity ?? 1;
        if (part.pbr?.normalScale !== undefined) mat.normalScale.set(part.pbr.normalScale, part.pbr.normalScale);
        mat.wireframe = part.pbr?.wireframe ?? part.wireframe ?? false;
        const texKey = JSON.stringify(part.textures ?? {});
        if (mesh.userData.apexTexKey !== texKey) {
          mesh.userData.apexTexKey = texKey;
          const loader = new THREE.TextureLoader();
          (['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap'] as const).forEach((slot) => {
            const cfg = part.textures?.[slot];
            if (cfg) {
              const t = loader.load(cfg.dataUrl);
              t.wrapS = THREE.RepeatWrapping;
              t.wrapT = THREE.RepeatWrapping;
              t.repeat.set(cfg.repeat[0], cfg.repeat[1]);
              t.offset.set(cfg.offset[0], cfg.offset[1]);
              t.rotation = (cfg.rotationDeg * Math.PI) / 180;
              t.magFilter = cfg.filtering === 'nearest' ? THREE.NearestFilter : THREE.LinearFilter;
              t.minFilter = cfg.filtering === 'nearest' ? THREE.NearestFilter : THREE.LinearMipmapLinearFilter;
              if (slot === 'map' || slot === 'emissiveMap') t.colorSpace = THREE.SRGBColorSpace;
              if (mat[slot]) mat[slot]?.dispose();
              mat[slot] = t;
            } else if (mat[slot]) {
              mat[slot]?.dispose();
              mat[slot] = null;
            }
          });
          mat.needsUpdate = true;
        }
      }
      const material = mesh.material as THREE.MeshStandardMaterial;
      if (part.pbr && part.pbr.emissiveIntensity > 0) {
        material.emissive.set(part.pbr.emissive);
        material.emissiveIntensity = part.pbr.emissiveIntensity;
      } else if (selectedId === part.id) {
        material.emissive.set('#39215f');
        material.emissiveIntensity = 0.65;
      } else if (secondaryId === part.id) {
        material.emissive.set('#5a2634');
        material.emissiveIntensity = 0.45;
      } else {
        material.emissive.set('#000000');
        material.emissiveIntensity = 0;
      }
    });
  }, [scene, selectedId, secondaryId]);

  useEffect(() => {
    const world = worldRef.current;
    if (!world) return;
    if (faceHighlight.current) {
      world.remove(faceHighlight.current);
      faceHighlight.current.geometry.dispose();
      (faceHighlight.current.material as THREE.Material).dispose();
      faceHighlight.current = null;
    }
    if (selectedId && selectedFace !== null && editMode !== 'edge') {
      const mesh = meshMap.current.get(selectedId);
      if (mesh) {
        mesh.updateMatrixWorld(true);
        const source = mesh.geometry;
        const pos = source.getAttribute('position');
        const ids = source.index
          ? [
              source.index.getX(selectedFace * 3),
              source.index.getX(selectedFace * 3 + 1),
              source.index.getX(selectedFace * 3 + 2),
            ]
          : [selectedFace * 3, selectedFace * 3 + 1, selectedFace * 3 + 2];
        if (ids.every((i) => i < pos.count)) {
          const points = ids.map((i) =>
            new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(
              mesh.matrixWorld,
            ),
          );
          const lineGeometry = new THREE.BufferGeometry().setFromPoints([
            points[0], points[1],
            points[1], points[2],
            points[2], points[0],
          ]);
          const line = new THREE.LineSegments(
            lineGeometry,
            new THREE.LineBasicMaterial({ color: 0xffdf55, depthTest: false }),
          );
          line.renderOrder = 20;
          world.add(line);
          faceHighlight.current = line;
        }
      }
    }
  }, [scene, selectedId, selectedFace, editMode]);

  // Highlight selected edge, edge loop, or edge ring in electric yellow
  useEffect(() => {
    const world = worldRef.current;
    if (!world) return;
    if (edgeHighlight.current) {
      world.remove(edgeHighlight.current);
      edgeHighlight.current.geometry.dispose();
      (edgeHighlight.current.material as THREE.Material).dispose();
      edgeHighlight.current = null;
    }
    if (selectedId && highlightedEdges.length > 0 && editMode === 'edge') {
      const mesh = meshMap.current.get(selectedId);
      if (mesh) {
        mesh.updateMatrixWorld(true);
        const pos = mesh.geometry.getAttribute('position');
        const pts: THREE.Vector3[] = [];
        for (const [a, b] of highlightedEdges) {
          if (a < pos.count && b < pos.count) {
            pts.push(
              new THREE.Vector3(pos.getX(a), pos.getY(a), pos.getZ(a)).applyMatrix4(
                mesh.matrixWorld,
              ),
              new THREE.Vector3(pos.getX(b), pos.getY(b), pos.getZ(b)).applyMatrix4(
                mesh.matrixWorld,
              ),
            );
          }
        }
        if (pts.length > 0) {
          const lineGeometry = new THREE.BufferGeometry().setFromPoints(pts);
          const line = new THREE.LineSegments(
            lineGeometry,
            new THREE.LineBasicMaterial({ color: 0xffdf55, depthTest: false }),
          );
          line.renderOrder = 22;
          world.add(line);
          edgeHighlight.current = line;
        }
      }
    }
  }, [scene, selectedId, highlightedEdges, editMode]);

  // Normal visualization lines (cyan)
  useEffect(() => {
    const world = worldRef.current;
    if (!world) return;
    if (normalLines.current) {
      world.remove(normalLines.current);
      normalLines.current.geometry.dispose();
      (normalLines.current.material as THREE.Material).dispose();
      normalLines.current = null;
    }
    if (showNormals && selectedId) {
      const part = scene.parts.find((pt) => pt.id === selectedId);
      const mesh = meshMap.current.get(selectedId);
      if (part && mesh) {
        mesh.updateMatrixWorld(true);
        const segs = buildNormalVisualizationSegments(extractGeometryData(part), 0.28);
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i < segs.length; i += 3) {
          pts.push(new THREE.Vector3(segs[i], segs[i + 1], segs[i + 2]).applyMatrix4(mesh.matrixWorld));
        }
        const lg = new THREE.BufferGeometry().setFromPoints(pts);
        const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x38d9f5 }));
        lines.renderOrder = 25;
        world.add(lines);
        normalLines.current = lines;
      }
    }
  }, [scene, selectedId, showNormals]);

  // Live Bevel preview overlay (electric yellow wireframe)
  useEffect(() => {
    const world = worldRef.current;
    if (!world) return;
    if (previewMesh.current) {
      world.remove(previewMesh.current);
      previewMesh.current.geometry.dispose();
      (previewMesh.current.material as THREE.Material).dispose();
      previewMesh.current = null;
    }
    if (previewGeometry && selectedId) {
      const mesh = meshMap.current.get(selectedId);
      if (mesh) {
        const pg = new THREE.BufferGeometry();
        pg.setAttribute('position', new THREE.Float32BufferAttribute(previewGeometry.positions, 3));
        pg.setIndex(previewGeometry.indices);
        pg.computeVertexNormals();
        const pm = new THREE.Mesh(
          pg,
          new THREE.MeshBasicMaterial({ color: 0xffdf55, wireframe: true, transparent: true, opacity: 0.72, depthTest: false }),
        );
        pm.position.copy(mesh.position);
        pm.rotation.copy(mesh.rotation);
        pm.scale.copy(mesh.scale);
        pm.renderOrder = 30;
        world.add(pm);
        previewMesh.current = pm;
      }
    }
  }, [previewGeometry, selectedId]);

  return (
    <div className="view-wrap">
      <div className="view-top">
        <span>● 3D VIEWPORT · {editMode.toUpperCase()} MODE</span>
        <button onClick={onExport} title="Export GLB">
          <Download size={15} />
        </button>
      </div>
      <div className="view" ref={mount} />
      <div className="view-hint">
        Click an object to select · Drag to orbit · Scroll to zoom
      </div>
    </div>
  );
}

export default function App() {
  const [scene, setScene] = useState(starter);
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const [selectedId, setSelectedId] = useState<string | null>('body');
  const [secondaryId, setSecondaryId] = useState<string | null>('top');
  const [keepSecondary, setKeepSecondary] = useState(false);
  const [boolOp, setBoolOp] = useState<BooleanOperation>('union');
  const [editMode, setEditMode] = useState<EditMode>('object');
  const [selectedFace, setSelectedFace] = useState<number | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<EdgePair | null>(null);
  const [selectedEdgeSet, setSelectedEdgeSet] = useState<EdgePair[]>([]);
  const [edgeSelectionKind, setEdgeSelectionKind] = useState<'single' | 'loop' | 'ring'>('single');
  const [loopCutCount, setLoopCutCount] = useState(1);
  const [loopCutSlide, setLoopCutSlide] = useState(0.5);
  const [edgeSlideAmount, setEdgeSlideAmount] = useState(0.25);
  const [brushRadius, setBrushRadius] = useState(0.8);
  const [brushStrength, setBrushStrength] = useState(0.25);
  const [selectedVertex, setSelectedVertex] = useState<number | null>(null);
  const [history, setHistory] = useState<{ past: SceneData[]; future: SceneData[] }>({
    past: [],
    future: [],
  });
  const [showUVEditor, setShowUVEditor] = useState(false);
  const [showTexturePainter, setShowTexturePainter] = useState(false);
  const [viewportPreset, setViewportPreset] = useState<ViewportPreset>('perspective');
  const [transformTool, setTransformTool] = useState<TransformTool>('translate');
  const [transformSpace, setTransformSpace] = useState<TransformSpace>('world');
  const [cameras, setCameras] = useState<SceneCamera[]>(() => createDefaultCameras());
  const [activeCameraId, setActiveCameraId] = useState<string>('cam-main');
  const [lights, setLights] = useState<SceneLight[]>(() => createDefaultLights());
  const [collections, setCollections] = useState<SceneCollection[]>(() => createDefaultCollections());
  const [animClip, setAnimClip] = useState<AnimationClip>(() => createDefaultClip());
  const [currentFrame, setCurrentFrame] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [selectedFacesMulti, setSelectedFacesMulti] = useState<number[]>([]);
  const [selectedVertsMulti, setSelectedVertsMulti] = useState<number[]>([]);
  const [showNormals, setShowNormals] = useState(false);
  const [previewGeometry, setPreviewGeometry] = useState<GeometryData | null>(null);
  const [sculptBrush, setSculptBrush] = useState<SculptBrush>('draw');
  const [sculptFalloff, setSculptFalloff] = useState<SculptFalloff>('smooth');
  const [sculptSymmetry, setSculptSymmetry] = useState<SculptSymmetry>({ x: false, y: false, z: false });
  const [sculptInvert, setSculptInvert] = useState(false);
  const [sculptPressure, setSculptPressure] = useState(true);
  const [prompt, setPrompt] = useState(
    'A futuristic purple sci-fi tower with a wide base and glowing cyan details',
  );
  const [key, setKey] = useState('');
  const [settings, setSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('APEX Geometry Core 0.6 ready');
  const [imageMode, setImageMode] = useState(false);
  const [mobile, setMobile] = useState(false);

  const selected = useMemo(
    () => scene.parts.find((p) => p.id === selectedId) ?? null,
    [scene.parts, selectedId],
  );
  const secondary = useMemo(
    () => scene.parts.find((p) => p.id === secondaryId) ?? null,
    [scene.parts, secondaryId],
  );

  const selectedStats = useMemo(
    () => (selected ? getMeshStats(selected) : null),
    [selected],
  );
  const secondaryStats = useMemo(
    () => (secondary ? getMeshStats(secondary) : null),
    [secondary],
  );

  const selectedValidation = useMemo(
    () => (selected ? validateMeshForBoolean(extractGeometryData(selected)) : null),
    [selected],
  );
  const secondaryValidation = useMemo(
    () => (secondary ? validateMeshForBoolean(extractGeometryData(secondary)) : null),
    [secondary],
  );

  const rememberScene = useCallback(
    () => setHistory((h) => ({ past: [...h.past.slice(-39), sceneRef.current], future: [] })),
    [],
  );

  const clearSubSelection = () => {
    setSelectedFace(null);
    setSelectedEdge(null);
    setSelectedEdgeSet([]);
    setSelectedVertex(null);
    setSelectedFacesMulti([]);
    setSelectedVertsMulti([]);
    setPreviewGeometry(null);
  };

  const updateSelected = (
    field:
      | 'name'
      | 'color'
      | 'position'
      | 'rotation'
      | 'scale'
      | 'roughness'
      | 'metalness'
      | 'opacity'
      | 'wireframe'
      | 'visible',
    value: string | number[] | number | boolean,
  ) => {
    if (!selectedId) return;
    setScene((s) => ({
      ...s,
      parts: s.parts.map((p) => (p.id === selectedId ? { ...p, [field]: value } : p)),
    }));
  };

  const addPrimitive = (primitive: Primitive) => {
    rememberScene();
    const part = newPart(primitive, scene.parts.length);
    setScene((s) => ({ ...s, parts: [...s.parts, part] }));
    setSelectedId(part.id);
    setStatus(`${part.name} added to scene.`);
  };

  const duplicate = () => {
    if (!selected) return;
    rememberScene();
    const copy: MeshPart = {
      ...selected,
      id: crypto.randomUUID(),
      name: `${selected.name} Copy`,
      position: [selected.position[0] + 0.6, selected.position[1], selected.position[2] + 0.6],
    };
    setScene((s) => ({ ...s, parts: [...s.parts, copy] }));
    setSelectedId(copy.id);
    setStatus('Object duplicated.');
  };

  const remove = () => {
    if (!selected) return;
    rememberScene();
    setScene((s) => ({ ...s, parts: s.parts.filter((p) => p.id !== selected.id) }));
    if (secondaryId === selected.id) setSecondaryId(null);
    setSelectedId(null);
    clearSubSelection();
    setStatus('Object removed.');
  };

  const onFaceSelect = useCallback((id: string, faceIndex: number, point: THREE.Vector3, additive = false) => {
    setSelectedId(id);
    setSelectedFace(faceIndex);
    setSelectedFacesMulti((prev) => (additive ? (prev.includes(faceIndex) ? prev : [...prev, faceIndex]) : [faceIndex]));
    setSelectedEdge(null);
    setSelectedEdgeSet([]);
    setSelectedVertex(null);
    const part = sceneRef.current.parts.find((p) => p.id === id);
    if (!part) return;

    const mode = editModeRef.current;
    if (mode === 'edge') {
      const geometry = createGeometry(part);
      const pos = geometry.getAttribute('position');
      const indices = geometry.index
        ? [
            geometry.index.getX(faceIndex * 3),
            geometry.index.getX(faceIndex * 3 + 1),
            geometry.index.getX(faceIndex * 3 + 2),
          ]
        : [faceIndex * 3, faceIndex * 3 + 1, faceIndex * 3 + 2];
      const mesh = createMesh(part);
      mesh.updateMatrixWorld(true);
      const local = point.clone().applyMatrix4(mesh.matrixWorld.clone().invert());
      const pairs: EdgePair[] = [
        [indices[0], indices[1]],
        [indices[1], indices[2]],
        [indices[2], indices[0]],
      ];
      let best = pairs[0];
      let distance = Infinity;
      for (const pair of pairs) {
        const a = new THREE.Vector3(pos.getX(pair[0]), pos.getY(pair[0]), pos.getZ(pair[0]));
        const b = new THREE.Vector3(pos.getX(pair[1]), pos.getY(pair[1]), pos.getZ(pair[1]));
        const d = local.distanceTo(a.clone().add(b).multiplyScalar(0.5));
        if (d < distance) {
          distance = d;
          best = pair;
        }
      }
      setSelectedEdge(best);
      setSelectedEdgeSet([best]);
      setEdgeSelectionKind('single');
      geometry.dispose();
      disposeObject(mesh);
      setStatus(`Edge ${best[0]}–${best[1]} selected.`);
    } else if (mode === 'vertex') {
      const geometry = createGeometry(part);
      const pos = geometry.getAttribute('position');
      if (!part.geometryData) {
        const baked = geometryToData(geometry);
        setScene((s) => ({
          ...s,
          parts: s.parts.map((p) => (p.id === id ? { ...p, geometryData: baked } : p)),
        }));
      }
      const indices = geometry.index
        ? [
            geometry.index.getX(faceIndex * 3),
            geometry.index.getX(faceIndex * 3 + 1),
            geometry.index.getX(faceIndex * 3 + 2),
          ]
        : [faceIndex * 3, faceIndex * 3 + 1, faceIndex * 3 + 2];
      const local = point.clone();
      const mesh = createMesh(part);
      mesh.updateMatrixWorld(true);
      local.applyMatrix4(mesh.matrixWorld.clone().invert());
      let best = indices[0];
      let distance = Infinity;
      for (const index of indices) {
        const v = new THREE.Vector3(pos.getX(index), pos.getY(index), pos.getZ(index));
        const d = v.distanceTo(local);
        if (d < distance) {
          distance = d;
          best = index;
        }
      }
      setSelectedVertex(best);
      setSelectedVertsMulti((prev) => (additive ? (prev.includes(best) ? prev : [...prev, best]) : [best]));
      geometry.dispose();
      disposeObject(mesh);
      setStatus(`Vertex ${best} selected.`);
    }
  }, []);

  const editModeRef = useRef(editMode);
  editModeRef.current = editMode;

  const applyTopology = (label: string, operation: (part: MeshPart) => MeshPart) => {
    if (!selected || selectedFace === null) {
      setStatus('Select a face in Face mode first.');
      return;
    }
    try {
      rememberScene();
      const updated = operation(selected);
      setScene((s) => ({
        ...s,
        parts: s.parts.map((p) => (p.id === selected.id ? updated : p)),
      }));
      setStatus(`${label} applied.`);
      clearSubSelection();
    } catch (e) {
      setStatus(e instanceof Error ? e.message : `${label} failed.`);
    }
  };

  const undo = () => {
    if (!history.past.length) return;
    const previous = history.past[history.past.length - 1];
    setHistory((h) => ({ past: h.past.slice(0, -1), future: [scene, ...h.future] }));
    setScene(previous);
    clearSubSelection();
    setStatus('Undo complete.');
  };

  const redo = () => {
    if (!history.future.length) return;
    const next = history.future[0];
    setHistory((h) => ({ past: [...h.past, scene], future: h.future.slice(1) }));
    setScene(next);
    clearSubSelection();
    setStatus('Redo complete.');
  };

  const editVertex = (axis: 0 | 1 | 2, value: number) => {
    if (!selected || selectedVertex === null) return;
    rememberScene();
    setScene((s) => ({
      ...s,
      parts: s.parts.map((p) =>
        p.id === selected.id ? moveVertex(p, selectedVertex, axis, value) : p,
      ),
    }));
  };

  const runSculpt = (mode: 'inflate' | 'smooth') => {
    if (!selected || selectedVertex === null) {
      setStatus('Select a vertex in Vertex mode before sculpting.');
      return;
    }
    rememberScene();
    setScene((s) => ({
      ...s,
      parts: s.parts.map((p) =>
        p.id === selected.id
          ? sculptVertex(p, selectedVertex, mode, brushRadius, brushStrength)
          : p,
      ),
    }));
    setStatus(`${mode === 'inflate' ? 'Inflate' : 'Smooth'} sculpt brush applied.`);
  };

  const runMeshTool = (label: string, fn: (p: MeshPart) => MeshPart) => {
    if (!selected) {
      setStatus('Select an object first.');
      return;
    }
    rememberScene();
    setScene((s) => ({
      ...s,
      parts: s.parts.map((p) => (p.id === selected.id ? fn(p) : p)),
    }));
    clearSubSelection();
    setStatus(`${label} applied.`);
  };

  // Phase 6 — Boolean CSG
  const executeBoolean = () => {
    if (!selected || !secondary) {
      setStatus('Select both primary and secondary objects for Boolean.');
      return;
    }
    if (selected.id === secondary.id) {
      setStatus('Primary and secondary objects must be different.');
      return;
    }
    try {
      const pGeom = extractGeometryData(selected);
      const sGeom = extractGeometryData(secondary);
      const result = runBooleanCSG(
        pGeom,
        { position: selected.position, rotation: selected.rotation, scale: selected.scale },
        { color: selected.color, roughness: selected.roughness, metalness: selected.metalness },
        sGeom,
        { position: secondary.position, rotation: secondary.rotation, scale: secondary.scale },
        { color: secondary.color, roughness: secondary.roughness, metalness: secondary.metalness },
        boolOp,
      );
      rememberScene();
      const updatedPrimary: MeshPart = {
        ...selected,
        name: `${selected.name} (${boolOp})`,
        geometryData: result.geometry,
      };
      setScene((s) => ({
        ...s,
        parts: s.parts
          .filter((p) => (keepSecondary ? true : p.id !== secondary.id))
          .map((p) => (p.id === selected.id ? updatedPrimary : p)),
      }));
      if (!keepSecondary) setSecondaryId(null);
      clearSubSelection();
      const warnSuffix =
        result.warnings.length > 0 ? ` (${result.warnings.length} warning(s))` : '';
      setStatus(
        `Boolean ${boolOp} complete: ${result.resultValidation.triangleCount} triangles${warnSuffix}.`,
      );
    } catch (e) {
      setStatus(e instanceof Error ? e.message : `Boolean ${boolOp} failed.`);
    }
  };

  // Phase 6 — Edge System actions
  const selectEdgeLoop = () => {
    if (!selected || !selectedEdge) {
      setStatus('Select an edge in Edge mode first.');
      return;
    }
    const data = extractGeometryData(selected);
    const loop = detectEdgeLoop(data.positions, data.indices, selectedEdge);
    setSelectedEdgeSet(loop);
    setEdgeSelectionKind('loop');
    setStatus(`Edge loop selected (${loop.length} edge(s)).`);
  };

  const selectEdgeRing = () => {
    if (!selected || !selectedEdge) {
      setStatus('Select an edge in Edge mode first.');
      return;
    }
    const data = extractGeometryData(selected);
    const ring = detectEdgeRing(data.positions, data.indices, selectedEdge);
    setSelectedEdgeSet(ring);
    setEdgeSelectionKind('ring');
    setStatus(`Edge ring selected (${ring.length} edge(s)).`);
  };

  const runLoopCut = () => {
    if (!selected || !selectedEdge) {
      setStatus('Select an edge in Edge mode first.');
      return;
    }
    try {
      const data = extractGeometryData(selected);
      const res = applyLoopCut(data, selectedEdge, loopCutCount, loopCutSlide);
      rememberScene();
      setScene((s) => ({
        ...s,
        parts: s.parts.map((p) =>
          p.id === selected.id
            ? { ...p, geometryData: { ...data, ...res.geometry, normals: undefined } }
            : p,
        ),
      }));
      clearSubSelection();
      setStatus(
        `Loop cut applied: ${res.cutEdgeCount} edge(s) split, +${res.newVertexCount} vertex(es).`,
      );
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Loop cut failed.');
    }
  };

  const runEdgeSlide = () => {
    if (!selected || selectedEdgeSet.length === 0) {
      setStatus('Select an edge or loop first.');
      return;
    }
    try {
      const data = extractGeometryData(selected);
      const updated = slideEdgeLoop(data, selectedEdgeSet, edgeSlideAmount);
      rememberScene();
      setScene((s) => ({
        ...s,
        parts: s.parts.map((p) =>
          p.id === selected.id
            ? { ...p, geometryData: { ...data, ...updated, normals: undefined } }
            : p,
        ),
      }));
      setStatus(`Slid ${selectedEdgeSet.length} edge(s) by ${edgeSlideAmount.toFixed(2)}.`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Edge slide failed.');
    }
  };

  const runEdgeSubdivide = () => {
    if (!selected || selectedEdgeSet.length === 0) {
      setStatus('Select an edge or loop first.');
      return;
    }
    try {
      const data = extractGeometryData(selected);
      const res = subdivideEdges(data, selectedEdgeSet, loopCutCount);
      rememberScene();
      setScene((s) => ({
        ...s,
        parts: s.parts.map((p) =>
          p.id === selected.id
            ? { ...p, geometryData: { ...data, ...res.geometry, normals: undefined } }
            : p,
        ),
      }));
      clearSubSelection();
      setStatus(`Subdivided ${selectedEdgeSet.length} edge(s) across ${res.splitCount} face(s).`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Edge subdivision failed.');
    }
  };

  const applyUVUpdate = (label: string, updated: MeshPart) => {
    if (label !== 'UV Drag') {
      rememberScene();
    }
    setScene((s) => ({
      ...s,
      parts: s.parts.map((p) => (p.id === updated.id ? updated : p)),
    }));
    setStatus(`${label} applied.`);
  };

  async function generate() {
    if (!key.trim()) {
      setSettings(true);
      setStatus('Add your Gemini API key in Settings.');
      return;
    }
    setBusy(true);
    setStatus('Planning geometry with Gemini…');
    try {
      const r = await fetch(API + '/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, api_key: key }),
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.detail || 'Generation failed');
      rememberScene();
      const parts = (d.scene.parts as Omit<MeshPart, 'id'>[]).map((p) => ({
        ...p,
        id: crypto.randomUUID(),
        visible: true,
      }));
      setScene({ ...d.scene, parts });
      setSelectedId(parts[0]?.id ?? null);
      setSecondaryId(parts[1]?.id ?? null);
      clearSubSelection();
      setStatus('AI scene plan converted into editable APEX meshes.');
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Could not connect to APEX API.');
    } finally {
      setBusy(false);
    }
  }

  const applyAnimationFrame = useCallback(
    (frame: number, clipOverride?: AnimationClip) => {
      const activeClip = clipOverride ?? animClip;
      setCurrentFrame(frame);
      if (activeClip.keyframes.length === 0) return;
      setScene((sc) => ({ ...sc, parts: evaluateClipAtFrame(sc.parts, activeClip, frame) }));
    },
    [animClip],
  );

  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTime = performance.now();
    let accFrame = currentFrame;
    const step = (now: number) => {
      const dt = (now - lastTime) / 1000;
      lastTime = now;
      accFrame += dt * animClip.fps;
      if (accFrame >= animClip.durationFrames) {
        if (animClip.loop) {
          accFrame = accFrame % animClip.durationFrames;
        } else {
          accFrame = animClip.durationFrames;
          applyAnimationFrame(Math.round(accFrame));
          setIsPlaying(false);
          return;
        }
      }
      applyAnimationFrame(Math.round(accFrame));
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, animClip, applyAnimationFrame]);

  async function exportAnimatedGLB() {
    const group = new THREE.Group();
    scene.parts.forEach((p) => {
      const m = createMesh(p);
      m.name = p.name || p.id;
      group.add(m);
    });
    const threeClip = buildThreeAnimationClip(scene.parts, animClip);
    try {
      const options: Record<string, unknown> = { binary: true };
      if (threeClip) options.animations = [threeClip];
      const data = await new GLTFExporter().parseAsync(group, options);
      const url = URL.createObjectURL(
        new Blob([data as ArrayBuffer], { type: 'model/gltf-binary' }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = (scene.title || 'apex-model').replace(/[^a-z0-9-_]/gi, '_') + '_animated.glb';
      a.click();
      URL.revokeObjectURL(url);
      group.traverse(disposeObject);
      setStatus(
        threeClip
          ? `Animated GLB exported (${threeClip.tracks.length} tracks).`
          : 'GLB exported (no keyframes set).',
      );
    } catch {
      group.traverse(disposeObject);
      setStatus('Animated GLB export failed in this browser.');
    }
  }

  async function exportGLB() {
    const group = new THREE.Group();
    scene.parts.forEach((p) => {
      if (p.visible !== false) group.add(createMesh(p));
    });
    try {
      const data = await new GLTFExporter().parseAsync(group, { binary: true });
      const url = URL.createObjectURL(
        new Blob([data as ArrayBuffer], { type: 'model/gltf-binary' }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = (scene.title || 'apex-model').replace(/[^a-z0-9-_]/gi, '_') + '.glb';
      a.click();
      URL.revokeObjectURL(url);
      group.traverse(disposeObject);
      setStatus('GLB exported.');
    } catch {
      group.traverse(disposeObject);
      setStatus('GLB export failed in this browser.');
    }
  }

  return (
    <div className="shell">
      <header>
        <div className="brand">
          <b className="mark">A</b>
          <span>
            APEX <small>3D STUDIO</small>
          </span>
        </div>
        <nav className={mobile ? 'open' : ''}>
          <a className="active">Studio</a>
          <a onClick={() => setStatus('Model library is planned for a later milestone.')}>
            Gallery
          </a>
          <a onClick={() => setStatus('See README.md for Phase 6 architecture & docs.')}>
            Documentation
          </a>
        </nav>
        <div className="right">
          <span className="badge">PHASE 14 · CREATOR</span>
          <button className="icon" onClick={() => setSettings(true)} title="AI Settings">
            <Settings2 size={18} />
          </button>
          <button className="icon mob" onClick={() => setMobile(!mobile)}>
            <Menu size={18} />
          </button>
          <b className="avatar">A</b>
        </div>
      </header>
      <main>
        <aside>
          <label>WORKSPACE</label>
          <button className="chosen">
            <WandSparkles /> AI GENERATOR
          </button>
          <button onClick={() => setStatus('Model library is planned for a later milestone.')}>
            <FolderOpen /> MY MODELS
          </button>
          <button onClick={() => setStatus('Project management is planned for a later milestone.')}>
            <Layers3 /> PROJECTS
          </button>
          <hr />
          <label>TOOLS</label>
          <button className="chosen">
            <Box /> MESH EDITOR
          </button>
          <button
            onClick={() => {
              if (!selected) {
                setStatus('Select an object first to open UV Editor.');
                return;
              }
              setShowUVEditor(true);
            }}
          >
            <Grid3X3 /> UV EDITOR
          </button>
          <button
            onClick={() =>
              setStatus('Material controls are available in the selected-object inspector.')
            }
          >
            <Grid2X2 /> MATERIALS
          </button>
          <div className="side-bottom">APEX GEOMETRY CORE · 0.14</div>
        </aside>
        <section className="content">
          <div className="heading">
            <div>
              <small>CREATIVE WORKSPACE / PHASE 6 · BOOLEAN · UV · EDGES</small>
              <h1>
                Shape your <em>world.</em>
              </h1>
              <p>
                Native CSG booleans, UV projections &amp; packing, and real edge-loop cutting in the
                APEX viewport.
              </p>
            </div>
            <button
              className="new"
              onClick={() => {
                setScene(starter);
                setSelectedId('body');
                setSecondaryId('top');
                setHistory({ past: [], future: [] });
                clearSubSelection();
                setStatus('New scene created.');
              }}
            >
              <Plus size={16} /> New scene
            </button>
          </div>
          <div className="grid phase2-grid">
            <section className="panel gen">
              <div className="panel-title">
                <b>
                  <Sparkles size={17} /> AI GENERATOR
                </b>
                <span>BYOK</span>
              </div>
              <div className="tabs">
                <button className={!imageMode ? 'on' : ''} onClick={() => setImageMode(false)}>
                  <WandSparkles size={15} /> Text to 3D
                </button>
                <button className={imageMode ? 'on' : ''} onClick={() => setImageMode(true)}>
                  <ImagePlus size={15} /> Image to 3D
                </button>
              </div>
              {!imageMode ? (
                <>
                  <label>DESCRIBE YOUR MODEL</label>
                  <textarea
                    maxLength={1200}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                  />
                  <div className="counter">{prompt.length}/1200</div>
                  <button className="generate" disabled={busy} onClick={generate}>
                    <Sparkles size={17} />
                    {busy ? 'Generating…' : 'Generate 3D Model'}
                  </button>
                </>
              ) : (
                <div className="coming">
                  <ImagePlus />
                  <b>Image-to-3D is scheduled for Phase 11</b>
                  <p>
                    Phase 6 completes Boolean CSG, UV editing, and edge topology. Full image
                    analysis &amp; reconstruction pipeline follows in Phase 11.
                  </p>
                  <button onClick={() => setImageMode(false)}>Use Text-to-3D</button>
                </div>
              )}
              <div className="status">● {status}</div>
              <div className="privacy">
                <LockKeyhole size={14} /> Your Gemini key is held in page memory and sent only
                with generation requests.
              </div>
              <div className="toolbox">
                <div className="subhead">
                  ADD MESH <span>PARAMETRIC</span>
                </div>
                <div className="primitive-grid">
                  {(
                    [
                      'box',
                      'sphere',
                      'cylinder',
                      'cone',
                      'torus',
                      'plane',
                      'capsule',
                      'icosphere',
                      'rock',
                      'pyramid',
                    ] as Primitive[]
                  ).map((p) => (
                    <button key={p} onClick={() => addPrimitive(p)}>
                      <Plus size={12} />
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            </section>
            <section className="panel model">
              <div className="model-head">
                <div>
                  <b>{scene.title}</b>
                  <small>Editable scene · {scene.parts.length} objects</small>
                </div>
                <div className="head-btns">
                  <button
                    className="export"
                    onClick={() => {
                      if (!selected) {
                        setStatus('Select an object first.');
                        return;
                      }
                      setShowUVEditor(true);
                    }}
                  >
                    <Grid3X3 size={15} /> UV Editor
                  </button>
                  <button className="export" onClick={exportGLB}>
                    <Download size={15} /> Export GLB
                  </button>
                </div>
              </div>
              <Viewport
                scene={scene}
                selectedId={selectedId}
                secondaryId={secondaryId}
                selectedFace={selectedFace}
                highlightedEdges={selectedEdgeSet}
                showNormals={showNormals}
                previewGeometry={previewGeometry}
                sculptConfig={{
                  brush: sculptBrush,
                  radius: brushRadius,
                  strength: brushStrength,
                  falloff: sculptFalloff,
                  symmetry: sculptSymmetry,
                  invert: sculptInvert,
                  pressureEnabled: sculptPressure,
                }}
                onSculptCommit={(id, geometry) => {
                  rememberScene();
                  setScene((sc) => ({
                    ...sc,
                    parts: sc.parts.map((pt) => (pt.id === id ? { ...pt, geometryData: geometry } : pt)),
                  }));
                  setStatus(`Sculpt stroke (${sculptBrush}) committed.`);
                }}
                onSelect={setSelectedId}
                onFaceSelect={onFaceSelect}
                editMode={editMode}
                onExport={exportGLB}
              />
              <div className="stats">
                <span>
                  OBJECTS <b>{scene.parts.length}</b>
                </span>
                <span>
                  SELECTED <b>{selected?.name ?? 'NONE'}</b>
                </span>
                <span>
                  TRIS <b>{selectedStats?.triangles ?? 0}</b>
                </span>
                <span>
                  ENGINE <b>APEX CORE 0.14</b>
                </span>
              </div>
            </section>
          </div>

          {/* Phase 4–6 Mesh Modelling & Edge Toolbar */}
          <div className="panel topology-toolbar">
            <div className="subhead">
              MESH MODELLING <span>PHASE 6 · TOPOLOGY &amp; EDGE TOOLS</span>
            </div>
            <div className="topology-actions">
              {(['object', 'vertex', 'face', 'edge', 'sculpt'] as EditMode[]).map((m) => (
                <button
                  key={m}
                  className={editMode === m ? 'tool-active' : ''}
                  onClick={() => {
                    setEditMode(m);
                    clearSubSelection();
                  }}
                >
                  {m[0].toUpperCase() + m.slice(1)}
                </button>
              ))}
              <i />
              <button disabled={!history.past.length} onClick={undo}>
                Undo
              </button>
              <button disabled={!history.future.length} onClick={redo}>
                Redo
              </button>
              <i />
              <button onClick={() => applyTopology('Extrude', (p) => extrudeTriangle(p, selectedFace ?? -1))}>
                Extrude face
              </button>
              <button onClick={() => applyTopology('Inset', (p) => insetTriangle(p, selectedFace ?? -1))}>
                Inset face
              </button>
              <button
                onClick={() => {
                  if (!selected) return;
                  rememberScene();
                  setScene((s) => ({
                    ...s,
                    parts: s.parts.map((p) => (p.id === selected.id ? subdivideMesh(p) : p)),
                  }));
                  setStatus('Subdivision applied to selected mesh.');
                }}
              >
                Subdivide
              </button>
              <button
                onClick={() => {
                  if (!selected) return;
                  rememberScene();
                  setScene((s) => ({
                    ...s,
                    parts: s.parts.map((p) => (p.id === selected.id ? bevelMesh(p) : p)),
                  }));
                  setStatus('Bevel (Phase 5 rounded box) applied. Geometry bevel comes in Phase 7.');
                }}
              >
                Bevel
              </button>
              <button onClick={() => runMeshTool('Smooth normals', smoothMesh)}>
                Smooth normals
              </button>
              <button onClick={() => runMeshTool('Mirror X', mirrorMeshX)}>Mirror X</button>
              <button onClick={() => runMeshTool('Merge vertices', (p) => mergeVertices(p))}>
                Merge vertices
              </button>
              <button onClick={() => runMeshTool('Flip normals', flipNormals)}>Flip normals</button>
            </div>
            <p className="topology-note">
              {editMode === 'object'
                ? 'Object mode: select a mesh.'
                : editMode === 'face'
                  ? 'Face mode: click a triangle, then use Extrude or Inset.'
                  : editMode === 'edge'
                    ? 'Edge mode: click near an edge to select it, then detect Loop/Ring, Loop Cut, Slide, or Subdivide.'
                    : 'Vertex mode: click a triangle to select its nearest vertex.'}{' '}
              {selectedFace !== null ? `Face #${selectedFace}. ` : ''}
              {selectedVertex !== null ? `Vertex #${selectedVertex}. ` : ''}
              {selectedEdge
                ? `Edge ${selectedEdge[0]}–${selectedEdge[1]} (${edgeSelectionKind}: ${selectedEdgeSet.length}).`
                : ''}
            </p>

            {/* Phase 6 Edge System Controls */}
            {editMode === 'edge' && (
              <div className="sculpt-controls edge-controls">
                <b>
                  <Scissors size={12} /> EDGE TOOLS
                </b>
                <button onClick={selectEdgeLoop} disabled={!selectedEdge}>
                  Select Loop
                </button>
                <button onClick={selectEdgeRing} disabled={!selectedEdge}>
                  Select Ring
                </button>
                <label>
                  Cuts
                  <input
                    type="number"
                    min="1"
                    max="5"
                    step="1"
                    value={loopCutCount}
                    onChange={(e) => setLoopCutCount(Math.max(1, Math.min(5, Number(e.target.value) || 1)))}
                    className="mini-num"
                  />
                </label>
                <label>
                  Pos
                  <input
                    type="range"
                    min="0.05"
                    max="0.95"
                    step="0.05"
                    value={loopCutSlide}
                    onChange={(e) => setLoopCutSlide(Number(e.target.value))}
                  />
                  {loopCutSlide.toFixed(2)}
                </label>
                <button className="btn-accent" onClick={runLoopCut} disabled={!selectedEdge}>
                  Loop Cut
                </button>
                <label>
                  Slide
                  <input
                    type="range"
                    min="-0.85"
                    max="0.85"
                    step="0.05"
                    value={edgeSlideAmount}
                    onChange={(e) => setEdgeSlideAmount(Number(e.target.value))}
                  />
                  {edgeSlideAmount.toFixed(2)}
                </label>
                <button onClick={runEdgeSlide} disabled={selectedEdgeSet.length === 0}>
                  Slide Edge
                </button>
                <button onClick={runEdgeSubdivide} disabled={selectedEdgeSet.length === 0}>
                  Subdivide Edge
                </button>
              </div>
            )}

            {editMode === 'vertex' && (
              <div className="sculpt-controls">
                <b>SCULPT BRUSH</b>
                <label>
                  Radius
                  <input
                    type="range"
                    min="0.05"
                    max="3"
                    step="0.05"
                    value={brushRadius}
                    onChange={(e) => setBrushRadius(Number(e.target.value))}
                  />
                  {brushRadius.toFixed(2)}
                </label>
                <label>
                  Strength
                  <input
                    type="range"
                    min="0.01"
                    max="1"
                    step="0.01"
                    value={brushStrength}
                    onChange={(e) => setBrushStrength(Number(e.target.value))}
                  />
                  {brushStrength.toFixed(2)}
                </label>
                <button onClick={() => runSculpt('inflate')}>Inflate</button>
                <button onClick={() => runSculpt('smooth')}>Smooth brush</button>
              </div>
            )}
            {selected && selectedVertex !== null && (
              <div className="vertex-controls">
                {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                  <label key={axis}>
                    {axis}
                    <input
                      type="number"
                      step="0.05"
                      value={Number(
                        (selected.geometryData?.positions[selectedVertex * 3 + i] ?? 0).toFixed(3),
                      )}
                      onChange={(e) => editVertex(i as 0 | 1 | 2, Number(e.target.value))}
                    />
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* Phase 8 Continuous Sculpting Panel */}
          {editMode === 'sculpt' && (
            <SculptPanel
              selected={selected}
              brush={sculptBrush}
              onBrushChange={setSculptBrush}
              radius={brushRadius}
              onRadiusChange={setBrushRadius}
              strength={brushStrength}
              onStrengthChange={setBrushStrength}
              falloff={sculptFalloff}
              onFalloffChange={setSculptFalloff}
              symmetry={sculptSymmetry}
              onSymmetryChange={setSculptSymmetry}
              invert={sculptInvert}
              onInvertChange={setSculptInvert}
              pressureEnabled={sculptPressure}
              onPressureChange={setSculptPressure}
              canUndo={history.past.length > 0}
              canRedo={history.future.length > 0}
              onUndo={undo}
              onRedo={redo}
              onSubdivideForSculpt={() => {
                if (!selected) return;
                rememberScene();
                setScene((sc) => ({
                  ...sc,
                  parts: sc.parts.map((pt) => (pt.id === selected.id ? subdivideMesh(pt) : pt)),
                }));
                setStatus('Subdivided mesh for higher sculpting density.');
              }}
            />
          )}

          {/* Phase 14 Import & Export */}
          <ImportExportPanel
            parts={scene.parts}
            selected={selected}
            sceneTitle={scene.title}
            animClip={animClip}
            onImportParts={(imported, summary) => {
              setScene((sc) => ({ ...sc, parts: [...sc.parts, ...imported] }));
              if (imported[0]) setSelectedId(imported[0].id);
              setStatus(summary);
            }}
            onStatus={setStatus}
          />

          {/* Phase 13 Animation Workspace */}
          <AnimationPanel
            clip={animClip}
            currentFrame={currentFrame}
            isPlaying={isPlaying}
            selected={selected}
            parts={scene.parts}
            onClipChange={(next) => setAnimClip(next)}
            onFrameChange={(f) => {
              setIsPlaying(false);
              applyAnimationFrame(f);
            }}
            onTogglePlay={() => {
              if (animClip.keyframes.length === 0) {
                setStatus('Add at least one keyframe before playing.');
                return;
              }
              setIsPlaying((p) => !p);
            }}
            onStop={() => {
              setIsPlaying(false);
              applyAnimationFrame(0);
            }}
            onExportAnimatedGLB={exportAnimatedGLB}
            onStatus={setStatus}
          />

          {/* Phase 12 Advanced Scene Editor */}
          <SceneEditorPanel
            viewportPreset={viewportPreset}
            onViewportPreset={(vp) => { setViewportPreset(vp); setStatus(`Viewport switched to ${vp} view.`); }}
            transformTool={transformTool}
            onTransformTool={(t) => { setTransformTool(t); setStatus(`Transform tool: ${t}.`); }}
            transformSpace={transformSpace}
            onTransformSpace={(sp) => { setTransformSpace(sp); setStatus(`Transform space: ${sp}.`); }}
            cameras={cameras}
            activeCameraId={activeCameraId}
            onActiveCameraChange={setActiveCameraId}
            onCamerasChange={setCameras}
            lights={lights}
            onLightsChange={setLights}
            collections={collections}
            onCollectionsChange={setCollections}
            parts={scene.parts}
            selected={selected}
            onUpdatePart={(updated) => {
              setScene((sc) => ({ ...sc, parts: sc.parts.map((pt) => (pt.id === updated.id ? updated : pt)) }));
            }}
            onStatus={setStatus}
          />

          {/* Phase 11 AI Generation & Refinement Panel */}
          <Phase11AIPanel
            apiBase={API}
            apiKey={key}
            sceneParts={scene.parts}
            onNeedKey={() => { setSettings(true); setStatus('Add your Gemini API key in Settings.'); }}
            onSceneBuilt={(title, description, parts, note) => {
              rememberScene();
              setScene({ title, description, parts });
              setSelectedId(parts[0]?.id ?? null);
              setSecondaryId(parts[1]?.id ?? null);
              clearSubSelection();
              setStatus(note);
            }}
            onPartsRefined={(parts, note) => {
              rememberScene();
              setScene((sc) => ({ ...sc, parts }));
              clearSubSelection();
              setStatus(note);
            }}
            onStatus={setStatus}
          />

          {/* Phase 10 Material & Texture Studio */}
          <MaterialPanel
            selected={selected}
            onUpdatePart={(updated) => {
              setScene((sc) => ({
                ...sc,
                parts: sc.parts.map((pt) => (pt.id === updated.id ? updated : pt)),
              }));
            }}
            onOpenPainter={() => {
              if (!selected) { setStatus('Select an object first.'); return; }
              setShowTexturePainter(true);
            }}
            onStatus={setStatus}
          />

          {/* Phase 9 Remeshing & Retopology Panel */}
          <Phase9Panel
            selected={selected}
            onUpdatePart={(label, updated) => {
              rememberScene();
              setScene((sc) => ({
                ...sc,
                parts: sc.parts.map((pt) => (pt.id === updated.id ? updated : pt)),
              }));
              clearSubSelection();
              setStatus(`${label} applied.`);
            }}
            onAddPart={(label, part) => {
              rememberScene();
              setScene((sc) => ({ ...sc, parts: [...sc.parts, part] }));
              setSelectedId(part.id);
              clearSubSelection();
              setStatus(`${label}: added '${part.name}'.`);
            }}
            onPreviewGeometry={setPreviewGeometry}
            onStatus={setStatus}
          />

          {/* Phase 7 Advanced Mesh Modelling Panel */}
          <Phase7Panel
            selected={selected}
            secondary={secondary}
            selectedFaces={selectedFacesMulti}
            selectedVertices={selectedVertsMulti}
            selectedEdges={selectedEdgeSet}
            showNormals={showNormals}
            onToggleNormals={setShowNormals}
            onUpdatePart={(label, updated) => {
              rememberScene();
              setScene((sc) => ({
                ...sc,
                parts: sc.parts.map((pt) => (pt.id === updated.id ? updated : pt)),
              }));
              clearSubSelection();
              setStatus(`${label} applied.`);
            }}
            onReplaceWithTwo={(label, remaining, separated) => {
              rememberScene();
              setScene((sc) => ({
                ...sc,
                parts: [...sc.parts.map((pt) => (pt.id === remaining.id ? remaining : pt)), separated],
              }));
              setSelectedId(separated.id);
              clearSubSelection();
              setStatus(`${label}: created '${separated.name}'.`);
            }}
            onJoinSelected={(label, merged, removeId) => {
              rememberScene();
              setScene((sc) => ({
                ...sc,
                parts: sc.parts
                  .filter((pt) => pt.id !== removeId)
                  .map((pt) => (pt.id === merged.id ? merged : pt)),
              }));
              setSecondaryId(null);
              clearSubSelection();
              setStatus(`${label} complete.`);
            }}
            onPreviewGeometry={setPreviewGeometry}
            onStatus={setStatus}
          />

          {/* Phase 6 Boolean CSG Panel */}
          <div className="panel boolean-panel">
            <div className="subhead">
              <span className="sub-icon">
                <Combine size={14} /> BOOLEAN MODELLING (APEX CSG)
              </span>
              <span>PHASE 6 · NATIVE BSP</span>
            </div>
            <div className="bool-grid">
              <div className="bool-card">
                <label>PRIMARY OBJECT (TARGET)</label>
                <select
                  value={selectedId ?? ''}
                  onChange={(e) => setSelectedId(e.target.value || null)}
                >
                  <option value="">— Select primary —</option>
                  {scene.parts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.primitive})
                    </option>
                  ))}
                </select>
                {selected && selectedStats && selectedValidation && (
                  <small className="bool-info">
                    {selectedStats.vertices} verts · {selectedStats.triangles} tris ·{' '}
                    {selectedValidation.nonManifoldEdges === 0 ? 'Manifold' : `${selectedValidation.nonManifoldEdges} non-manifold`}
                  </small>
                )}
              </div>
              <div className="bool-card">
                <label>SECONDARY OBJECT (CUTTER / TOOL)</label>
                <select
                  value={secondaryId ?? ''}
                  onChange={(e) => setSecondaryId(e.target.value || null)}
                >
                  <option value="">— Select secondary —</option>
                  {scene.parts
                    .filter((p) => p.id !== selectedId)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.primitive})
                      </option>
                    ))}
                </select>
                {secondary && secondaryStats && secondaryValidation && (
                  <small className="bool-info">
                    {secondaryStats.vertices} verts · {secondaryStats.triangles} tris ·{' '}
                    {secondaryValidation.nonManifoldEdges === 0 ? 'Manifold' : `${secondaryValidation.nonManifoldEdges} non-manifold`}
                  </small>
                )}
              </div>
              <div className="bool-actions">
                <div className="bool-ops">
                  {(['union', 'difference', 'intersection'] as BooleanOperation[]).map((op) => (
                    <button
                      key={op}
                      className={boolOp === op ? 'tool-active' : ''}
                      onClick={() => setBoolOp(op)}
                    >
                      {op[0].toUpperCase() + op.slice(1)}
                    </button>
                  ))}
                </div>
                <label className="wire-toggle">
                  <input
                    type="checkbox"
                    checked={keepSecondary}
                    onChange={(e) => setKeepSecondary(e.target.checked)}
                  />
                  Keep secondary object (non-destructive)
                </label>
                <button
                  className="generate bool-run"
                  disabled={!selected || !secondary || selected.id === secondary.id}
                  onClick={executeBoolean}
                >
                  <Combine size={15} /> Apply Boolean {boolOp[0].toUpperCase() + boolOp.slice(1)}
                </button>
              </div>
            </div>
          </div>

          <div className="editor-row">
            <section className="panel object-panel">
              <div className="subhead">
                SCENE HIERARCHY <span>{scene.parts.length} OBJECTS</span>
              </div>
              <div className="object-list">
                {scene.parts.map((p) => (
                  <div
                    key={p.id}
                    className={
                      p.id === selectedId
                        ? 'object active-object'
                        : p.id === secondaryId
                          ? 'object secondary-object'
                          : 'object'
                    }
                    onClick={() => setSelectedId(p.id)}
                  >
                    <Box size={14} />
                    <span>{p.name}</span>
                    <small>{p.primitive}</small>
                    <button
                      className="vis-btn"
                      title={p.visible === false ? 'Show' : 'Hide'}
                      onClick={(e) => {
                        e.stopPropagation();
                        setScene((s) => ({
                          ...s,
                          parts: s.parts.map((x) =>
                            x.id === p.id ? { ...x, visible: !(x.visible ?? true) } : x,
                          ),
                        }));
                      }}
                    >
                      {p.visible === false ? <EyeOff size={12} /> : <Eye size={12} />}
                    </button>
                  </div>
                ))}
                {scene.parts.length === 0 && (
                  <p className="empty">No objects. Add a mesh to begin.</p>
                )}
              </div>
            </section>
            <section className="panel inspector">
              <div className="subhead">
                OBJECT INSPECTOR <span>{selected ? 'SELECTED' : 'NO SELECTION'}</span>
              </div>
              {selected ? (
                <>
                  <div className="inspector-actions">
                    <button onClick={duplicate}>
                      <Copy size={13} /> Duplicate
                    </button>
                    <button onClick={() => setShowUVEditor(true)}>
                      <Grid3X3 size={13} /> UV Editor
                    </button>
                    <button onClick={remove}>
                      <Trash2 size={13} /> Delete
                    </button>
                  </div>
                  <label>OBJECT NAME</label>
                  <input
                    className="name-input"
                    value={selected.name}
                    onChange={(e) => updateSelected('name', e.target.value)}
                  />
                  <label>POSITION</label>
                  <VectorEditor
                    value={selected.position}
                    onChange={(v) => updateSelected('position', v)}
                  />
                  <label>ROTATION (RAD)</label>
                  <VectorEditor
                    value={selected.rotation ?? [0, 0, 0]}
                    onChange={(v) => updateSelected('rotation', v)}
                  />
                  <label>SCALE</label>
                  <VectorEditor
                    value={selected.scale}
                    onChange={(v) => updateSelected('scale', v)}
                    min={0.05}
                  />
                  <label>BASE COLOR</label>
                  <div className="color-row">
                    <input
                      type="color"
                      value={selected.color}
                      onChange={(e) => updateSelected('color', e.target.value)}
                    />
                    <code>{selected.color.toUpperCase()}</code>
                  </div>
                  <label>MATERIAL · ROUGHNESS</label>
                  <input
                    className="material-range"
                    type="range"
                    min="0"
                    max="1"
                    step="0.01"
                    value={selected.roughness ?? 0.55}
                    onChange={(e) => updateSelected('roughness', Number(e.target.value))}
                  />
                  <label>MATERIAL · METALNESS</label>
                  <input
                    className="material-range"
                    type="range"
                    min="0"
                    max="1"
                    step="0.01"
                    value={selected.metalness ?? 0.12}
                    onChange={(e) => updateSelected('metalness', Number(e.target.value))}
                  />
                  <label>MATERIAL · OPACITY</label>
                  <input
                    className="material-range"
                    type="range"
                    min="0.1"
                    max="1"
                    step="0.01"
                    value={selected.opacity ?? 1}
                    onChange={(e) => updateSelected('opacity', Number(e.target.value))}
                  />
                  <label className="wire-toggle">
                    <input
                      type="checkbox"
                      checked={selected.wireframe ?? false}
                      onChange={(e) => updateSelected('wireframe', e.target.checked)}
                    />
                    Wireframe display
                  </label>
                </>
              ) : (
                <p className="empty">
                  Select an object in the viewport or hierarchy to edit its properties.
                </p>
              )}
            </section>
          </div>
          <div className="tips">
            <article>
              <MousePointer2 />
              <div>
                <b>Persistent WebGL viewport</b>
                <p>
                  Switching between Object, Vertex, Face, and Edge modes preserves camera state and
                  renders live edge loops &amp; rings in electric yellow.
                </p>
              </div>
            </article>
            <article>
              <Layers3 />
              <div>
                <b>Independent APEX Geometry Core</b>
                <p>
                  Native BSP Boolean CSG, UV projection/packing/overlap detection, and real Loop Cut
                  topology updates run locally in TypeScript.
                </p>
              </div>
            </article>
          </div>
        </section>
      </main>
      <footer>
        © 2026 APEX 3D STUDIO <span>APEX GEOMETRY CORE · PHASE 14</span>
      </footer>
      {showUVEditor && selected && (
        <UVEditor
          part={selected}
          onApply={applyUVUpdate}
          onClose={() => setShowUVEditor(false)}
        />
      )}
      {showTexturePainter && selected && (
        <TexturePaintModal
          objectName={selected.name}
          initialDataUrl={selected.textures?.map?.dataUrl}
          onApply={(dataUrl) => {
            rememberScene();
            setScene((sc) => ({
              ...sc,
              parts: sc.parts.map((pt) =>
                pt.id === selected.id
                  ? {
                      ...pt,
                      textures: {
                        ...(pt.textures ?? {}),
                        map: {
                          dataUrl,
                          name: `${selected.name}_painted.png`,
                          repeat: [1, 1],
                          offset: [0, 0],
                          rotationDeg: 0,
                          filtering: 'linear',
                        },
                      },
                    }
                  : pt,
              ),
            }));
            setStatus('Painted texture applied to Base Color map.');
          }}
          onClose={() => setShowTexturePainter(false)}
        />
      )}
      {settings && (
        <div className="overlay" onClick={() => setSettings(false)}>
          <section className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <small>USER PREFERENCES</small>
                <h2>AI Configuration</h2>
              </div>
              <button className="icon" onClick={() => setSettings(false)}>
                <X />
              </button>
            </div>
            <label>AI PROVIDER</label>
            <div className="provider">
              Google Gemini <small>BYOK · YOUR KEY</small>
            </div>
            <label>GEMINI API KEY</label>
            <input
              type="password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="Paste your Gemini API key"
            />
            <p>
              This preview keeps your key in page memory only. It is not saved to local storage or
              a database. Use HTTPS in deployment.
            </p>
            <div className="modal-actions">
              <button
                onClick={() => {
                  setKey('');
                  setStatus('API key cleared from this page.');
                }}
              >
                Clear key
              </button>
              <button
                className="save"
                onClick={() => {
                  setSettings(false);
                  setStatus(key ? 'API key ready for this session.' : 'No API key configured.');
                }}
              >
                Save for this session
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function VectorEditor({
  value,
  onChange,
  min = -100,
}: {
  value: [number, number, number];
  onChange: (v: [number, number, number]) => void;
  min?: number;
}) {
  return (
    <div className="vector-editor">
      {(['X', 'Y', 'Z'] as const).map((axis, i) => (
        <label key={axis}>
          <span>{axis}</span>
          <input
            type="number"
            step="0.1"
            min={min}
            max="100"
            value={Number(value[i].toFixed(2))}
            onChange={(e) => {
              const next = [...value] as [number, number, number];
              next[i] = Math.max(min, Math.min(100, Number(e.target.value) || 0));
              onChange(next);
            }}
          />
        </label>
      ))}
    </div>
  );
}
