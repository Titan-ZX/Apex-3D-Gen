/**
 * APEX Geometry Core — Phase 7 Mesh Validation & Repair System
 *
 * Detects non-manifold edges, duplicate vertices, degenerate faces,
 * zero-area triangles, open boundaries, practical self-intersections,
 * and invalid normals. Provides actionable suggestions and safe repairs.
 */

import { recalculateNormals, type NormalGeometry } from './normals';

export interface FullValidationReport {
  isClean: boolean;
  vertexCount: number;
  triangleCount: number;
  nonManifoldEdges: number;
  duplicateVertices: number;
  degenerateFaces: number;
  zeroAreaTriangles: number;
  openBoundaries: number;
  boundaryLoops: number;
  selfIntersections: number;
  invalidNormals: number;
  suggestions: string[];
}

function posKey(x: number, y: number, z: number, tol = 1e-4): string {
  return `${Math.round(x / tol)}:${Math.round(y / tol)}:${Math.round(z / tol)}`;
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function triArea2(positions: number[], a: number, b: number, c: number): number {
  const ux = positions[b * 3] - positions[a * 3];
  const uy = positions[b * 3 + 1] - positions[a * 3 + 1];
  const uz = positions[b * 3 + 2] - positions[a * 3 + 2];
  const vx = positions[c * 3] - positions[a * 3];
  const vy = positions[c * 3 + 1] - positions[a * 3 + 1];
  const vz = positions[c * 3 + 2] - positions[a * 3 + 2];
  const cx = uy * vz - uz * vy;
  const cy = uz * vx - ux * vz;
  const cz = ux * vy - uy * vx;
  return Math.sqrt(cx * cx + cy * cy + cz * cz);
}

/** Extract closed or open boundary edge loops from welded indices. */
export function findBoundaryLoops(
  positions: number[],
  indices: number[],
  tol = 1e-4,
): number[][] {
  const vertCount = Math.floor(positions.length / 3);
  const weldMap = new Map<string, number>();
  const weldOf = new Array<number>(vertCount);
  const weldToRaw: number[] = [];

  for (let i = 0; i < vertCount; i++) {
    const key = posKey(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2], tol);
    let w = weldMap.get(key);
    if (w === undefined) {
      w = weldToRaw.length;
      weldMap.set(key, w);
      weldToRaw.push(i);
    }
    weldOf[i] = w;
  }

  const edgeDirCount = new Map<string, { count: number; from: number; to: number }>();
  const triCount = Math.floor(indices.length / 3);
  for (let t = 0; t < triCount; t++) {
    const ws = [weldOf[indices[t * 3]], weldOf[indices[t * 3 + 1]], weldOf[indices[t * 3 + 2]]];
    for (let k = 0; k < 3; k++) {
      const a = ws[k], b = ws[(k + 1) % 3];
      if (a === b) continue;
      const ek = edgeKey(a, b);
      const prev = edgeDirCount.get(ek);
      if (prev) {
        prev.count++;
      } else {
        edgeDirCount.set(ek, { count: 1, from: a, to: b });
      }
    }
  }

  const adj = new Map<number, number[]>();
  for (const entry of edgeDirCount.values()) {
    if (entry.count !== 1) continue;
    // Note: hole boundary walks opposite to adjacent triangle winding (to -> from)
    if (!adj.has(entry.from)) adj.set(entry.from, []);
    if (!adj.has(entry.to)) adj.set(entry.to, []);
    adj.get(entry.from)!.push(entry.to);
    adj.get(entry.to)!.push(entry.from);
  }

  const visited = new Set<string>();
  const loops: number[][] = [];

  for (const entry of edgeDirCount.values()) {
    if (entry.count !== 1) continue;
    const startEk = edgeKey(entry.from, entry.to);
    if (visited.has(startEk)) continue;

    const loop: number[] = [entry.from];
    let prev = entry.from;
    let curr = entry.to;
    visited.add(startEk);

    for (let step = 0; step < 512; step++) {
      loop.push(curr);
      if (curr === loop[0]) {
        loop.pop();
        break;
      }
      const nexts = adj.get(curr) ?? [];
      const cand = nexts.find((n) => n !== prev && !visited.has(edgeKey(curr, n)));
      if (cand === undefined) break;
      visited.add(edgeKey(curr, cand));
      prev = curr;
      curr = cand;
    }

    if (loop.length >= 3) {
      loops.push(loop.map((w) => weldToRaw[w]));
    }
  }

  return loops;
}

/** Run comprehensive geometry validation checks with repair suggestions. */
export function validateMeshFull(geom: NormalGeometry, maxSelfIntersectTris = 300): FullValidationReport {
  const vertexCount = Math.floor(geom.positions.length / 3);
  const triangleCount = Math.floor(geom.indices.length / 3);

  // Duplicate vertices
  const weldMap = new Map<string, number>();
  const weldOf = new Array<number>(vertexCount);
  let duplicateVertices = 0;
  for (let i = 0; i < vertexCount; i++) {
    const key = posKey(geom.positions[i * 3], geom.positions[i * 3 + 1], geom.positions[i * 3 + 2]);
    let w = weldMap.get(key);
    if (w === undefined) {
      w = weldMap.size;
      weldMap.set(key, w);
    } else {
      duplicateVertices++;
    }
    weldOf[i] = w;
  }

  // Invalid normals
  let invalidNormals = 0;
  if (geom.normals && geom.normals.length === vertexCount * 3) {
    for (let i = 0; i < vertexCount; i++) {
      const nx = geom.normals[i * 3], ny = geom.normals[i * 3 + 1], nz = geom.normals[i * 3 + 2];
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (!Number.isFinite(len) || len < 1e-4) invalidNormals++;
    }
  }

  // Degenerates, zero-area, edge counts
  let degenerateFaces = 0;
  let zeroAreaTriangles = 0;
  const edgeCounts = new Map<string, number>();
  const validBoxes: {
    minX: number; minY: number; minZ: number;
    maxX: number; maxY: number; maxZ: number;
    wVerts: Set<number>;
    cx: number; cy: number; cz: number;
  }[] = [];

  for (let t = 0; t < triangleCount; t++) {
    const a = geom.indices[t * 3];
    const b = geom.indices[t * 3 + 1];
    const c = geom.indices[t * 3 + 2];
    if (a === b || b === c || c === a) {
      degenerateFaces++;
      continue;
    }
    if (triArea2(geom.positions, a, b, c) < 1e-7) {
      zeroAreaTriangles++;
      continue;
    }
    const wa = weldOf[a], wb = weldOf[b], wc = weldOf[c];
    for (const [u, v] of [[wa, wb], [wb, wc], [wc, wa]] as [number, number][]) {
      const ek = edgeKey(u, v);
      edgeCounts.set(ek, (edgeCounts.get(ek) ?? 0) + 1);
    }

    if (validBoxes.length < maxSelfIntersectTris) {
      const xs = [geom.positions[a * 3], geom.positions[b * 3], geom.positions[c * 3]];
      const ys = [geom.positions[a * 3 + 1], geom.positions[b * 3 + 1], geom.positions[c * 3 + 1]];
      const zs = [geom.positions[a * 3 + 2], geom.positions[b * 3 + 2], geom.positions[c * 3 + 2]];
      validBoxes.push({
        minX: Math.min(...xs), minY: Math.min(...ys), minZ: Math.min(...zs),
        maxX: Math.max(...xs), maxY: Math.max(...ys), maxZ: Math.max(...zs),
        wVerts: new Set([wa, wb, wc]),
        cx: (xs[0] + xs[1] + xs[2]) / 3,
        cy: (ys[0] + ys[1] + ys[2]) / 3,
        cz: (zs[0] + zs[1] + zs[2]) / 3,
      });
    }
  }

  let nonManifoldEdges = 0;
  let openBoundaries = 0;
  for (const cnt of edgeCounts.values()) {
    if (cnt > 2) nonManifoldEdges++;
    else if (cnt === 1) openBoundaries++;
  }

  // Practical self-intersection estimate: non-adjacent triangles with tightly overlapping AABBs & very close centroids
  let selfIntersections = 0;
  const eps = 1e-4;
  for (let i = 0; i < validBoxes.length; i++) {
    const A = validBoxes[i];
    for (let j = i + 1; j < validBoxes.length; j++) {
      const B = validBoxes[j];
      // Skip adjacent triangles sharing any welded vertex
      let shares = false;
      for (const wv of A.wVerts) {
        if (B.wVerts.has(wv)) { shares = true; break; }
      }
      if (shares) continue;
      if (A.maxX <= B.minX + eps || B.maxX <= A.minX + eps ||
          A.maxY <= B.minY + eps || B.maxY <= A.minY + eps ||
          A.maxZ <= B.minZ + eps || B.maxZ <= A.minZ + eps) {
        continue;
      }
      // Centroid inside opposing AABB flags likely overlap/interpenetration
      const aInB = A.cx > B.minX + eps && A.cx < B.maxX - eps &&
                   A.cy > B.minY + eps && A.cy < B.maxY - eps &&
                   A.cz > B.minZ + eps && A.cz < B.maxZ - eps;
      const bInA = B.cx > A.minX + eps && B.cx < A.maxX - eps &&
                   B.cy > A.minY + eps && B.cy < A.maxY - eps &&
                   B.cz > A.minZ + eps && B.cz < A.maxZ - eps;
      if (aInB || bInA) selfIntersections++;
    }
  }

  const boundaryLoops = openBoundaries > 0 ? findBoundaryLoops(geom.positions, geom.indices).length : 0;

  const suggestions: string[] = [];
  if (degenerateFaces > 0 || zeroAreaTriangles > 0) {
    suggestions.push('Run "Remove Degenerates" to clean zero-area and collapsed triangles.');
  }
  if (duplicateVertices > 0) {
    suggestions.push('Run "Weld Duplicates" if you want a watertight single-shell mesh (note: split normals on cubes are normal).');
  }
  if (openBoundaries > 0) {
    suggestions.push(`Found ${openBoundaries} open boundary edge(s) across ${boundaryLoops} loop(s). Run "Fill Holes" to close openings.`);
  }
  if (nonManifoldEdges > 0) {
    suggestions.push('Non-manifold edges detected. Inspect overlapping shells or run "Auto-Repair".');
  }
  if (invalidNormals > 0) {
    suggestions.push('Invalid/zero-length normals found. Run "Recalculate Normals".');
  }
  if (selfIntersections > 0) {
    suggestions.push(`${selfIntersections} potential self-intersection pair(s) detected. Separate overlapping regions or remesh.`);
  }

  const isClean =
    nonManifoldEdges === 0 &&
    degenerateFaces === 0 &&
    zeroAreaTriangles === 0 &&
    openBoundaries === 0 &&
    invalidNormals === 0 &&
    selfIntersections === 0;

  return {
    isClean,
    vertexCount,
    triangleCount,
    nonManifoldEdges,
    duplicateVertices,
    degenerateFaces,
    zeroAreaTriangles,
    openBoundaries,
    boundaryLoops,
    selfIntersections,
    invalidNormals,
    suggestions,
  };
}

/** Remove degenerate (repeated index) and zero-area triangles. */
export function repairRemoveDegenerates(geom: NormalGeometry): { geometry: NormalGeometry; removed: number } {
  const nextIdx: number[] = [];
  let removed = 0;
  const triCount = Math.floor(geom.indices.length / 3);
  for (let t = 0; t < triCount; t++) {
    const a = geom.indices[t * 3], b = geom.indices[t * 3 + 1], c = geom.indices[t * 3 + 2];
    if (a === b || b === c || c === a || triArea2(geom.positions, a, b, c) < 1e-7) {
      removed++;
      continue;
    }
    nextIdx.push(a, b, c);
  }
  return { geometry: { ...geom, indices: nextIdx }, removed };
}

/** Weld coincident vertices within tolerance and drop newly collapsed triangles. */
export function repairWeldDuplicates(geom: NormalGeometry, tol = 1e-4): { geometry: NormalGeometry; welded: number } {
  const vertCount = Math.floor(geom.positions.length / 3);
  const map = new Map<string, number>();
  const positions: number[] = [];
  const uvs: number[] | undefined = geom.uvs ? [] : undefined;
  const remap = new Array<number>(vertCount);

  for (let i = 0; i < vertCount; i++) {
    const x = geom.positions[i * 3], y = geom.positions[i * 3 + 1], z = geom.positions[i * 3 + 2];
    const key = posKey(x, y, z, tol);
    let idx = map.get(key);
    if (idx === undefined) {
      idx = positions.length / 3;
      map.set(key, idx);
      positions.push(x, y, z);
      if (uvs && geom.uvs) uvs.push(geom.uvs[i * 2], geom.uvs[i * 2 + 1]);
    }
    remap[i] = idx;
  }

  const indices: number[] = [];
  for (let i = 0; i < geom.indices.length; i += 3) {
    const a = remap[geom.indices[i]], b = remap[geom.indices[i + 1]], c = remap[geom.indices[i + 2]];
    if (a !== b && b !== c && c !== a) indices.push(a, b, c);
  }

  return {
    geometry: { positions, indices, uvs, normals: undefined },
    welded: vertCount - positions.length / 3,
  };
}

/** Safe non-destructive auto-repair: remove degenerates + recalculate outward weighted normals. */
export function autoRepairMesh(geom: NormalGeometry): { geometry: NormalGeometry; summary: string } {
  const { geometry: cleaned, removed } = repairRemoveDegenerates(geom);
  const { geometry: fixed, flipped } = recalculateNormals(cleaned);
  return {
    geometry: fixed,
    summary: `Removed ${removed} degenerate tri(s), recalculated weighted normals${flipped ? ' (flipped inward winding)' : ''}.`,
  };
}
