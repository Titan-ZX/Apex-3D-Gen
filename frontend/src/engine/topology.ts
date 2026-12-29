import * as THREE from 'three';
import {
  createGeometry,
  extractGeometryData,
  type GeometryData,
  type MeshPart,
} from './geometry';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type { GeometryData };

function readGeometry(part: MeshPart): GeometryData {
  return extractGeometryData(part);
}

export function geometryToData(geometry: THREE.BufferGeometry): GeometryData {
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
  if (source !== geometry) source.dispose();
  return { positions, indices, uvs };
}

function makePart(part: MeshPart, data: GeometryData): MeshPart {
  return { ...part, geometryData: data };
}

export function subdivideMesh(part: MeshPart): MeshPart {
  const { positions, indices, uvs } = readGeometry(part);
  const out = [...positions];
  const outUVs = uvs ? [...uvs] : undefined;
  const next: number[] = [];
  const midpoint = new Map<string, number>();
  const mid = (a: number, b: number) => {
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    const cached = midpoint.get(key);
    if (cached !== undefined) return cached;
    const i = out.length / 3;
    for (let axis = 0; axis < 3; axis++) {
      out.push((positions[a * 3 + axis] + positions[b * 3 + axis]) / 2);
    }
    if (outUVs && uvs) {
      outUVs.push((uvs[a * 2] + uvs[b * 2]) / 2, (uvs[a * 2 + 1] + uvs[b * 2 + 1]) / 2);
    }
    midpoint.set(key, i);
    return i;
  };
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i],
      b = indices[i + 1],
      c = indices[i + 2];
    const ab = mid(a, b),
      bc = mid(b, c),
      ca = mid(c, a);
    next.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  return makePart(part, { positions: out, indices: next, uvs: outUVs });
}

export function extrudeTriangle(
  part: MeshPart,
  faceIndex: number,
  distance = 0.35,
): MeshPart {
  const { positions, indices, uvs } = readGeometry(part);
  const offset = faceIndex * 3;
  if (offset < 0 || offset + 2 >= indices.length) {
    throw new Error('Select a valid face first.');
  }
  const a = indices[offset],
    b = indices[offset + 1],
    c = indices[offset + 2];
  const point = (i: number) =>
    new THREE.Vector3(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
  const va = point(a),
    vb = point(b),
    vc = point(c);
  const normal = vb.clone().sub(va).cross(vc.clone().sub(va)).normalize();
  const out = [...positions];
  const outUVs = uvs ? [...uvs] : undefined;
  const cap: number[] = [];
  const origIds = [a, b, c];
  [va, vb, vc].forEach((v, idx) => {
    const n = v.clone().addScaledVector(normal, distance);
    cap.push(out.length / 3);
    out.push(n.x, n.y, n.z);
    if (outUVs && uvs) {
      const oi = origIds[idx];
      outUVs.push(uvs[oi * 2], uvs[oi * 2 + 1]);
    }
  });
  // Remove original base triangle so extrusion doesn't leave an internal non-manifold face.
  const next = [...indices];
  next.splice(offset, 3);
  const [aa, bb, cc] = cap;
  next.push(
    aa, bb, cc,
    a, b, bb, a, bb, aa,
    b, c, cc, b, cc, bb,
    c, a, aa, c, aa, cc,
  );
  return makePart(part, { positions: out, indices: next, uvs: outUVs });
}

export function insetTriangle(
  part: MeshPart,
  faceIndex: number,
  amount = 0.18,
): MeshPart {
  const { positions, indices, uvs } = readGeometry(part);
  const offset = faceIndex * 3;
  if (offset < 0 || offset + 2 >= indices.length) {
    throw new Error('Select a valid face first.');
  }
  const a = indices[offset],
    b = indices[offset + 1],
    c = indices[offset + 2];
  const point = (i: number) =>
    new THREE.Vector3(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
  const va = point(a),
    vb = point(b),
    vc = point(c);
  const center = va.clone().add(vb).add(vc).multiplyScalar(1 / 3);
  const clamped = THREE.MathUtils.clamp(amount, 0.02, 0.8);
  const out = [...positions];
  const outUVs = uvs ? [...uvs] : undefined;
  const inner: number[] = [];
  const origIds = [a, b, c];
  let centerU = 0;
  let centerV = 0;
  if (uvs) {
    centerU = (uvs[a * 2] + uvs[b * 2] + uvs[c * 2]) / 3;
    centerV = (uvs[a * 2 + 1] + uvs[b * 2 + 1] + uvs[c * 2 + 1]) / 3;
  }
  [va, vb, vc].forEach((v, idx) => {
    const n = v.clone().lerp(center, clamped);
    inner.push(out.length / 3);
    out.push(n.x, n.y, n.z);
    if (outUVs && uvs) {
      const oi = origIds[idx];
      outUVs.push(
        uvs[oi * 2] + (centerU - uvs[oi * 2]) * clamped,
        uvs[oi * 2 + 1] + (centerV - uvs[oi * 2 + 1]) * clamped,
      );
    }
  });
  const next = [...indices];
  next.splice(offset, 3);
  const [ia, ib, ic] = inner;
  next.push(
    a, b, ib, a, ib, ia,
    b, c, ic, b, ic, ib,
    c, a, ia, c, ia, ic,
    ia, ib, ic,
  );
  return makePart(part, { positions: out, indices: next, uvs: outUVs });
}

export function smoothMesh(part: MeshPart): MeshPart {
  const data = readGeometry(part);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3));
  g.setIndex(data.indices);
  g.computeVertexNormals();
  const nAttr = g.getAttribute('normal');
  const normals: number[] = [];
  for (let i = 0; i < nAttr.count; i++) {
    normals.push(nAttr.getX(i), nAttr.getY(i), nAttr.getZ(i));
  }
  g.dispose();
  return makePart(part, { ...data, normals });
}

export function bevelMesh(part: MeshPart, radius = 0.08, segments = 3): MeshPart {
  const width = Math.max(0.1, part.scale[0]);
  const height = Math.max(0.1, part.scale[1]);
  const depth = Math.max(0.1, part.scale[2]);
  const r = Math.min(radius, width / 3, height / 3, depth / 3);
  const g = new RoundedBoxGeometry(width, height, depth, segments, r);
  const result = geometryToData(g);
  g.dispose();
  return { ...part, primitive: 'box', scale: [1, 1, 1], geometryData: result };
}

export function moveVertex(
  part: MeshPart,
  vertexIndex: number,
  axis: 0 | 1 | 2,
  value: number,
): MeshPart {
  const data = readGeometry(part);
  if (vertexIndex < 0 || vertexIndex * 3 + 2 >= data.positions.length) {
    throw new Error('Vertex selection is no longer valid.');
  }
  data.positions[vertexIndex * 3 + axis] = THREE.MathUtils.clamp(value, -100, 100);
  data.normals = undefined;
  return makePart(part, data);
}

/** Local sculpt brush: moves nearby vertices with a smooth radial falloff. */
export function sculptVertex(
  part: MeshPart,
  vertexIndex: number,
  mode: 'inflate' | 'smooth',
  radius = 0.8,
  strength = 0.25,
): MeshPart {
  const data = readGeometry(part);
  const count = data.positions.length / 3;
  if (vertexIndex < 0 || vertexIndex >= count) {
    throw new Error('Select a valid vertex first.');
  }
  const center = new THREE.Vector3(
    data.positions[vertexIndex * 3],
    data.positions[vertexIndex * 3 + 1],
    data.positions[vertexIndex * 3 + 2],
  );
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3));
  geom.setIndex(data.indices);
  geom.computeVertexNormals();
  const normals = geom.getAttribute('normal');
  const r = THREE.MathUtils.clamp(radius, 0.05, 10);
  const s = THREE.MathUtils.clamp(strength, 0.01, 1);
  const sums = Array.from({ length: count }, () => new THREE.Vector3());
  const neighbors = new Array<number>(count).fill(0);
  for (let i = 0; i < data.indices.length; i += 3) {
    const tri = [data.indices[i], data.indices[i + 1], data.indices[i + 2]];
    for (const a of tri) {
      for (const b of tri) {
        if (a !== b) {
          sums[a].add(
            new THREE.Vector3(
              data.positions[b * 3],
              data.positions[b * 3 + 1],
              data.positions[b * 3 + 2],
            ),
          );
          neighbors[a]++;
        }
      }
    }
  }
  for (let i = 0; i < count; i++) {
    const v = new THREE.Vector3(
      data.positions[i * 3],
      data.positions[i * 3 + 1],
      data.positions[i * 3 + 2],
    );
    const d = v.distanceTo(center);
    if (d > r) continue;
    const falloff = Math.pow(1 - d / r, 2) * s;
    if (mode === 'inflate') {
      const n = new THREE.Vector3(normals.getX(i), normals.getY(i), normals.getZ(i));
      v.addScaledVector(n, falloff);
    } else if (neighbors[i]) {
      const avg = sums[i].clone().multiplyScalar(1 / neighbors[i]);
      v.lerp(avg, falloff);
    }
    data.positions[i * 3] = v.x;
    data.positions[i * 3 + 1] = v.y;
    data.positions[i * 3 + 2] = v.z;
  }
  geom.dispose();
  data.normals = undefined;
  return makePart(part, data);
}

/** Mirror custom mesh across its local X axis without flipping the original half. */
export function mirrorMeshX(part: MeshPart): MeshPart {
  const data = readGeometry(part);
  const original = [...data.positions];
  const n = original.length;
  const mirroredPositions: number[] = [];
  for (let i = 0; i < n; i += 3) {
    mirroredPositions.push(-original[i], original[i + 1], original[i + 2]);
  }
  const mirroredIndices = [...data.indices];
  for (let i = 0; i < mirroredIndices.length; i += 3) {
    const t = mirroredIndices[i + 1];
    mirroredIndices[i + 1] = mirroredIndices[i + 2];
    mirroredIndices[i + 2] = t;
  }
  const vertOffset = n / 3;
  const uvs = data.uvs ? [...data.uvs, ...data.uvs] : undefined;
  return makePart(part, {
    positions: [...original, ...mirroredPositions],
    indices: [...data.indices, ...mirroredIndices.map((x) => x + vertOffset)],
    uvs,
  });
}

/** Weld vertices within a small local-space threshold. */
export function mergeVertices(part: MeshPart, tolerance = 0.001): MeshPart {
  const data = readGeometry(part);
  const map = new Map<string, number>();
  const positions: number[] = [];
  const uvs: number[] | undefined = data.uvs ? [] : undefined;
  const remap: number[] = [];
  for (let i = 0; i < data.positions.length; i += 3) {
    const x = data.positions[i],
      y = data.positions[i + 1],
      z = data.positions[i + 2];
    const key = [x, y, z].map((v) => Math.round(v / tolerance)).join(':');
    let idx = map.get(key);
    if (idx === undefined) {
      idx = positions.length / 3;
      map.set(key, idx);
      positions.push(x, y, z);
      if (uvs && data.uvs) {
        const vi = i / 3;
        uvs.push(data.uvs[vi * 2], data.uvs[vi * 2 + 1]);
      }
    }
    remap.push(idx);
  }
  const indices: number[] = [];
  for (let i = 0; i < data.indices.length; i += 3) {
    const a = remap[data.indices[i]],
      b = remap[data.indices[i + 1]],
      c = remap[data.indices[i + 2]];
    if (a !== b && b !== c && c !== a) indices.push(a, b, c);
  }
  return makePart(part, { positions, indices, uvs });
}

/** Reverse triangle winding while preserving vertex coordinates. */
export function flipNormals(part: MeshPart): MeshPart {
  const data = readGeometry(part);
  const indices = [...data.indices];
  for (let i = 0; i < indices.length; i += 3) {
    const t = indices[i + 1];
    indices[i + 1] = indices[i + 2];
    indices[i + 2] = t;
  }
  return makePart(part, { ...data, indices, normals: undefined });
}
