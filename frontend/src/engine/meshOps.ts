/**
 * APEX Geometry Core — Phase 7 Advanced Topology & Extrusion Tools
 *
 * Implements Knife Cut, Merge/Weld Vertices, Dissolve (Vertex/Edge/Face),
 * Fill Holes, Bridge Edge Loops, Connect Vertices, Separate Mesh, Join Meshes,
 * Region Extrusion, Individual Face Extrusion, Edge Extrusion, Inset & Outset.
 */

import { findBoundaryLoops } from './validation';

export interface MeshOpsGeometry {
  positions: number[];
  indices: number[];
  uvs?: number[];
  normals?: number[];
}

export type OpsEdgePair = [number, number];

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function posKey(x: number, y: number, z: number, tol = 1e-4): string {
  return `${Math.round(x / tol)}:${Math.round(y / tol)}:${Math.round(z / tol)}`;
}

function triNormal(pos: number[], a: number, b: number, c: number): [number, number, number] {
  const ux = pos[b * 3] - pos[a * 3], uy = pos[b * 3 + 1] - pos[a * 3 + 1], uz = pos[b * 3 + 2] - pos[a * 3 + 2];
  const vx = pos[c * 3] - pos[a * 3], vy = pos[c * 3 + 1] - pos[a * 3 + 1], vz = pos[c * 3 + 2] - pos[a * 3 + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
  return len < 1e-9 ? [0, 1, 0] : [nx / len, ny / len, nz / len];
}

function removeUnusedVerts(geom: MeshOpsGeometry): MeshOpsGeometry {
  const vertCount = Math.floor(geom.positions.length / 3);
  const used = new Uint8Array(vertCount);
  for (const idx of geom.indices) {
    if (idx >= 0 && idx < vertCount) used[idx] = 1;
  }
  const remap = new Int32Array(vertCount).fill(-1);
  const positions: number[] = [];
  const uvs: number[] | undefined = geom.uvs ? [] : undefined;
  let next = 0;
  for (let i = 0; i < vertCount; i++) {
    if (!used[i]) continue;
    remap[i] = next++;
    positions.push(geom.positions[i * 3], geom.positions[i * 3 + 1], geom.positions[i * 3 + 2]);
    if (uvs && geom.uvs) uvs.push(geom.uvs[i * 2], geom.uvs[i * 2 + 1]);
  }
  const indices = geom.indices.map((i) => remap[i]);
  return { positions, indices, uvs };
}

/**
 * Knife Tool: cuts the selected triangle cleanly from the midpoint of edge (a,b)
 * to the midpoint of edge (b,c) (or arbitrary fraction t in [0.15, 0.85]),
 * splitting adjacent triangles that share either cut edge so topology stays intact.
 */
export function knifeCutFace(
  geom: MeshOpsGeometry,
  faceIndex: number,
  t = 0.5,
): { geometry: MeshOpsGeometry; splitFaces: number } {
  const triCount = Math.floor(geom.indices.length / 3);
  if (faceIndex < 0 || faceIndex >= triCount) {
    throw new Error('Select a valid face before using the Knife tool.');
  }
  const f = Math.max(0.15, Math.min(0.85, t));
  const a = geom.indices[faceIndex * 3];
  const b = geom.indices[faceIndex * 3 + 1];
  const c = geom.indices[faceIndex * 3 + 2];

  const cutE1 = edgeKey(a, b);
  const cutE2 = edgeKey(b, c);

  const positions = [...geom.positions];
  const uvs = geom.uvs ? [...geom.uvs] : undefined;
  const splitCache = new Map<string, number>();

  const getCut = (u: number, v: number): number => {
    const k = edgeKey(u, v);
    const cached = splitCache.get(k);
    if (cached !== undefined) return cached;
    const idx = positions.length / 3;
    positions.push(
      positions[u * 3] + (positions[v * 3] - positions[u * 3]) * f,
      positions[u * 3 + 1] + (positions[v * 3 + 1] - positions[u * 3 + 1]) * f,
      positions[u * 3 + 2] + (positions[v * 3 + 2] - positions[u * 3 + 2]) * f,
    );
    if (uvs) {
      uvs.push(
        uvs[u * 2] + (uvs[v * 2] - uvs[u * 2]) * f,
        uvs[u * 2 + 1] + (uvs[v * 2 + 1] - uvs[u * 2 + 1]) * f,
      );
    }
    splitCache.set(k, idx);
    return idx;
  };

  const nextIdx: number[] = [];
  let splitFaces = 0;

  for (let ti = 0; ti < triCount; ti++) {
    const v0 = geom.indices[ti * 3];
    const v1 = geom.indices[ti * 3 + 1];
    const v2 = geom.indices[ti * 3 + 2];
    const e01 = edgeKey(v0, v1), e12 = edgeKey(v1, v2), e20 = edgeKey(v2, v0);
    const h01 = e01 === cutE1 || e01 === cutE2;
    const h12 = e12 === cutE1 || e12 === cutE2;
    const h20 = e20 === cutE1 || e20 === cutE2;
    const hits = (h01 ? 1 : 0) + (h12 ? 1 : 0) + (h20 ? 1 : 0);

    if (hits === 0) {
      nextIdx.push(v0, v1, v2);
    } else if (hits === 1) {
      splitFaces++;
      let p0 = v0, p1 = v1, p2 = v2;
      if (h12) { p0 = v1; p1 = v2; p2 = v0; }
      else if (h20) { p0 = v2; p1 = v0; p2 = v1; }
      const m = getCut(p0, p1);
      nextIdx.push(p0, m, p2, m, p1, p2);
    } else {
      splitFaces++;
      let p0 = v0, p1 = v1, p2 = v2;
      if (h01 && h12) { p0 = v1; p1 = v2; p2 = v0; }
      else if (h12 && h20) { p0 = v2; p1 = v0; p2 = v1; }
      const m1 = getCut(p0, p1);
      const m2 = getCut(p0, p2);
      nextIdx.push(p0, m1, m2, m1, p1, p2, m1, p2, m2);
    }
  }

  return { geometry: { positions, indices: nextIdx, uvs }, splitFaces };
}

/** Merge/Weld selected vertex indices to their centroid or first vertex. */
export function weldSelectedVertices(
  geom: MeshOpsGeometry,
  vertIndices: number[],
  mode: 'center' | 'first' = 'center',
): MeshOpsGeometry {
  const unique = Array.from(new Set(vertIndices)).filter(
    (v) => v >= 0 && v < geom.positions.length / 3,
  );
  if (unique.length < 2) {
    throw new Error('Select at least 2 vertices (Shift+Click) to weld/merge.');
  }
  const target = unique[0];
  const positions = [...geom.positions];
  const uvs = geom.uvs ? [...geom.uvs] : undefined;

  if (mode === 'center') {
    let cx = 0, cy = 0, cz = 0, cu = 0, cv = 0;
    for (const v of unique) {
      cx += positions[v * 3];
      cy += positions[v * 3 + 1];
      cz += positions[v * 3 + 2];
      if (uvs) { cu += uvs[v * 2]; cv += uvs[v * 2 + 1]; }
    }
    const n = unique.length;
    positions[target * 3] = cx / n;
    positions[target * 3 + 1] = cy / n;
    positions[target * 3 + 2] = cz / n;
    if (uvs) { uvs[target * 2] = cu / n; uvs[target * 2 + 1] = cv / n; }
  }

  const dropSet = new Set(unique.slice(1));
  const indices: number[] = [];
  for (let i = 0; i < geom.indices.length; i += 3) {
    const a = dropSet.has(geom.indices[i]) ? target : geom.indices[i];
    const b = dropSet.has(geom.indices[i + 1]) ? target : geom.indices[i + 1];
    const c = dropSet.has(geom.indices[i + 2]) ? target : geom.indices[i + 2];
    if (a !== b && b !== c && c !== a) indices.push(a, b, c);
  }
  return removeUnusedVerts({ positions, indices, uvs });
}

/** Dissolve selected faces (removes them and cleans orphaned vertices). */
export function dissolveFaces(geom: MeshOpsGeometry, faceIndices: number[]): MeshOpsGeometry {
  if (faceIndices.length === 0) throw new Error('Select at least one face to dissolve.');
  const drop = new Set(faceIndices);
  const triCount = Math.floor(geom.indices.length / 3);
  const nextIdx: number[] = [];
  for (let t = 0; t < triCount; t++) {
    if (drop.has(t)) continue;
    nextIdx.push(geom.indices[t * 3], geom.indices[t * 3 + 1], geom.indices[t * 3 + 2]);
  }
  if (nextIdx.length === 0) throw new Error('Cannot dissolve every face of the mesh.');
  return removeUnusedVerts({ positions: [...geom.positions], indices: nextIdx, uvs: geom.uvs ? [...geom.uvs] : undefined });
}

/**
 * Dissolve selected edges by collapsing each edge into its midpoint
 * and removing degenerated triangles.
 */
export function dissolveEdges(geom: MeshOpsGeometry, edges: OpsEdgePair[]): MeshOpsGeometry {
  if (edges.length === 0) throw new Error('Select at least one edge to dissolve.');
  let cur: MeshOpsGeometry = {
    positions: [...geom.positions],
    indices: [...geom.indices],
    uvs: geom.uvs ? [...geom.uvs] : undefined,
  };
  const remap = new Map<number, number>();
  const vertCount = Math.floor(cur.positions.length / 3);
  for (let i = 0; i < vertCount; i++) remap.set(i, i);
  const find = (x: number): number => {
    while (remap.get(x) !== x) x = remap.get(x)!;
    return x;
  };
  for (const [a, b] of edges) {
    const ra = find(a), rb = find(b);
    if (ra === rb || ra >= vertCount || rb >= vertCount) continue;
    // Move ra to midpoint
    cur.positions[ra * 3] = (cur.positions[ra * 3] + cur.positions[rb * 3]) / 2;
    cur.positions[ra * 3 + 1] = (cur.positions[ra * 3 + 1] + cur.positions[rb * 3 + 1]) / 2;
    cur.positions[ra * 3 + 2] = (cur.positions[ra * 3 + 2] + cur.positions[rb * 3 + 2]) / 2;
    if (cur.uvs) {
      cur.uvs[ra * 2] = (cur.uvs[ra * 2] + cur.uvs[rb * 2]) / 2;
      cur.uvs[ra * 2 + 1] = (cur.uvs[ra * 2 + 1] + cur.uvs[rb * 2 + 1]) / 2;
    }
    remap.set(rb, ra);
  }
  const indices: number[] = [];
  for (let i = 0; i < cur.indices.length; i += 3) {
    const a = find(cur.indices[i]), b = find(cur.indices[i + 1]), c = find(cur.indices[i + 2]);
    if (a !== b && b !== c && c !== a) indices.push(a, b, c);
  }
  if (indices.length === 0) throw new Error('Dissolve removed all faces.');
  return removeUnusedVerts({ positions: cur.positions, indices, uvs: cur.uvs });
}

/**
 * Dissolve selected vertices by removing incident faces and capping each
 * resulting hole loop with a clean fan.
 */
export function dissolveVertices(geom: MeshOpsGeometry, vertIndices: number[]): MeshOpsGeometry {
  if (vertIndices.length === 0) throw new Error('Select at least one vertex to dissolve.');
  const target = new Set(vertIndices);
  const triCount = Math.floor(geom.indices.length / 3);
  const removedFaces: number[] = [];
  for (let t = 0; t < triCount; t++) {
    if (
      target.has(geom.indices[t * 3]) ||
      target.has(geom.indices[t * 3 + 1]) ||
      target.has(geom.indices[t * 3 + 2])
    ) {
      removedFaces.push(t);
    }
  }
  if (removedFaces.length === 0) return geom;
  const open = dissolveFaces(geom, removedFaces);
  return fillHoles(open).geometry;
}

/** Fill all open boundary loops by inserting a centroid fan cap per hole. */
export function fillHoles(geom: MeshOpsGeometry): { geometry: MeshOpsGeometry; holesFilled: number } {
  const loops = findBoundaryLoops(geom.positions, geom.indices);
  if (loops.length === 0) {
    return { geometry: geom, holesFilled: 0 };
  }
  const positions = [...geom.positions];
  const indices = [...geom.indices];
  const uvs = geom.uvs ? [...geom.uvs] : undefined;

  for (const loop of loops) {
    if (loop.length < 3) continue;
    let cx = 0, cy = 0, cz = 0;
    for (const v of loop) {
      cx += positions[v * 3];
      cy += positions[v * 3 + 1];
      cz += positions[v * 3 + 2];
    }
    cx /= loop.length;
    cy /= loop.length;
    cz /= loop.length;
    const cIdx = positions.length / 3;
    positions.push(cx, cy, cz);
    if (uvs) uvs.push(0.5, 0.5);
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      indices.push(b, a, cIdx);
    }
  }

  return { geometry: { positions, indices, uvs }, holesFilled: loops.length };
}

/** Bridge two edge loops/chains by stitching triangles between corresponding vertices. */
export function bridgeEdgeLoops(
  geom: MeshOpsGeometry,
  loopA: OpsEdgePair[],
  loopB: OpsEdgePair[],
): MeshOpsGeometry {
  if (loopA.length === 0 || loopB.length === 0) {
    throw new Error('Provide two non-empty edge chains/loops to bridge.');
  }
  const extractOrdered = (edges: OpsEdgePair[]): number[] => {
    const verts: number[] = [];
    const seen = new Set<number>();
    for (const [a, b] of edges) {
      if (!seen.has(a)) { seen.add(a); verts.push(a); }
      if (!seen.has(b)) { seen.add(b); verts.push(b); }
    }
    return verts;
  };
  const va = extractOrdered(loopA);
  const vb = extractOrdered(loopB);
  const count = Math.min(va.length, vb.length);
  if (count < 2) throw new Error('Edge loops need at least 2 distinct vertices each.');

  const indices = [...geom.indices];
  for (let i = 0; i < count - 1; i++) {
    const a0 = va[i], a1 = va[i + 1];
    const b0 = vb[i], b1 = vb[i + 1];
    indices.push(a0, a1, b1, a0, b1, b0);
  }
  // Close loop if both loops have >= 3 vertices
  if (count >= 3) {
    indices.push(va[count - 1], va[0], vb[0], va[count - 1], vb[0], vb[count - 1]);
  }
  return { positions: [...geom.positions], indices, uvs: geom.uvs ? [...geom.uvs] : undefined };
}

/**
 * Connect two vertices: if they share a triangle edge already, notify.
 * If they appear in adjacent triangles sharing an opposite diagonal, flips/adds
 * a midpoint-split connecting edge between them.
 */
export function connectVertices(
  geom: MeshOpsGeometry,
  vertA: number,
  vertB: number,
): MeshOpsGeometry {
  if (vertA === vertB) throw new Error('Select two different vertices to connect.');
  const triCount = Math.floor(geom.indices.length / 3);
  const positions = [...geom.positions];
  const uvs = geom.uvs ? [...geom.uvs] : undefined;

  // Check if they already share an edge
  for (let t = 0; t < triCount; t++) {
    const a = geom.indices[t * 3], b = geom.indices[t * 3 + 1], c = geom.indices[t * 3 + 2];
    const vs = [a, b, c];
    if (vs.includes(vertA) && vs.includes(vertB)) {
      throw new Error('Selected vertices are already connected by an edge.');
    }
  }

  // Create a direct bridge triangle/fin or split the face closest to their midpoint
  const mx = (positions[vertA * 3] + positions[vertB * 3]) / 2;
  const my = (positions[vertA * 3 + 1] + positions[vertB * 3 + 1]) / 2;
  const mz = (positions[vertA * 3 + 2] + positions[vertB * 3 + 2]) / 2;

  let bestTri = -1;
  let bestDist = Infinity;
  for (let t = 0; t < triCount; t++) {
    const a = geom.indices[t * 3], b = geom.indices[t * 3 + 1], c = geom.indices[t * 3 + 2];
    const cx = (positions[a * 3] + positions[b * 3] + positions[c * 3]) / 3;
    const cy = (positions[a * 3 + 1] + positions[b * 3 + 1] + positions[c * 3 + 1]) / 3;
    const cz = (positions[a * 3 + 2] + positions[b * 3 + 2] + positions[c * 3 + 2]) / 3;
    const d = (cx - mx) ** 2 + (cy - my) ** 2 + (cz - mz) ** 2;
    if (d < bestDist) { bestDist = d; bestTri = t; }
  }

  const indices = [...geom.indices];
  const midIdx = positions.length / 3;
  positions.push(mx, my, mz);
  if (uvs) uvs.push(0.5, 0.5);

  if (bestTri >= 0) {
    const a = indices[bestTri * 3], b = indices[bestTri * 3 + 1], c = indices[bestTri * 3 + 2];
    indices.splice(bestTri * 3, 3, a, b, midIdx, b, c, midIdx, c, a, midIdx);
  }
  indices.push(vertA, midIdx, vertB);
  return { positions, indices, uvs };
}

/** Separate selected faces into a new independent GeometryData object. */
export function separateMeshByFaces(
  geom: MeshOpsGeometry,
  faceIndices: number[],
): { remaining: MeshOpsGeometry; separated: MeshOpsGeometry } {
  const drop = new Set(faceIndices);
  const triCount = Math.floor(geom.indices.length / 3);
  const remIdx: number[] = [];
  const sepIdx: number[] = [];
  for (let t = 0; t < triCount; t++) {
    const tri = [geom.indices[t * 3], geom.indices[t * 3 + 1], geom.indices[t * 3 + 2]];
    if (drop.has(t)) sepIdx.push(...tri);
    else remIdx.push(...tri);
  }
  if (sepIdx.length === 0) throw new Error('Select at least one face to separate.');
  if (remIdx.length === 0) throw new Error('Cannot separate all faces from the mesh.');
  const uvs = geom.uvs ? [...geom.uvs] : undefined;
  return {
    remaining: removeUnusedVerts({ positions: [...geom.positions], indices: remIdx, uvs }),
    separated: removeUnusedVerts({ positions: [...geom.positions], indices: sepIdx, uvs }),
  };
}

/** Join two meshes into one combined GeometryData (assumes secondary already transformed into primary local space). */
export function joinMeshGeometries(
  primary: MeshOpsGeometry,
  secondary: MeshOpsGeometry,
  offset: [number, number, number] = [0, 0, 0],
): MeshOpsGeometry {
  const vertOffset = Math.floor(primary.positions.length / 3);
  const positions = [...primary.positions];
  for (let i = 0; i < secondary.positions.length; i += 3) {
    positions.push(
      secondary.positions[i] + offset[0],
      secondary.positions[i + 1] + offset[1],
      secondary.positions[i + 2] + offset[2],
    );
  }
  const indices = [...primary.indices, ...secondary.indices.map((idx) => idx + vertOffset)];
  const pUV = primary.uvs ?? new Array<number>(vertOffset * 2).fill(0);
  const sUV = secondary.uvs ?? new Array<number>(Math.floor(secondary.positions.length / 3) * 2).fill(0);
  return { positions, indices, uvs: [...pUV, ...sUV] };
}

/**
 * Region Extrusion: extrudes a group of selected faces together along their
 * average normal, removing the original faces and creating side walls ONLY
 * along the outer boundary of the region.
 */
export function extrudeFaceRegion(
  geom: MeshOpsGeometry,
  faceIndices: number[],
  distance = 0.35,
): MeshOpsGeometry {
  const selected = new Set(faceIndices.filter((t) => t >= 0 && t < geom.indices.length / 3));
  if (selected.size === 0) throw new Error('Select at least one face for Region Extrusion.');

  // Average normal across selected faces
  let nx = 0, ny = 0, nz = 0;
  for (const t of selected) {
    const fn = triNormal(geom.positions, geom.indices[t * 3], geom.indices[t * 3 + 1], geom.indices[t * 3 + 2]);
    nx += fn[0]; ny += fn[1]; nz += fn[2];
  }
  const nLen = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (nLen > 1e-6) { nx /= nLen; ny /= nLen; nz /= nLen; }
  else { nx = 0; ny = 1; nz = 0; }

  // Find boundary directed edges (edges appearing exactly once among selected faces)
  const dirEdgeCount = new Map<string, { count: number; a: number; b: number }>();
  const vertClone = new Map<number, number>();
  const positions = [...geom.positions];
  const uvs = geom.uvs ? [...geom.uvs] : undefined;

  const getCapVert = (vi: number): number => {
    const existing = vertClone.get(vi);
    if (existing !== undefined) return existing;
    const idx = positions.length / 3;
    positions.push(
      geom.positions[vi * 3] + nx * distance,
      geom.positions[vi * 3 + 1] + ny * distance,
      geom.positions[vi * 3 + 2] + nz * distance,
    );
    if (uvs && geom.uvs) uvs.push(geom.uvs[vi * 2], geom.uvs[vi * 2 + 1]);
    vertClone.set(vi, idx);
    return idx;
  };

  const triCount = Math.floor(geom.indices.length / 3);
  const nextIdx: number[] = [];

  // Keep unselected faces untouched
  for (let t = 0; t < triCount; t++) {
    const a = geom.indices[t * 3], b = geom.indices[t * 3 + 1], c = geom.indices[t * 3 + 2];
    if (!selected.has(t)) {
      nextIdx.push(a, b, c);
      continue;
    }
    // Count undirected edges across selected region
    for (const [u, v] of [[a, b], [b, c], [c, a]] as [number, number][]) {
      const ek = edgeKey(u, v);
      const prev = dirEdgeCount.get(ek);
      if (prev) prev.count++;
      else dirEdgeCount.set(ek, { count: 1, a: u, b: v });
    }
    // Cap face (extruded outward)
    nextIdx.push(getCapVert(a), getCapVert(b), getCapVert(c));
  }

  // Side walls along boundary edges
  for (const entry of dirEdgeCount.values()) {
    if (entry.count !== 1) continue;
    const ca = getCapVert(entry.a);
    const cb = getCapVert(entry.b);
    nextIdx.push(entry.a, entry.b, cb, entry.a, cb, ca);
  }

  return { positions, indices: nextIdx, uvs };
}

/** Individual Face Extrusion: extrudes each selected triangle independently along its own normal. */
export function extrudeFacesIndividual(
  geom: MeshOpsGeometry,
  faceIndices: number[],
  distance = 0.35,
): MeshOpsGeometry {
  const selected = new Set(faceIndices.filter((t) => t >= 0 && t < geom.indices.length / 3));
  if (selected.size === 0) throw new Error('Select at least one face for Individual Extrusion.');

  const positions = [...geom.positions];
  const uvs = geom.uvs ? [...geom.uvs] : undefined;
  const nextIdx: number[] = [];
  const triCount = Math.floor(geom.indices.length / 3);

  for (let t = 0; t < triCount; t++) {
    const a = geom.indices[t * 3], b = geom.indices[t * 3 + 1], c = geom.indices[t * 3 + 2];
    if (!selected.has(t)) {
      nextIdx.push(a, b, c);
      continue;
    }
    const [nx, ny, nz] = triNormal(geom.positions, a, b, c);
    const cap: number[] = [];
    for (const vi of [a, b, c]) {
      const idx = positions.length / 3;
      positions.push(
        geom.positions[vi * 3] + nx * distance,
        geom.positions[vi * 3 + 1] + ny * distance,
        geom.positions[vi * 3 + 2] + nz * distance,
      );
      if (uvs && geom.uvs) uvs.push(geom.uvs[vi * 2], geom.uvs[vi * 2 + 1]);
      cap.push(idx);
    }
    const [aa, bb, cc] = cap;
    nextIdx.push(aa, bb, cc, a, b, bb, a, bb, aa, b, c, cc, b, cc, bb, c, a, aa, c, aa, cc);
  }
  return { positions, indices: nextIdx, uvs };
}

/** Edge Extrusion: extrudes selected edges along a direction vector into new quad strips. */
export function extrudeEdges(
  geom: MeshOpsGeometry,
  edges: OpsEdgePair[],
  direction: [number, number, number] = [0, 1, 0],
  distance = 0.4,
): MeshOpsGeometry {
  if (edges.length === 0) throw new Error('Select at least one edge to extrude.');
  const len = Math.sqrt(direction[0] ** 2 + direction[1] ** 2 + direction[2] ** 2);
  const dx = (len > 1e-6 ? direction[0] / len : 0) * distance;
  const dy = (len > 1e-6 ? direction[1] / len : 1) * distance;
  const dz = (len > 1e-6 ? direction[2] / len : 0) * distance;

  const positions = [...geom.positions];
  const uvs = geom.uvs ? [...geom.uvs] : undefined;
  const indices = [...geom.indices];
  const cloneMap = new Map<number, number>();

  const getExtruded = (vi: number): number => {
    const k = cloneMap.get(vi);
    if (k !== undefined) return k;
    const idx = positions.length / 3;
    positions.push(positions[vi * 3] + dx, positions[vi * 3 + 1] + dy, positions[vi * 3 + 2] + dz);
    if (uvs && geom.uvs) uvs.push(geom.uvs[vi * 2], geom.uvs[vi * 2 + 1]);
    cloneMap.set(vi, idx);
    return idx;
  };

  for (const [a, b] of edges) {
    const ea = getExtruded(a);
    const eb = getExtruded(b);
    indices.push(a, b, eb, a, eb, ea);
  }
  return { positions, indices, uvs };
}

/** Inset or Outset selected faces around each face's centroid. */
export function insetOutsetFaces(
  geom: MeshOpsGeometry,
  faceIndices: number[],
  amount = 0.2,
  mode: 'inset' | 'outset' = 'inset',
): MeshOpsGeometry {
  const selected = new Set(faceIndices.filter((t) => t >= 0 && t < geom.indices.length / 3));
  if (selected.size === 0) throw new Error(`Select at least one face for ${mode}.`);
  const amt = Math.max(0.03, Math.min(0.75, amount));
  const tLerp = mode === 'inset' ? amt : -amt;

  const positions = [...geom.positions];
  const uvs = geom.uvs ? [...geom.uvs] : undefined;
  const nextIdx: number[] = [];
  const triCount = Math.floor(geom.indices.length / 3);

  for (let t = 0; t < triCount; t++) {
    const a = geom.indices[t * 3], b = geom.indices[t * 3 + 1], c = geom.indices[t * 3 + 2];
    if (!selected.has(t)) {
      nextIdx.push(a, b, c);
      continue;
    }
    const cx = (geom.positions[a * 3] + geom.positions[b * 3] + geom.positions[c * 3]) / 3;
    const cy = (geom.positions[a * 3 + 1] + geom.positions[b * 3 + 1] + geom.positions[c * 3 + 1]) / 3;
    const cz = (geom.positions[a * 3 + 2] + geom.positions[b * 3 + 2] + geom.positions[c * 3 + 2]) / 3;
    const inner: number[] = [];
    for (const vi of [a, b, c]) {
      const idx = positions.length / 3;
      positions.push(
        geom.positions[vi * 3] + (cx - geom.positions[vi * 3]) * tLerp,
        geom.positions[vi * 3 + 1] + (cy - geom.positions[vi * 3 + 1]) * tLerp,
        geom.positions[vi * 3 + 2] + (cz - geom.positions[vi * 3 + 2]) * tLerp,
      );
      if (uvs && geom.uvs) uvs.push(geom.uvs[vi * 2], geom.uvs[vi * 2 + 1]);
      inner.push(idx);
    }
    const [ia, ib, ic] = inner;
    nextIdx.push(
      a, b, ib, a, ib, ia,
      b, c, ic, b, ic, ib,
      c, a, ia, c, ia, ic,
      ia, ib, ic,
    );
  }
  return { positions, indices: nextIdx, uvs };
}
