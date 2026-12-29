import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import {
  createMesh,
  disposeObject,
  extractGeometryData,
  newPart,
  type MeshPart,
} from './geometry';
import { buildThreeAnimationClip, type AnimationClip } from './animation';

export type ImportFormat = 'glb' | 'gltf' | 'obj' | 'stl' | 'fbx';
export type ExportFormat = 'glb' | 'gltf' | 'obj' | 'stl';

export interface ImportResult {
  format: ImportFormat;
  parts: MeshPart[];
  warnings: string[];
}

export interface ExportOptions {
  format: ExportFormat;
  filename: string;
  onlyVisible: boolean;
  selectedOnly: boolean;
  selectedId: string | null;
  includeAnimations: boolean;
}

export function detectImportFormat(filename: string): ImportFormat | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.glb')) return 'glb';
  if (lower.endsWith('.gltf')) return 'gltf';
  if (lower.endsWith('.obj')) return 'obj';
  if (lower.endsWith('.stl')) return 'stl';
  if (lower.endsWith('.fbx')) return 'fbx';
  return null;
}

function meshToPart(mesh: THREE.Mesh, fallbackName: string, index: number): MeshPart | null {
  const geom = mesh.geometry?.clone();
  if (!geom || !geom.attributes?.position || geom.attributes.position.count < 3) {
    geom?.dispose();
    return null;
  }

  mesh.updateWorldMatrix(true, false);
  geom.applyMatrix4(mesh.matrixWorld);
  if (!geom.attributes.normal) {
    geom.computeVertexNormals();
  }

  const data = extractGeometryData(geom);
  geom.dispose();

  if (data.positions.length < 9 || data.indices.length < 3) {
    return null;
  }

  let color = '#9b72ff';
  let metalness = 0.15;
  let roughness = 0.45;
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  if (mat && 'color' in mat && (mat as THREE.MeshStandardMaterial).color) {
    color = '#' + (mat as THREE.MeshStandardMaterial).color.getHexString();
  }
  if (mat && 'metalness' in mat && typeof (mat as THREE.MeshStandardMaterial).metalness === 'number') {
    metalness = (mat as THREE.MeshStandardMaterial).metalness;
  }
  if (mat && 'roughness' in mat && typeof (mat as THREE.MeshStandardMaterial).roughness === 'number') {
    roughness = (mat as THREE.MeshStandardMaterial).roughness;
  }

  const part = newPart('custom', mesh.name?.trim() || `${fallbackName}_${index + 1}`);
  part.geometry = data;
  part.color = color;
  part.metalness = metalness;
  part.roughness = roughness;
  part.position = [0, 0, 0];
  part.rotation = [0, 0, 0];
  part.scale = [1, 1, 1];
  return part;
}

export function object3DToMeshParts(root: THREE.Object3D, baseName: string): {
  parts: MeshPart[];
  warnings: string[];
} {
  const warnings: string[] = [];
  const parts: MeshPart[] = [];
  root.updateMatrixWorld(true);

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const part = meshToPart(obj, baseName, parts.length);
      if (part) {
        parts.push(part);
      } else {
        warnings.push(`Skipped invalid or empty mesh "${obj.name || 'unnamed'}".`);
      }
    }
  });

  if (parts.length === 0) {
    warnings.push('No valid triangle meshes were found in this file.');
  }

  return { parts, warnings };
}

export async function importModelFile(file: File): Promise<ImportResult> {
  const format = detectImportFormat(file.name);
  if (!format) {
    throw new Error('Unsupported file extension. Use .glb, .gltf, .obj, .stl, or .fbx.');
  }

  const baseName = file.name.replace(/\.[^.]+$/, '') || 'Imported';
  const warnings: string[] = [];
  const buffer = await file.arrayBuffer();

  if (format === 'glb' || format === 'gltf') {
    const loader = new GLTFLoader();
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.parse(buffer, '', (res) => resolve(res), (err) => reject(err));
    });
    const converted = object3DToMeshParts(gltf.scene, baseName);
    gltf.scene.traverse(disposeObject);
    return { format, parts: converted.parts, warnings: [...warnings, ...converted.warnings] };
  }

  if (format === 'obj') {
    const text = new TextDecoder().decode(buffer);
    const group = new OBJLoader().parse(text);
    const converted = object3DToMeshParts(group, baseName);
    group.traverse(disposeObject);
    return { format, parts: converted.parts, warnings: [...warnings, ...converted.warnings] };
  }

  if (format === 'stl') {
    const geometry = new STLLoader().parse(buffer);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x9b72ff }));
    mesh.name = baseName;
    const converted = object3DToMeshParts(mesh, baseName);
    geometry.dispose();
    if (mesh.material instanceof THREE.Material) mesh.material.dispose();
    return { format, parts: converted.parts, warnings: [...warnings, ...converted.warnings] };
  }

  // FBX (best-effort via Three.js FBXLoader)
  warnings.push('FBX import is best-effort; proprietary rigs, shaders, or animations may be skipped.');
  const group = new FBXLoader().parse(buffer, '');
  const converted = object3DToMeshParts(group, baseName);
  group.traverse(disposeObject);
  return { format, parts: converted.parts, warnings: [...warnings, ...converted.warnings] };
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export async function exportScene(
  parts: MeshPart[],
  clip: AnimationClip | null,
  options: ExportOptions,
): Promise<{ filename: string; meshCount: number; trackCount: number }> {
  const filtered = parts.filter((p) => {
    if (options.selectedOnly && options.selectedId && p.id !== options.selectedId) return false;
    if (options.onlyVisible && p.visible === false) return false;
    return true;
  });

  if (filtered.length === 0) {
    throw new Error('No objects match the current export filter.');
  }

  const group = new THREE.Group();
  filtered.forEach((p) => {
    const mesh = createMesh(p);
    mesh.name = p.name || p.id;
    group.add(mesh);
  });

  const safeBase = (options.filename || 'apex-model').replace(/[^a-z0-9-_]/gi, '_') || 'apex-model';
  let trackCount = 0;

  try {
    if (options.format === 'glb' || options.format === 'gltf') {
      const exportOpts: Record<string, unknown> = { binary: options.format === 'glb' };
      if (options.includeAnimations && clip && clip.keyframes.length > 0) {
        const threeClip = buildThreeAnimationClip(filtered, clip);
        if (threeClip) {
          exportOpts.animations = [threeClip];
          trackCount = threeClip.tracks.length;
        }
      }
      const data = await new GLTFExporter().parseAsync(group, exportOpts);
      if (options.format === 'glb') {
        const fname = `${safeBase}.glb`;
        triggerDownload(new Blob([data as ArrayBuffer], { type: 'model/gltf-binary' }), fname);
        return { filename: fname, meshCount: filtered.length, trackCount };
      } else {
        const fname = `${safeBase}.gltf`;
        const json = JSON.stringify(data, null, 2);
        triggerDownload(new Blob([json], { type: 'model/gltf+json' }), fname);
        return { filename: fname, meshCount: filtered.length, trackCount };
      }
    }

    if (options.format === 'obj') {
      const objText = new OBJExporter().parse(group);
      const fname = `${safeBase}.obj`;
      triggerDownload(new Blob([objText], { type: 'text/plain;charset=utf-8' }), fname);
      return { filename: fname, meshCount: filtered.length, trackCount: 0 };
    }

    // STL binary
    const stlData = new STLExporter().parse(group, { binary: true });
    const fname = `${safeBase}.stl`;
    triggerDownload(new Blob([stlData], { type: 'application/octet-stream' }), fname);
    return { filename: fname, meshCount: filtered.length, trackCount: 0 };
  } finally {
    group.traverse(disposeObject);
  }
}
