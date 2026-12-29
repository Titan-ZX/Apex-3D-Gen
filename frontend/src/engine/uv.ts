/**
 * APEX Geometry Core — Phase 6 UV System
 *
 * Provides planar, box, cylindrical, and spherical UV projection,
 * UV coordinate editing, UV island detection and separation,
 * scaling/rotation, shelf packing into [0,1]^2, and overlap detection.
 */

export type UVProjectionMode = 'planar-xy' | 'planar-xz' | 'planar-yz' | 'box' | 'cylindrical' | 'spherical';

export interface UVGeometry {
  positions: number[];
  indices: number[];
  uvs: number[];
}

export interface UVIsland {
  id: number;
  triangles: number[];
  vertices: number[];
  minU: number;
  minV: number;
  maxU: number;
  maxV: number;
  width: number;
  height: number;
}

export interface UVOverlapReport {
  overlappingPairs: [number, number][];
  overlappingTriangles: number[];
  checkedPairs: number;
}

function getBounds(positions: number[]) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return {
    minX, minY, minZ, maxX, maxY, maxZ,
    sizeX: Math.max(1e-5, maxX - minX),
    sizeY: Math.max(1e-5, maxY - minY),
    sizeZ: Math.max(1e-5, maxZ - minZ),
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    cz: (minZ + maxZ) / 2,
  };
}

/** Generate UV coordinates using the specified projection mode. */
export function generateUVs(
  positions: number[],
  indices: number[],
  mode: UVProjectionMode,
): number[] {
  const vertCount = Math.floor(positions.length / 3);
  const uvs = new Array<number>(vertCount * 2).fill(0);
  if (vertCount === 0) return uvs;

  const b = getBounds(positions);

  if (mode === 'planar-xy') {
    for (let i = 0; i < vertCount; i++) {
      uvs[i * 2] = (positions[i * 3] - b.minX) / b.sizeX;
      uvs[i * 2 + 1] = (positions[i * 3 + 1] - b.minY) / b.sizeY;
    }
    return uvs;
  }

  if (mode === 'planar-xz') {
    for (let i = 0; i < vertCount; i++) {
      uvs[i * 2] = (positions[i * 3] - b.minX) / b.sizeX;
      uvs[i * 2 + 1] = (positions[i * 3 + 2] - b.minZ) / b.sizeZ;
    }
    return uvs;
  }

  if (mode === 'planar-yz') {
    for (let i = 0; i < vertCount; i++) {
      uvs[i * 2] = (positions[i * 3 + 2] - b.minZ) / b.sizeZ;
      uvs[i * 2 + 1] = (positions[i * 3 + 1] - b.minY) / b.sizeY;
    }
    return uvs;
  }

  if (mode === 'cylindrical') {
    for (let i = 0; i < vertCount; i++) {
      const dx = positions[i * 3] - b.cx;
      const dy = positions[i * 3 + 1] - b.minY;
      const dz = positions[i * 3 + 2] - b.cz;
      const u = (Math.atan2(dx, dz) + Math.PI) / (Math.PI * 2);
      const v = dy / b.sizeY;
      uvs[i * 2] = u;
      uvs[i * 2 + 1] = v;
    }
    return uvs;
  }

  if (mode === 'spherical') {
    for (let i = 0; i < vertCount; i++) {
      const dx = positions[i * 3] - b.cx;
      const dy = positions[i * 3 + 1] - b.cy;
      const dz = positions[i * 3 + 2] - b.cz;
      const len = Math.max(1e-6, Math.sqrt(dx * dx + dy * dy + dz * dz));
      const u = 0.5 + Math.atan2(dx, dz) / (Math.PI * 2);
      const v = 0.5 + Math.asin(Math.max(-1, Math.min(1, dy / len))) / Math.PI;
      uvs[i * 2] = u;
      uvs[i * 2 + 1] = v;
    }
    return uvs;
  }

  // Box (tri-planar) projection using dominant face normal per triangle.
  const triCount = Math.floor(indices.length / 3);
  for (let t = 0; t < triCount; t++) {
    const ia = indices[t * 3];
    const ib = indices[t * 3 + 1];
    const ic = indices[t * 3 + 2];
    const ax = positions[ia * 3], ay = positions[ia * 3 + 1], az = positions[ia * 3 + 2];
    const bx = positions[ib * 3] - ax, by = positions[ib * 3 + 1] - ay, bz = positions[ib * 3 + 2] - az;
    const cx = positions[ic * 3] - ax, cy = positions[ic * 3 + 1] - ay, cz = positions[ic * 3 + 2] - az;
    const nx = Math.abs(by * cz - bz * cy);
    const ny = Math.abs(bz * cx - bx * cz);
    const nz = Math.abs(bx * cy - by * cx);

    for (const vi of [ia, ib, ic]) {
      const x = positions[vi * 3];
      const y = positions[vi * 3 + 1];
      const z = positions[vi * 3 + 2];
      if (nx >= ny && nx >= nz) {
        uvs[vi * 2] = (z - b.minZ) / b.sizeZ;
        uvs[vi * 2 + 1] = (y - b.minY) / b.sizeY;
      } else if (ny >= nx && ny >= nz) {
        uvs[vi * 2] = (x - b.minX) / b.sizeX;
        uvs[vi * 2 + 1] = (z - b.minZ) / b.sizeZ;
      } else {
        uvs[vi * 2] = (x - b.minX) / b.sizeX;
        uvs[vi * 2 + 1] = (y - b.minY) / b.sizeY;
      }
    }
  }
  return uvs;
}

/** Update a single vertex UV coordinate (clamped to reasonable range). */
export function setVertexUV(
  uvs: number[],
  vertexIndex: number,
  u: number,
  v: number,
): number[] {
  const next = [...uvs];
  if (vertexIndex < 0 || vertexIndex * 2 + 1 >= next.length) {
    throw new Error('UV vertex index out of range.');
  }
  next[vertexIndex * 2] = Math.max(-10, Math.min(10, u));
  next[vertexIndex * 2 + 1] = Math.max(-10, Math.min(10, v));
  return next;
}

/** Scale and rotate UVs (in degrees) around their center or a specific vertex list. */
export function transformUVs(
  uvs: number[],
  options: { scaleU?: number; scaleV?: number; rotationDeg?: number; offsetU?: number; offsetV?: number; vertices?: number[] },
): number[] {
  const next = [...uvs];
  const vertCount = Math.floor(next.length / 2);
  const targets = options.vertices ?? Array.from({ length: vertCount }, (_, i) => i);
  if (targets.length === 0) return next;

  let cu = 0, cv = 0;
  for (const vi of targets) {
    cu += next[vi * 2];
    cv += next[vi * 2 + 1];
  }
  cu /= targets.length;
  cv /= targets.length;

  const su = options.scaleU ?? 1;
  const sv = options.scaleV ?? 1;
  const rad = ((options.rotationDeg ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const ou = options.offsetU ?? 0;
  const ov = options.offsetV ?? 0;

  for (const vi of targets) {
    const du = (next[vi * 2] - cu) * su;
    const dv = (next[vi * 2 + 1] - cv) * sv;
    next[vi * 2] = cu + du * cos - dv * sin + ou;
    next[vi * 2 + 1] = cv + du * sin + dv * cos + ov;
  }
  return next;
}

function uvKey(u: number, v: number, tol = 1e-4): string {
  return `${Math.round(u / tol)}:${Math.round(v / tol)}`;
}

/** Detect connected UV islands by grouping triangles sharing UV-space vertices. */
export function detectUVIslands(indices: number[], uvs: number[], tol = 1e-4): UVIsland[] {
  const triCount = Math.floor(indices.length / 3);
  if (triCount === 0) return [];

  const uvToTris = new Map<string, number[]>();
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const vi = indices[t * 3 + k];
      const key = uvKey(uvs[vi * 2] ?? 0, uvs[vi * 2 + 1] ?? 0, tol);
      let list = uvToTris.get(key);
      if (!list) {
        list = [];
        uvToTris.set(key, list);
      }
      list.push(t);
    }
  }

  const visited = new Uint8Array(triCount);
  const islands: UVIsland[] = [];

  for (let start = 0; start < triCount; start++) {
    if (visited[start]) continue;
    const queue = [start];
    visited[start] = 1;
    const triangles: number[] = [];
    const vertSet = new Set<number>();

    let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;

    while (queue.length > 0) {
      const t = queue.pop()!;
      triangles.push(t);
      for (let k = 0; k < 3; k++) {
        const vi = indices[t * 3 + k];
        vertSet.add(vi);
        const u = uvs[vi * 2] ?? 0;
        const v = uvs[vi * 2 + 1] ?? 0;
        if (u < minU) minU = u;
        if (v < minV) minV = v;
        if (u > maxU) maxU = u;
        if (v > maxV) maxV = v;

        const neighbors = uvToTris.get(uvKey(u, v, tol));
        if (neighbors) {
          for (const nt of neighbors) {
            if (!visited[nt]) {
              visited[nt] = 1;
              queue.push(nt);
            }
          }
        }
      }
    }

    islands.push({
      id: islands.length,
      triangles,
      vertices: Array.from(vertSet),
      minU,
      minV,
      maxU,
      maxV,
      width: Math.max(1e-5, maxU - minU),
      height: Math.max(1e-5, maxV - minV),
    });
  }

  return islands;
}

/**
 * Separate UV islands by splitting any vertex shared across multiple islands
 * so each island can move/scale/pack independently.
 */
export function separateUVIslands(
  positions: number[],
  indices: number[],
  uvs: number[],
): UVGeometry {
  const islands = detectUVIslands(indices, uvs);
  if (islands.length <= 1) {
    return { positions: [...positions], indices: [...indices], uvs: [...uvs] };
  }

  const nextPos = [...positions];
  const nextUVs = [...uvs];
  const nextIdx = [...indices];
  const claimedVert = new Set<number>();

  for (const island of islands) {
    const remap = new Map<number, number>();
    for (const t of island.triangles) {
      for (let k = 0; k < 3; k++) {
        const orig = nextIdx[t * 3 + k];
        if (!claimedVert.has(orig)) continue;
        let clone = remap.get(orig);
        if (clone === undefined) {
          clone = nextPos.length / 3;
          nextPos.push(
            positions[orig * 3],
            positions[orig * 3 + 1],
            positions[orig * 3 + 2],
          );
          nextUVs.push(uvs[orig * 2], uvs[orig * 2 + 1]);
          remap.set(orig, clone);
        }
        nextIdx[t * 3 + k] = clone;
      }
    }
    for (const v of island.vertices) {
      claimedVert.add(v);
    }
  }

  return { positions: nextPos, indices: nextIdx, uvs: nextUVs };
}

/** Shelf-pack UV islands neatly into the unit [0, 1] x [0, 1] UV square. */
export function packUVIslands(
  positions: number[],
  indices: number[],
  uvs: number[],
  padding = 0.02,
): { geometry: UVGeometry; islands: UVIsland[] } {
  // Ensure islands don't share vertex indices before packing.
  const separated = separateUVIslands(positions, indices, uvs);
  const islands = detectUVIslands(separated.indices, separated.uvs);
  if (islands.length === 0) {
    return { geometry: separated, islands };
  }

  const pad = Math.max(0, Math.min(0.15, padding));
  // Sort tallest first for better shelf efficiency.
  const sorted = [...islands].sort((a, b) => b.height - a.height);

  // Estimate atlas width from total area.
  let totalArea = 0;
  let maxW = 0;
  for (const isl of sorted) {
    totalArea += (isl.width + pad) * (isl.height + pad);
    if (isl.width + pad > maxW) maxW = isl.width + pad;
  }
  const targetWidth = Math.max(maxW, Math.sqrt(totalArea) * 1.12, 1e-4);

  let cursorX = pad;
  let cursorY = pad;
  let rowHeight = 0;
  let usedW = targetWidth;
  let usedH = 0;

  const placements: { island: UVIsland; x: number; y: number }[] = [];
  for (const isl of sorted) {
    if (cursorX + isl.width + pad > targetWidth && cursorX > pad) {
      cursorX = pad;
      cursorY += rowHeight + pad;
      rowHeight = 0;
    }
    placements.push({ island: isl, x: cursorX, y: cursorY });
    cursorX += isl.width + pad;
    if (cursorX > usedW) usedW = cursorX;
    if (isl.height > rowHeight) rowHeight = isl.height;
    if (cursorY + rowHeight + pad > usedH) usedH = cursorY + rowHeight + pad;
  }

  const scale = 1 / Math.max(usedW, usedH, 1e-4);
  const packedUVs = [...separated.uvs];

  for (const { island, x, y } of placements) {
    for (const vi of island.vertices) {
      const localU = separated.uvs[vi * 2] - island.minU;
      const localV = separated.uvs[vi * 2 + 1] - island.minV;
      packedUVs[vi * 2] = (x + localU) * scale;
      packedUVs[vi * 2 + 1] = (y + localV) * scale;
    }
  }

  const nextGeom: UVGeometry = {
    positions: separated.positions,
    indices: separated.indices,
    uvs: packedUVs,
  };
  return {
    geometry: nextGeom,
    islands: detectUVIslands(nextGeom.indices, nextGeom.uvs),
  };
}

function orient2D(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function segmentsProperlyIntersect(
  ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, dx: number, dy: number,
): boolean {
  const o1 = orient2D(ax, ay, bx, by, cx, cy);
  const o2 = orient2D(ax, ay, bx, by, dx, dy);
  const o3 = orient2D(cx, cy, dx, dy, ax, ay);
  const o4 = orient2D(cx, cy, dx, dy, bx, by);
  const eps = 1e-6;
  return ((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) &&
         ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps));
}

function pointStrictlyInTriangle(
  px: number, py: number,
  ax: number, ay: number, bx: number, by: number, cx: number, cy: number,
): boolean {
  const eps = 1e-6;
  const area = orient2D(ax, ay, bx, by, cx, cy);
  if (Math.abs(area) < eps) return false;
  const s = area > 0 ? 1 : -1;
  const d1 = orient2D(ax, ay, bx, by, px, py) * s;
  const d2 = orient2D(bx, by, cx, cy, px, py) * s;
  const d3 = orient2D(cx, cy, ax, ay, px, py) * s;
  return d1 > eps && d2 > eps && d3 > eps;
}

/** Detect overlapping triangles in UV space (ignoring shared-edge/vertex adjacency). */
export function detectUVOverlaps(
  indices: number[],
  uvs: number[],
  maxTriangles = 600,
): UVOverlapReport {
  const triCount = Math.min(Math.floor(indices.length / 3), maxTriangles);
  const boxes: { minU: number; minV: number; maxU: number; maxV: number; pts: [number, number][]; verts: number[] }[] = [];

  for (let t = 0; t < triCount; t++) {
    const a = indices[t * 3];
    const b = indices[t * 3 + 1];
    const c = indices[t * 3 + 2];
    const pts: [number, number][] = [
      [uvs[a * 2] ?? 0, uvs[a * 2 + 1] ?? 0],
      [uvs[b * 2] ?? 0, uvs[b * 2 + 1] ?? 0],
      [uvs[c * 2] ?? 0, uvs[c * 2 + 1] ?? 0],
    ];
    boxes.push({
      minU: Math.min(pts[0][0], pts[1][0], pts[2][0]),
      minV: Math.min(pts[0][1], pts[1][1], pts[2][1]),
      maxU: Math.max(pts[0][0], pts[1][0], pts[2][0]),
      maxV: Math.max(pts[0][1], pts[1][1], pts[2][1]),
      pts,
      verts: [a, b, c],
    });
  }

  const overlappingPairs: [number, number][] = [];
  const overlapSet = new Set<number>();
  let checkedPairs = 0;
  const eps = 1e-5;

  for (let i = 0; i < triCount; i++) {
    const A = boxes[i];
    for (let j = i + 1; j < triCount; j++) {
      const B = boxes[j];
      // Fast AABB reject
      if (A.maxU <= B.minU + eps || B.maxU <= A.minU + eps ||
          A.maxV <= B.minV + eps || B.maxV <= A.minV + eps) {
        continue;
      }
      checkedPairs++;

      // Check edge-edge crossing
      let overlaps = false;
      for (let ei = 0; ei < 3 && !overlaps; ei++) {
        const a1 = A.pts[ei], a2 = A.pts[(ei + 1) % 3];
        for (let ej = 0; ej < 3; ej++) {
          const b1 = B.pts[ej], b2 = B.pts[(ej + 1) % 3];
          if (segmentsProperlyIntersect(a1[0], a1[1], a2[0], a2[1], b1[0], b1[1], b2[0], b2[1])) {
            overlaps = true;
            break;
          }
        }
      }

      // Check centroid containment (handles identical/nested overlapping triangles)
      if (!overlaps) {
        const acx = (A.pts[0][0] + A.pts[1][0] + A.pts[2][0]) / 3;
        const acy = (A.pts[0][1] + A.pts[1][1] + A.pts[2][1]) / 3;
        const bcx = (B.pts[0][0] + B.pts[1][0] + B.pts[2][0]) / 3;
        const bcy = (B.pts[0][1] + B.pts[1][1] + B.pts[2][1]) / 3;
        if (pointStrictlyInTriangle(acx, acy, B.pts[0][0], B.pts[0][1], B.pts[1][0], B.pts[1][1], B.pts[2][0], B.pts[2][1]) ||
            pointStrictlyInTriangle(bcx, bcy, A.pts[0][0], A.pts[0][1], A.pts[1][0], A.pts[1][1], A.pts[2][0], A.pts[2][1])) {
          overlaps = true;
        }
      }

      if (overlaps) {
        overlappingPairs.push([i, j]);
        overlapSet.add(i);
        overlapSet.add(j);
      }
    }
  }

  return {
    overlappingPairs,
    overlappingTriangles: Array.from(overlapSet),
    checkedPairs,
  };
}
