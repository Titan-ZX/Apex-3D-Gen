/**
 * APEX Geometry Core — Phase 6 Edge System
 *
 * Implements welded edge-topology graph construction, edge loop detection,
 * edge ring detection, real geometry-modifying Loop Cut (splitting crossed
 * edges and retriangulating both sides with UV interpolation), edge sliding,
 * and edge subdivision.
 */

export interface EdgeGeometry {
  positions: number[];
  indices: number[];
  uvs?: number[];
}

export type EdgePair = [number, number];

interface TopologyGraph {
  weldOf: number[];
  weldVerts: number[][];
  weldPos: [number, number, number][];
  edgeToTris: Map<string, number[]>;
  triEdges: [string, string, string][];
  vertToEdges: Map<number, Set<string>>;
}

function posKey(x: number, y: number, z: number, tol = 1e-4): string {
  return `${Math.round(x / tol)}:${Math.round(y / tol)}:${Math.round(z / tol)}`;
}

export function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export function parseEdgeKey(key: string): EdgePair {
  const [a, b] = key.split(':').map(Number);
  return [a, b];
}

function buildTopologyGraph(positions: number[], indices: number[]): TopologyGraph {
  const vertCount = Math.floor(positions.length / 3);
  const weldMap = new Map<string, number>();
  const weldOf = new Array<number>(vertCount);
  const weldVerts: number[][] = [];
  const weldPos: [number, number, number][] = [];

  for (let i = 0; i < vertCount; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    const key = posKey(x, y, z);
    let w = weldMap.get(key);
    if (w === undefined) {
      w = weldPos.length;
      weldMap.set(key, w);
      weldPos.push([x, y, z]);
      weldVerts.push([]);
    }
    weldOf[i] = w;
    weldVerts[w].push(i);
  }

  const edgeToTris = new Map<string, number[]>();
  const vertToEdges = new Map<number, Set<string>>();
  const triCount = Math.floor(indices.length / 3);
  const triEdges: [string, string, string][] = [];

  const addVertEdge = (v: number, ek: string) => {
    let set = vertToEdges.get(v);
    if (!set) {
      set = new Set();
      vertToEdges.set(v, set);
    }
    set.add(ek);
  };

  for (let t = 0; t < triCount; t++) {
    const a = weldOf[indices[t * 3]];
    const b = weldOf[indices[t * 3 + 1]];
    const c = weldOf[indices[t * 3 + 2]];
    const e0 = edgeKey(a, b);
    const e1 = edgeKey(b, c);
    const e2 = edgeKey(c, a);
    triEdges.push([e0, e1, e2]);
    for (const ek of [e0, e1, e2]) {
      let list = edgeToTris.get(ek);
      if (!list) {
        list = [];
        edgeToTris.set(ek, list);
      }
      list.push(t);
      const [u, v] = parseEdgeKey(ek);
      addVertEdge(u, ek);
      addVertEdge(v, ek);
    }
  }

  return { weldOf, weldVerts, weldPos, edgeToTris, triEdges, vertToEdges };
}

function normalize(x: number, y: number, z: number): [number, number, number] {
  const len = Math.sqrt(x * x + y * y + z * z);
  if (len < 1e-9) return [0, 0, 0];
  return [x / len, y / len, z / len];
}

function dot(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function edgeDir(graph: TopologyGraph, from: number, to: number): [number, number, number] {
  const pf = graph.weldPos[from];
  const pt = graph.weldPos[to];
  return normalize(pt[0] - pf[0], pt[1] - pf[1], pt[2] - pf[2]);
}

function triNormal(graph: TopologyGraph, indices: number[], t: number): [number, number, number] {
  const a = graph.weldPos[graph.weldOf[indices[t * 3]]];
  const b = graph.weldPos[graph.weldOf[indices[t * 3 + 1]]];
  const c = graph.weldPos[graph.weldOf[indices[t * 3 + 2]]];
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
  const cx = c[0] - a[0], cy = c[1] - a[1], cz = c[2] - a[2];
  return normalize(by * cz - bz * cy, bz * cx - bx * cz, bx * cy - by * cx);
}

/** Map welded edges back to raw vertex-index pairs for rendering highlights. */
function weldedEdgeToRawPair(graph: TopologyGraph, ek: string): EdgePair {
  const [wa, wb] = parseEdgeKey(ek);
  return [graph.weldVerts[wa][0], graph.weldVerts[wb][0]];
}

/**
 * Detect an edge loop starting from the selected edge by walking forward
 * and backward along the most collinear connected edge at each vertex.
 */
export function detectEdgeLoop(
  positions: number[],
  indices: number[],
  selectedEdge: EdgePair,
  maxSteps = 128,
): EdgePair[] {
  const graph = buildTopologyGraph(positions, indices);
  const startA = graph.weldOf[selectedEdge[0]];
  const startB = graph.weldOf[selectedEdge[1]];
  if (startA === undefined || startB === undefined || startA === startB) {
    return [selectedEdge];
  }

  const startKey = edgeKey(startA, startB);
  const visited = new Set<string>([startKey]);
  const resultKeys: string[] = [startKey];

  const walk = (prevVert: number, currVert: number) => {
    let prev = prevVert;
    let curr = currVert;
    for (let step = 0; step < maxSteps; step++) {
      const incoming = edgeDir(graph, prev, curr);
      const candidates = graph.vertToEdges.get(curr);
      if (!candidates) break;
      let bestKey: string | null = null;
      let bestNext = -1;
      let bestDot = 0.65; // ~49° collinearity threshold
      for (const ek of candidates) {
        if (visited.has(ek)) continue;
        const [u, v] = parseEdgeKey(ek);
        const nxt = u === curr ? v : u;
        if (nxt === prev) continue;
        const outgoing = edgeDir(graph, curr, nxt);
        const d = dot(incoming, outgoing);
        if (d > bestDot) {
          bestDot = d;
          bestKey = ek;
          bestNext = nxt;
        }
      }
      if (!bestKey || bestNext < 0) break;
      visited.add(bestKey);
      resultKeys.push(bestKey);
      prev = curr;
      curr = bestNext;
    }
  };

  walk(startA, startB);
  walk(startB, startA);

  return resultKeys.map((ek) => weldedEdgeToRawPair(graph, ek));
}

/**
 * Detect an edge ring starting from the selected edge by stepping across
 * adjacent coplanar quad pairs (pairs of triangles sharing a diagonal) or
 * picking the most parallel opposite edge in neighboring faces.
 */
export function detectEdgeRing(
  positions: number[],
  indices: number[],
  selectedEdge: EdgePair,
  maxSteps = 128,
): EdgePair[] {
  const graph = buildTopologyGraph(positions, indices);
  const startA = graph.weldOf[selectedEdge[0]];
  const startB = graph.weldOf[selectedEdge[1]];
  if (startA === undefined || startB === undefined || startA === startB) {
    return [selectedEdge];
  }

  const startKey = edgeKey(startA, startB);
  const visitedEdges = new Set<string>([startKey]);
  const visitedTris = new Set<number>();
  const ringKeys: string[] = [startKey];

  // For a given edge in a triangle, find the most parallel opposite edge on the quad.
  const stepAcross = (currKey: string, initialTri: number) => {
    let ek = currKey;
    let tri = initialTri;
    for (let step = 0; step < maxSteps; step++) {
      if (visitedTris.has(tri)) break;
      visitedTris.add(tri);

      const [ea, eb] = parseEdgeKey(ek);
      const refDir = edgeDir(graph, ea, eb);
      const refNorm = triNormal(graph, indices, tri);

      // Find the other triangle sharing a coplanar diagonal with `tri` (forms a quad).
      const quadTris = [tri];
      let sharedDiag: string | null = null;
      for (const te of graph.triEdges[tri]) {
        if (te === ek) continue;
        const adj = (graph.edgeToTris.get(te) ?? []).filter((nt) => nt !== tri);
        for (const nt of adj) {
          const nNorm = triNormal(graph, indices, nt);
          if (dot(refNorm, nNorm) > 0.92 && !visitedTris.has(nt)) {
            quadTris.push(nt);
            sharedDiag = te;
            break;
          }
        }
        if (quadTris.length === 2) break;
      }

      if (quadTris.length === 2) visitedTris.add(quadTris[1]);

      // Candidate opposite edges: edges in the quad that share no vertex with `ek` or are most parallel.
      let bestKey: string | null = null;
      let bestScore = -1;
      for (const qt of quadTris) {
        for (const ce of graph.triEdges[qt]) {
          if (ce === ek || ce === sharedDiag || visitedEdges.has(ce)) continue;
          const [cu, cv] = parseEdgeKey(ce);
          const sharesEndpoint = cu === ea || cu === eb || cv === ea || cv === eb;
          const candDir = edgeDir(graph, cu, cv);
          const parallel = Math.abs(dot(refDir, candDir));
          const score = parallel + (sharesEndpoint ? -0.35 : 0.25);
          if (score > bestScore && parallel > 0.5) {
            bestScore = score;
            bestKey = ce;
          }
        }
      }

      if (!bestKey) break;
      visitedEdges.add(bestKey);
      ringKeys.push(bestKey);

      const nextTris = (graph.edgeToTris.get(bestKey) ?? []).filter(
        (nt) => !visitedTris.has(nt),
      );
      if (nextTris.length === 0) break;
      ek = bestKey;
      tri = nextTris[0];
    }
  };

  const adjStart = graph.edgeToTris.get(startKey) ?? [];
  for (const t of adjStart) {
    stepAcross(startKey, t);
  }

  return ringKeys.map((ek) => weldedEdgeToRawPair(graph, ek));
}

/**
 * Real Loop Cut: splits every edge in the detected edge ring at the given
 * cut positions (e.g., 1 cut at 0.5 or multiple evenly spaced cuts),
 * creating new vertices, interpolating UVs, and retriangulating all
 * incident triangles so mesh topology is genuinely updated.
 */
export function applyLoopCut(
  geom: EdgeGeometry,
  selectedEdge: EdgePair,
  cuts = 1,
  slideFactor = 0.5,
): { geometry: EdgeGeometry; cutEdgeCount: number; newVertexCount: number } {
  const ring = detectEdgeRing(geom.positions, geom.indices, selectedEdge);
  if (ring.length === 0) {
    throw new Error('Could not detect an edge ring from the selected edge.');
  }

  const numCuts = Math.max(1, Math.min(5, Math.round(cuts)));
  const factors: number[] =
    numCuts === 1
      ? [Math.max(0.05, Math.min(0.95, slideFactor))]
      : Array.from({ length: numCuts }, (_, i) => (i + 1) / (numCuts + 1));

  // Build welded set of ring edges for exact matching on split-normal meshes.
  const graph = buildTopologyGraph(geom.positions, geom.indices);
  const ringEdgeKeys = new Set<string>(
    ring.map(([a, b]) => edgeKey(graph.weldOf[a], graph.weldOf[b])),
  );

  const positions = [...geom.positions];
  const uvs = geom.uvs ? [...geom.uvs] : undefined;
  const newIndices: number[] = [];
  const splitCache = new Map<string, number[]>();
  const initialVertCount = Math.floor(positions.length / 3);

  const getSplitVerts = (va: number, vb: number): number[] => {
    const forward = va < vb;
    const rawKey = forward ? `${va}:${vb}` : `${vb}:${va}`;
    const existing = splitCache.get(rawKey);
    if (existing) {
      return forward ? existing : [...existing].reverse();
    }

    const p0 = forward ? va : vb;
    const p1 = forward ? vb : va;
    const created: number[] = [];
    for (const f of factors) {
      const idx = positions.length / 3;
      positions.push(
        positions[p0 * 3] + (positions[p1 * 3] - positions[p0 * 3]) * f,
        positions[p0 * 3 + 1] + (positions[p1 * 3 + 1] - positions[p0 * 3 + 1]) * f,
        positions[p0 * 3 + 2] + (positions[p1 * 3 + 2] - positions[p0 * 3 + 2]) * f,
      );
      if (uvs) {
        uvs.push(
          uvs[p0 * 2] + (uvs[p1 * 2] - uvs[p0 * 2]) * f,
          uvs[p0 * 2 + 1] + (uvs[p1 * 2 + 1] - uvs[p0 * 2 + 1]) * f,
        );
      }
      created.push(idx);
    }
    splitCache.set(rawKey, created);
    return forward ? created : [...created].reverse();
  };

  const triCount = Math.floor(geom.indices.length / 3);
  for (let t = 0; t < triCount; t++) {
    const a = geom.indices[t * 3];
    const b = geom.indices[t * 3 + 1];
    const c = geom.indices[t * 3 + 2];

    const cutAB = ringEdgeKeys.has(edgeKey(graph.weldOf[a], graph.weldOf[b]));
    const cutBC = ringEdgeKeys.has(edgeKey(graph.weldOf[b], graph.weldOf[c]));
    const cutCA = ringEdgeKeys.has(edgeKey(graph.weldOf[c], graph.weldOf[a]));
    const cutCount = (cutAB ? 1 : 0) + (cutBC ? 1 : 0) + (cutCA ? 1 : 0);

    if (cutCount === 0) {
      newIndices.push(a, b, c);
    } else if (cutCount === 1) {
      // Rotate so the cut edge is (v0, v1) and opposite vertex is v2.
      let v0 = a, v1 = b, v2 = c;
      if (cutBC) { v0 = b; v1 = c; v2 = a; }
      else if (cutCA) { v0 = c; v1 = a; v2 = b; }
      const mids = getSplitVerts(v0, v1);
      const chain = [v0, ...mids, v1];
      for (let i = 0; i < chain.length - 1; i++) {
        newIndices.push(chain[i], chain[i + 1], v2);
      }
    } else if (cutCount === 2) {
      // Rotate so the uncut edge is (v1, v2) and shared cut vertex is v0.
      let v0 = a, v1 = b, v2 = c;
      if (cutAB && cutBC) { v0 = b; v1 = c; v2 = a; }
      else if (cutBC && cutCA) { v0 = c; v1 = a; v2 = b; }
      const left = getSplitVerts(v0, v1);
      const right = getSplitVerts(v0, v2);
      // Tip triangle
      newIndices.push(v0, left[0], right[0]);
      // Strip of quads between cut lines
      for (let i = 0; i < left.length - 1; i++) {
        newIndices.push(left[i], left[i + 1], right[i + 1]);
        newIndices.push(left[i], right[i + 1], right[i]);
      }
      // Base quad
      const last = left.length - 1;
      newIndices.push(left[last], v1, v2);
      newIndices.push(left[last], v2, right[last]);
    } else {
      // All 3 edges cut — fall back to fan split using midpoint of each cut edge.
      const mAB = getSplitVerts(a, b)[0];
      const mBC = getSplitVerts(b, c)[0];
      const mCA = getSplitVerts(c, a)[0];
      newIndices.push(a, mAB, mCA, mAB, b, mBC, mCA, mBC, c, mAB, mBC, mCA);
    }
  }

  return {
    geometry: { positions, indices: newIndices, uvs },
    cutEdgeCount: ringEdgeKeys.size,
    newVertexCount: positions.length / 3 - initialVertCount,
  };
}

/**
 * Edge Sliding: moves vertices belonging to the selected edge (or loop)
 * along their non-loop adjacent edges by `amount` in [-0.9, 0.9].
 */
export function slideEdgeLoop(
  geom: EdgeGeometry,
  edgeList: EdgePair[],
  amount = 0.25,
): EdgeGeometry {
  if (edgeList.length === 0) {
    throw new Error('Select an edge or edge loop first.');
  }
  const factor = Math.max(-0.9, Math.min(0.9, amount));
  const graph = buildTopologyGraph(geom.positions, geom.indices);
  const positions = [...geom.positions];

  const loopEdgeKeys = new Set<string>(
    edgeList.map(([a, b]) => edgeKey(graph.weldOf[a], graph.weldOf[b])),
  );
  const loopWeldedVerts = new Set<number>();
  for (const [a, b] of edgeList) {
    loopWeldedVerts.add(graph.weldOf[a]);
    loopWeldedVerts.add(graph.weldOf[b]);
  }

  for (const wv of loopWeldedVerts) {
    const connected = graph.vertToEdges.get(wv);
    if (!connected) continue;
    const base = graph.weldPos[wv];
    // Slide along the first/average non-loop neighbor edge.
    let dx = 0, dy = 0, dz = 0, count = 0;
    for (const ek of connected) {
      if (loopEdgeKeys.has(ek)) continue;
      const [u, v] = parseEdgeKey(ek);
      const other = u === wv ? v : u;
      const po = graph.weldPos[other];
      dx += po[0] - base[0];
      dy += po[1] - base[1];
      dz += po[2] - base[2];
      count++;
    }
    if (count === 0) continue;
    const shiftX = (dx / count) * factor;
    const shiftY = (dy / count) * factor;
    const shiftZ = (dz / count) * factor;
    // Move all split-normal raw vertices sharing this welded position.
    for (const rv of graph.weldVerts[wv]) {
      positions[rv * 3] += shiftX;
      positions[rv * 3 + 1] += shiftY;
      positions[rv * 3 + 2] += shiftZ;
    }
  }

  return {
    positions,
    indices: [...geom.indices],
    uvs: geom.uvs ? [...geom.uvs] : undefined,
  };
}

/**
 * Edge Subdivision: subdivides one or more selected edges by inserting a
 * midpoint vertex on each edge and splitting every incident triangle into two.
 */
export function subdivideEdges(
  geom: EdgeGeometry,
  edgeList: EdgePair[],
  cuts = 1,
): { geometry: EdgeGeometry; splitCount: number } {
  if (edgeList.length === 0) {
    throw new Error('Select an edge first.');
  }
  const graph = buildTopologyGraph(geom.positions, geom.indices);
  const targetKeys = new Set<string>(
    edgeList.map(([a, b]) => edgeKey(graph.weldOf[a], graph.weldOf[b])),
  );

  const numCuts = Math.max(1, Math.min(5, Math.round(cuts)));
  const factors = Array.from({ length: numCuts }, (_, i) => (i + 1) / (numCuts + 1));

  const positions = [...geom.positions];
  const uvs = geom.uvs ? [...geom.uvs] : undefined;
  const newIndices: number[] = [];
  const cache = new Map<string, number[]>();

  const splitEdge = (va: number, vb: number): number[] => {
    const forward = va < vb;
    const rawKey = forward ? `${va}:${vb}` : `${vb}:${va}`;
    const cached = cache.get(rawKey);
    if (cached) return forward ? cached : [...cached].reverse();
    const p0 = forward ? va : vb;
    const p1 = forward ? vb : va;
    const created: number[] = [];
    for (const f of factors) {
      const idx = positions.length / 3;
      positions.push(
        positions[p0 * 3] + (positions[p1 * 3] - positions[p0 * 3]) * f,
        positions[p0 * 3 + 1] + (positions[p1 * 3 + 1] - positions[p0 * 3 + 1]) * f,
        positions[p0 * 3 + 2] + (positions[p1 * 3 + 2] - positions[p0 * 3 + 2]) * f,
      );
      if (uvs) {
        uvs.push(
          uvs[p0 * 2] + (uvs[p1 * 2] - uvs[p0 * 2]) * f,
          uvs[p0 * 2 + 1] + (uvs[p1 * 2 + 1] - uvs[p0 * 2 + 1]) * f,
        );
      }
      created.push(idx);
    }
    cache.set(rawKey, created);
    return forward ? created : [...created].reverse();
  };

  let splitCount = 0;
  const triCount = Math.floor(geom.indices.length / 3);
  for (let t = 0; t < triCount; t++) {
    const a = geom.indices[t * 3];
    const b = geom.indices[t * 3 + 1];
    const c = geom.indices[t * 3 + 2];
    const hitAB = targetKeys.has(edgeKey(graph.weldOf[a], graph.weldOf[b]));
    const hitBC = targetKeys.has(edgeKey(graph.weldOf[b], graph.weldOf[c]));
    const hitCA = targetKeys.has(edgeKey(graph.weldOf[c], graph.weldOf[a]));
    const hits = (hitAB ? 1 : 0) + (hitBC ? 1 : 0) + (hitCA ? 1 : 0);

    if (hits === 0) {
      newIndices.push(a, b, c);
    } else if (hits === 1) {
      splitCount++;
      let v0 = a, v1 = b, v2 = c;
      if (hitBC) { v0 = b; v1 = c; v2 = a; }
      else if (hitCA) { v0 = c; v1 = a; v2 = b; }
      const mids = splitEdge(v0, v1);
      const chain = [v0, ...mids, v1];
      for (let i = 0; i < chain.length - 1; i++) {
        newIndices.push(chain[i], chain[i + 1], v2);
      }
    } else if (hits === 2) {
      splitCount++;
      let v0 = a, v1 = b, v2 = c;
      if (hitAB && hitBC) { v0 = b; v1 = c; v2 = a; }
      else if (hitBC && hitCA) { v0 = c; v1 = a; v2 = b; }
      const left = splitEdge(v0, v1);
      const right = splitEdge(v0, v2);
      newIndices.push(v0, left[0], right[0]);
      for (let i = 0; i < left.length - 1; i++) {
        newIndices.push(left[i], left[i + 1], right[i + 1]);
        newIndices.push(left[i], right[i + 1], right[i]);
      }
      const last = left.length - 1;
      newIndices.push(left[last], v1, v2, left[last], v2, right[last]);
    } else {
      splitCount++;
      const mAB = splitEdge(a, b)[0];
      const mBC = splitEdge(b, c)[0];
      const mCA = splitEdge(c, a)[0];
      newIndices.push(a, mAB, mCA, mAB, b, mBC, mCA, mBC, c, mAB, mBC, mCA);
    }
  }

  return {
    geometry: { positions, indices: newIndices, uvs },
    splitCount,
  };
}
