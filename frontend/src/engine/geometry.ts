import type { PBRMaterialConfig, TextureConfig, TextureSlot } from './materials';
import * as THREE from 'three';

export type Primitive =
  | 'box'
  | 'sphere'
  | 'cylinder'
  | 'cone'
  | 'torus'
  | 'plane'
  | 'capsule'
  | 'icosphere'
  | 'rock'
  | 'pyramid';

export type GeometryData = {
  positions: number[];
  indices: number[];
  uvs?: number[];
  normals?: number[];
  materialGroups?: { start: number; count: number; color: string; roughness?: number; metalness?: number }[];
};

export type MeshPart = {
  geometryData?: GeometryData;
  id: string;
  primitive: Primitive;
  name: string;
  position: [number, number, number];
  rotation?: [number, number, number];
  scale: [number, number, number];
  color: string;
  roughness?: number;
  metalness?: number;
  opacity?: number;
  wireframe?: boolean;
  visible?: boolean;
  pbr?: PBRMaterialConfig;
  textures?: Partial<Record<TextureSlot, TextureConfig>>;
  collectionId?: string;
  parentId?: string;
  locked?: boolean;
};

/** APEX Geometry Core — deterministic parametric mesh construction. */
export function createGeometry(part: MeshPart): THREE.BufferGeometry {
  if (part.geometryData) {
    const custom = new THREE.BufferGeometry();
    custom.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(part.geometryData.positions, 3),
    );
    custom.setIndex(part.geometryData.indices);
    const vertCount = part.geometryData.positions.length / 3;
    if (part.geometryData.uvs && part.geometryData.uvs.length === vertCount * 2) {
      custom.setAttribute(
        'uv',
        new THREE.Float32BufferAttribute(part.geometryData.uvs, 2),
      );
    }
    if (
      part.geometryData.normals &&
      part.geometryData.normals.length === vertCount * 3
    ) {
      custom.setAttribute(
        'normal',
        new THREE.Float32BufferAttribute(part.geometryData.normals, 3),
      );
    } else {
      custom.computeVertexNormals();
    }
    return custom;
  }
  switch (part.primitive) {
    case 'sphere':
      return new THREE.SphereGeometry(0.5, 32, 24);
    case 'cylinder':
      return new THREE.CylinderGeometry(0.5, 0.5, 1, 32);
    case 'cone':
      return new THREE.ConeGeometry(0.5, 1, 32);
    case 'torus':
      return new THREE.TorusGeometry(0.42, 0.13, 16, 48);
    case 'plane':
      return new THREE.PlaneGeometry(1, 1, 1, 1);
    case 'capsule':
      return new THREE.CapsuleGeometry(0.35, 0.65, 8, 20);
    case 'icosphere':
      return new THREE.IcosahedronGeometry(0.5, 2);
    case 'pyramid':
      return new THREE.ConeGeometry(0.62, 1, 4, 1);
    case 'rock': {
      const geometry = new THREE.DodecahedronGeometry(0.58, 2);
      const position = geometry.getAttribute('position');
      for (let i = 0; i < position.count; i++) {
        const factor =
          0.82 + 0.32 * Math.abs(Math.sin(i * 12.9898) * Math.cos(i * 4.1414));
        position.setXYZ(
          i,
          position.getX(i) * factor,
          position.getY(i) * factor,
          position.getZ(i) * factor,
        );
      }
      geometry.computeVertexNormals();
      return geometry;
    }
    default:
      return new THREE.BoxGeometry(1, 1, 1);
  }
}

export function createMesh(part: MeshPart): THREE.Mesh {
  const mesh = new THREE.Mesh(
    createGeometry(part),
    new THREE.MeshPhysicalMaterial({
      color: part.pbr?.color ?? part.color,
      roughness: part.pbr?.roughness ?? part.roughness ?? 0.55,
      metalness: part.pbr?.metalness ?? part.metalness ?? 0.12,
      transparent: (part.pbr?.opacity ?? part.opacity ?? 1) < 1 || (part.pbr?.transmission ?? 0) > 0,
      opacity: part.pbr?.opacity ?? part.opacity ?? 1,
      emissive: new THREE.Color(part.pbr?.emissive ?? '#000000'),
      emissiveIntensity: part.pbr?.emissiveIntensity ?? 0,
      alphaTest: part.pbr?.alphaTest ?? 0,
      transmission: part.pbr?.transmission ?? 0,
      wireframe: part.pbr?.wireframe ?? part.wireframe ?? false,
    }),
  );
  mesh.name = part.name;
  mesh.position.set(...part.position);
  if (part.rotation) {
    mesh.rotation.set(...part.rotation);
  }
  mesh.scale.set(...part.scale);
  mesh.visible = part.visible ?? true;
  mesh.userData.apexPartId = part.id;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function newPart(primitive: Primitive, index: number): MeshPart {
  const labels: Record<Primitive, string> = {
    box: 'Cube',
    sphere: 'Sphere',
    cylinder: 'Cylinder',
    cone: 'Cone',
    torus: 'Torus',
    plane: 'Plane',
    capsule: 'Capsule',
    icosphere: 'Icosphere',
    rock: 'Procedural Rock',
    pyramid: 'Pyramid',
  };
  return {
    id: globalThis.crypto?.randomUUID?.() ?? `apex-${Date.now()}-${index}`,
    primitive,
    name: `${labels[primitive]} ${index + 1}`,
    position: [0, 0.5, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    color: '#9b72ff',
    visible: true,
  };
}

export function disposeObject(object: THREE.Object3D) {
  if (object instanceof THREE.Mesh) {
    object.geometry.dispose();
    const materials = Array.isArray(object.material)
      ? object.material
      : [object.material];
    materials.forEach((material) => material.dispose());
  }
}

export function extractGeometryData(part: MeshPart): GeometryData {
  if (part.geometryData) {
    return {
      positions: [...part.geometryData.positions],
      indices: [...part.geometryData.indices],
      uvs: part.geometryData.uvs ? [...part.geometryData.uvs] : undefined,
      normals: part.geometryData.normals
        ? [...part.geometryData.normals]
        : undefined,
      materialGroups: part.geometryData.materialGroups
        ? part.geometryData.materialGroups.map((g) => ({ ...g }))
        : undefined,
    };
  }
  const geometry = createGeometry(part);
  const source = geometry.index
    ? geometry
    : (() => {
        const g = geometry.clone();
        const count = g.getAttribute('position').count;
        g.setIndex(Array.from({ length: count }, (_, i) => i));
        return g;
      })();
  const p = source.getAttribute('position');
  const positions: number[] = [];
  for (let i = 0; i < p.count; i++) {
    positions.push(p.getX(i), p.getY(i), p.getZ(i));
  }
  const indices = Array.from(source.index!.array as ArrayLike<number>);
  const uvAttr = source.getAttribute('uv');
  const uvs: number[] | undefined = uvAttr
    ? Array.from({ length: uvAttr.count * 2 }, (_, idx) =>
        idx % 2 === 0 ? uvAttr.getX(idx >> 1) : uvAttr.getY(idx >> 1),
      )
    : undefined;
  const nAttr = source.getAttribute('normal');
  const normals: number[] | undefined = nAttr
    ? Array.from({ length: nAttr.count * 3 }, (_, idx) => {
        const v = Math.floor(idx / 3);
        const c = idx % 3;
        return c === 0 ? nAttr.getX(v) : c === 1 ? nAttr.getY(v) : nAttr.getZ(v);
      })
    : undefined;
  if (source !== geometry) source.dispose();
  geometry.dispose();
  return { positions, indices, uvs, normals };
}

export function getMeshStats(part: MeshPart): {
  vertices: number;
  triangles: number;
  hasUVs: boolean;
} {
  const data = extractGeometryData(part);
  return {
    vertices: Math.floor(data.positions.length / 3),
    triangles: Math.floor(data.indices.length / 3),
    hasUVs: Boolean(
      data.uvs && data.uvs.length === Math.floor(data.positions.length / 3) * 2,
    ),
  };
}
