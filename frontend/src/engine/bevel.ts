/**
 * APEX Geometry Core — Phase 7 Geometry-Based Bevel System
 *
 * Implements true topology-modifying vertex bevel and edge bevel operations
 * (never replacing the object's bounding box with a rounded cube).
 * Supports segment count, bevel width, profile curve (concave to convex),
 * overlap clamping, and non-destructive preview.
 */

export interface BevelGeometry {
  positions: number[];
  indices: number[];
  uvs?: number[];
}

export type BevelEdgePair = [number, number];

export interface BevelOptions {
  width: number;
  segments: number;
  /** Profile shape: 0.1 = concave, 0.5 = linear chamfer, 0.9 = convex round */
  profile: number;
  clampOverlap: boolean;
}

export interface BevelResult {
  geometry: BevelGeometry;
  clamped: boolean;
  effectiveWidth: number;
  addedVertices: number;
  addedTriangles: number;
}

function posKey(x: number, y: number, z: number, tol = 1e-4): string {
  return `${Math.round(x / tol)}:${Math.round(y / tol)}:${Math.round(z / tol)}`;
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function vecSub(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function vecAdd(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function vecScale(a: [number, number, number], s: number): [number, number, number] {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function vecLen(a: [number, number, number]): number {
  return Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
}

function vecNorm(a: [number, number, number]): [number, number, number] {
  const l = vecLen(a);
  if (l < 1e-9) return [0, 1, 0];
  return [a[0] / l, a[1] / l, a[2] / l];
}

function vecCross(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function vecDot(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Superellipse-style profile interpolation between two endpoints and their corner control point. */
function evalProfile(
  p0: [number, number, number],
  p1: [number, number, number],
  corner: [number, number, number],
  t: number,
  profile: number,
): [number, number, number] {
  // Linear chamfer point
  const lx = p0[0] + (p1[0] - p0[0]) * t;
  const ly = p0[1] + (p1[1] - p0[1]) * t;
  const lz = p0[2] + (p1[2] - p0[2]) * t;
  // Quadratic Bezier toward corner (convex bulge)
  const u = 1 - t;
  const bx = u * u * p0[0] + 2 * u * t * corner[0] + t * t * p1[0];
  const by = u * u * p0[1] + 2 * u * t * corner[1] + t * t * p1[1];
  const bz = u * u * p0[2] + 2 * u * t * corner[2] + t * t * p1[2];
  // Map profile 0.1..0.9 -> blend -0.8..+1.0
  const k = (Math.max(0.05, Math.min(0.95, profile)) - 0.5) * 2.2;
  return [
    lx + (bx - lx) * k,
    ly + (by - ly) * k,
    lz + (bz - lz) * k,
  ];
}

function buildWeldMap(positions: number[]) {
  const vertCount = Math.floor(positions.length / 3);
  const map = new Map<string, number>();
  const weldOf = new Array<number>(vertCount);
  const weldPos: [number, number, number][] = [];
  const weldVerts: number[][] = [];
  for (let i = 0; i < vertCount; i++) {
    const p: [number, number, number] = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
    const key = posKey(p[0], p[1], p[2]);
    let w = map.get(key);
    if (w === undefined) {
      w = weldPos.length;
      map.set(key, w);
      weldPos.push(p);
      weldVerts.push([]);
    }
    weldOf[i] = w;
    weldVerts[w].push(i);
  }
  return { weldOf, weldPos, weldVerts };
}

/**
 * Geometry-based Vertex Bevel.
 * Replaces each selected vertex corner with a clamped chamfer/curved cap
 * connected to its outgoing edges, updating all incident triangles.
 */
export function bevelVertices(
  geom: BevelGeometry,
  vertexIndices: number[],
  options: BevelOptions,
): BevelResult {
  if (vertexIndices.length === 0) {
    throw new Error('Select at least one vertex to bevel.');
  }
  const initVerts = Math.floor(geom.positions.length / 3);
  const initTris = Math.floor(geom.indices.length / 3);
  const segs = Math.max(1, Math.min(8, Math.round(options.segments)));
  const reqWidth = Math.max(0.005, Math.min(2, options.width));
  const { weldOf, weldPos } = buildWeldMap(geom.positions);
  const targetWelds = new Set(vertexIndices.map((v) => weldOf[v]).filter((w) => w !== undefined));

  // Build neighbor welded edges and compute max safe width (clamp overlap).
  const neighbors = new Map<number, Set<number>>();
  let minEdgeLen = Infinity;
  for (let t = 0; t < initTris; t++) {
    const ws = [weldOf[geom.indices[t * 3]], weldOf[geom.indices[t * 3 + 1]], weldOf[geom.indices[t * 3 + 2]]];
    for (let k = 0; k < 3; k++) {
      const a = ws[k], b = ws[(k + 1) % 3];
      if (!neighbors.has(a)) neighbors.set(a, new Set());
      if (!neighbors.has(b)) neighbors.set(b, new Set());
      neighbors.get(a)!.add(b);
      neighbors.get(b)!.add(a);
      if (targetWelds.has(a) || targetWelds.has(b)) {
        const len = vecLen(vecSub(weldPos[b], weldPos[a]));
        if (len > 1e-6 && len < minEdgeLen) minEdgeLen = len;
      }
    }
  }

  let effectiveWidth = reqWidth;
  let clamped = false;
  if (options.clampOverlap && Number.isFinite(minEdgeLen)) {
    const maxSafe = minEdgeLen * 0.45;
    if (effectiveWidth > maxSafe) {
      effectiveWidth = Math.max(0.002, maxSafe);
      clamped = true;
    }
  }

  const positions = [...geom.positions];
  const uvs = geom.uvs ? [...geom.uvs] : undefined;
  const newIndices: number[] = [];

  // Cache new corner vertex created when retreating raw vertex `v` along welded edge `(wA -> wB)`
  const offsetCache = new Map<string, number>();
  const getCornerVert = (v: number, towardWeld: number): number => {
    const key = `${v}->${towardWeld}`;
    const cached = offsetCache.get(key);
    if (cached !== undefined) return cached;
    const p: [number, number, number] = [geom.positions[v * 3], geom.positions[v * 3 + 1], geom.positions[v * 3 + 2]];
    const dir = vecSub(weldPos[towardWeld], p);
    const len = vecLen(dir);
    const dist = Math.min(effectiveWidth, len * 0.48);
    const np = len > 1e-6 ? vecAdd(p, vecScale(dir, dist / len)) : p;
    const idx = positions.length / 3;
    positions.push(np[0], np[1], np[2]);
    if (uvs && geom.uvs) {
      uvs.push(geom.uvs[v * 2], geom.uvs[v * 2 + 1]);
    }
    offsetCache.set(key, idx);
    return idx;
  };

  // Track cap segments per beveled welded vertex for closing the hole.
  const capEdges = new Map<number, [number, number][]>();

  for (let t = 0; t < initTris; t++) {
    const raw = [geom.indices[t * 3], geom.indices[t * 3 + 1], geom.indices[t * 3 + 2]];
    const ws = [weldOf[raw[0]], weldOf[raw[1]], weldOf[raw[2]]];
    const hitMask = ws.map((w) => targetWelds.has(w));
    const hits = (hitMask[0] ? 1 : 0) + (hitMask[1] ? 1 : 0) + (hitMask[2] ? 1 : 0);

    if (hits === 0) {
      newIndices.push(raw[0], raw[1], raw[2]);
      continue;
    }

    // Build replacement polygon around the triangle cutting each beveled corner.
    const poly: number[] = [];
    for (let k = 0; k < 3; k++) {
      const prev = (k + 2) % 3;
      const next = (k + 1) % 3;
      if (!hitMask[k]) {
        poly.push(raw[k]);
      } else {
        const cIn = getCornerVert(raw[k], ws[prev]);
        const cOut = getCornerVert(raw[k], ws[next]);
        const pIn: [number, number, number] = [positions[cIn * 3], positions[cIn * 3 + 1], positions[cIn * 3 + 2]];
        const pOut: [number, number, number] = [positions[cOut * 3], positions[cOut * 3 + 1], positions[cOut * 3 + 2]];
        const cornerPos = weldPos[ws[k]];

        const arc: number[] = [cIn];
        for (let s = 1; s < segs; s++) {
          const ap = evalProfile(pIn, pOut, cornerPos, s / segs, options.profile);
          const ai = positions.length / 3;
          positions.push(ap[0], ap[1], ap[2]);
          if (uvs && geom.uvs) {
            uvs.push(geom.uvs[raw[k] * 2], geom.uvs[raw[k] * 2 + 1]);
          }
          arc.push(ai);
        }
        arc.push(cOut);
        poly.push(...arc);

        if (!capEdges.has(ws[k])) capEdges.set(ws[k], []);
        for (let s = 0; s < arc.length - 1; s++) {
          capEdges.get(ws[k])!.push([arc[s], arc[s + 1]]);
        }
      }
    }

    // Fan triangulate resulting polygon preserving original winding.
    for (let i = 1; i < poly.length - 1; i++) {
      newIndices.push(poly[0], poly[i], poly[i + 1]);
    }
  }

  // Cap each beveled vertex corner with a centroid fan facing outward along the original corner normal.
  for (const [w, edges] of capEdges.entries()) {
    if (edges.length === 0) continue;
    let cx = 0, cy = 0, cz = 0;
    let count = 0;
    for (const [a, b] of edges) {
      cx += positions[a * 3] + positions[b * 3];
      cy += positions[a * 3 + 1] + positions[b * 3 + 1];
      cz += positions[a * 3 + 2] + positions[b * 3 + 2];
      count += 2;
    }
    cx /= count; cy /= count; cz /= count;
    const centerIdx = positions.length / 3;
    // Slight profile bulge toward original corner position
    const orig = weldPos[w];
    const bulge = Math.max(-0.4, Math.min(0.8, (options.profile - 0.5) * 1.4));
    positions.push(
      cx + (orig[0] - cx) * bulge,
      cy + (orig[1] - cy) * bulge,
      cz + (orig[2] - cz) * bulge,
    );
    if (uvs) uvs.push(0.5, 0.5);

    for (const [a, b] of edges) {
      // Reversed edge order so cap faces outward away from interior
      newIndices.push(b, a, centerIdx);
    }
  }

  return {
    geometry: { positions, indices: newIndices, uvs },
    clamped,
    effectiveWidth,
    addedVertices: positions.length / 3 - initVerts,
    addedTriangles: newIndices.length / 3 - initTris,
  };
}

/**
 * Geometry-based Edge Bevel.
 * Splits each target edge into a chamfered/rounded bevel strip with the
 * requested width, segment count, and profile curve.
 */
export function bevelEdges(
  geom: BevelGeometry,
  edgePairs: BevelEdgePair[],
  options: BevelOptions,
): BevelResult {
  if (edgePairs.length === 0) {
    throw new Error('Select at least one edge to bevel.');
  }
  const initVerts = Math.floor(geom.positions.length / 3);
  const initTris = Math.floor(geom.indices.length / 3);
  const segs = Math.max(1, Math.min(8, Math.round(options.segments)));
  const reqWidth = Math.max(0.005, Math.min(2, options.width));
  const { weldOf, weldPos } = buildWeldMap(geom.positions);

  const targetKeys = new Set(edgePairs.map(([a, b]) => edgeKey(weldOf[a], weldOf[b])));

  // Compute triangle normals and minimum adjacent edge length for clampOverlap.
  const triNorms: [number, number, number][] = [];
  let minAdjLen = Infinity;
  for (let t = 0; t < initTris; t++) {
    const a = geom.indices[t * 3];
    const b = geom.indices[t * 3 + 1];
    const c = geom.indices[t * 3 + 2];
    const pa: [number, number, number] = [geom.positions[a * 3], geom.positions[a * 3 + 1], geom.positions[a * 3 + 2]];
    const pb: [number, number, number] = [geom.positions[b * 3], geom.positions[b * 3 + 1], geom.positions[b * 3 + 2]];
    const pc: [number, number, number] = [geom.positions[c * 3], geom.positions[c * 3 + 1], geom.positions[c * 3 + 2]];
    triNorms.push(vecNorm(vecCross(vecSub(pb, pa), vecSub(pc, pa))));

    const ws = [weldOf[a], weldOf[b], weldOf[c]];
    const hasTarget =
      targetKeys.has(edgeKey(ws[0], ws[1])) ||
      targetKeys.has(edgeKey(ws[1], ws[2])) ||
      targetKeys.has(edgeKey(ws[2], ws[0]));
    if (hasTarget) {
      for (let k = 0; k < 3; k++) {
        const ek = edgeKey(ws[k], ws[(k + 1) % 3]);
        if (!targetKeys.has(ek)) {
          const l = vecLen(vecSub(weldPos[ws[(k + 1) % 3]], weldPos[ws[k]]));
          if (l > 1e-6 && l < minAdjLen) minAdjLen = l;
        }
      }
    }
  }

  let effectiveWidth = reqWidth;
  let clamped = false;
  if (options.clampOverlap && Number.isFinite(minAdjLen)) {
    const maxSafe = minAdjLen * 0.45;
    if (effectiveWidth > maxSafe) {
      effectiveWidth = Math.max(0.002, maxSafe);
      clamped = true;
    }
  }

  const positions = [...geom.positions];
  const uvs = geom.uvs ? [...geom.uvs] : undefined;
  const newIndices: number[] = [];

  // Record beveled edge strips so adjacent faces are stitched with multi-segment curves.
  const bevelSides = new Map<string, { a: number; b: number; origA: [number, number, number]; origB: [number, number, number]; normal: [number, number, number] }[]>();

  for (let t = 0; t < initTris; t++) {
    const raw = [geom.indices[t * 3], geom.indices[t * 3 + 1], geom.indices[t * 3 + 2]];
    const ws = [weldOf[raw[0]], weldOf[raw[1]], weldOf[raw[2]]];
    const edges = [
      edgeKey(ws[0], ws[1]),
      edgeKey(ws[1], ws[2]),
      edgeKey(ws[2], ws[0]),
    ];
    const hitCount = edges.filter((ek) => targetKeys.has(ek)).length;

    if (hitCount === 0) {
      newIndices.push(raw[0], raw[1], raw[2]);
      continue;
    }

    // Offset vertices that sit on a targeted edge inward toward the triangle centroid.
    const pts: [number, number, number][] = raw.map((vi) => [
      geom.positions[vi * 3],
      geom.positions[vi * 3 + 1],
      geom.positions[vi * 3 + 2],
    ]);
    const centroid: [number, number, number] = [
      (pts[0][0] + pts[1][0] + pts[2][0]) / 3,
      (pts[0][1] + pts[1][1] + pts[2][1]) / 3,
      (pts[0][2] + pts[1][2] + pts[2][2]) / 3,
    ];

    const onTargetVert = [
      targetKeys.has(edges[0]) || targetKeys.has(edges[2]),
      targetKeys.has(edges[0]) || targetKeys.has(edges[1]),
      targetKeys.has(edges[1]) || targetKeys.has(edges[2]),
    ];

    const remapped = raw.map((vi, k) => {
      if (!onTargetVert[k]) return vi;
      const toC = vecSub(centroid, pts[k]);
      const d = vecLen(toC);
      const step = Math.min(effectiveWidth, d * 0.48);
      const np = d > 1e-6 ? vecAdd(pts[k], vecScale(toC, step / d)) : pts[k];
      const idx = positions.length / 3;
      positions.push(np[0], np[1], np[2]);
      if (uvs && geom.uvs) {
        uvs.push(geom.uvs[vi * 2], geom.uvs[vi * 2 + 1]);
      }
      return idx;
    });

    newIndices.push(remapped[0], remapped[1], remapped[2]);

    for (let k = 0; k < 3; k++) {
      const ek = edges[k];
      if (!targetKeys.has(ek)) continue;
      const nk = (k + 1) % 3;
      if (!bevelSides.has(ek)) bevelSides.set(ek, []);
      bevelSides.get(ek)!.push({
        a: remapped[k],
        b: remapped[nk],
        origA: pts[k],
        origB: pts[nk],
        normal: triNorms[t],
      });
    }
  }

  // Bridge each beveled edge's two offset sides with `segs` profile-curved quad strips.
  for (const sides of bevelSides.values()) {
    if (sides.length < 2) continue;
    const s0 = sides[0];
    const s1 = sides[1];

    // Match orientation so s0.a pairs with s1.b and s0.b pairs with s1.a (opposite winding).
    const p0a: [number, number, number] = [positions[s0.a * 3], positions[s0.a * 3 + 1], positions[s0.a * 3 + 2]];
    const p0b: [number, number, number] = [positions[s0.b * 3], positions[s0.b * 3 + 1], positions[s0.b * 3 + 2]];
    const p1a: [number, number, number] = [positions[s1.a * 3], positions[s1.a * 3 + 1], positions[s1.a * 3 + 2]];
    const p1b: [number, number, number] = [positions[s1.b * 3], positions[s1.b * 3 + 1], positions[s1.b * 3 + 2]];

    const dDirect = vecLen(vecSub(p0a, p1a)) + vecLen(vecSub(p0b, p1b));
    const dSwap = vecLen(vecSub(p0a, p1b)) + vecLen(vecSub(p0b, p1a));
    const endA = dSwap < dDirect ? s1.b : s1.a;
    const endB = dSwap < dDirect ? s1.a : s1.b;
    const pEndA: [number, number, number] = [positions[endA * 3], positions[endA * 3 + 1], positions[endA * 3 + 2]];
    const pEndB: [number, number, number] = [positions[endB * 3], positions[endB * 3 + 1], positions[endB * 3 + 2]];

    const rowsA: number[] = [s0.a];
    const rowsB: number[] = [s0.b];
    for (let s = 1; s < segs; s++) {
      const t = s / segs;
      const pa = evalProfile(p0a, pEndA, s0.origA, t, options.profile);
      const pb = evalProfile(p0b, pEndB, s0.origB, t, options.profile);
      const ia = positions.length / 3;
      positions.push(pa[0], pa[1], pa[2]);
      const ib = positions.length / 3;
      positions.push(pb[0], pb[1], pb[2]);
      if (uvs) {
        uvs.push(t, 0, t, 1);
      }
      rowsA.push(ia);
      rowsB.push(ib);
    }
    rowsA.push(endA);
    rowsB.push(endB);

    const avgNorm = vecNorm(vecAdd(s0.normal, s1.normal));
    for (let s = 0; s < segs; s++) {
      const a0 = rowsA[s], b0 = rowsB[s];
      const a1 = rowsA[s + 1], b1 = rowsB[s + 1];
      // Orient quad consistently with average adjacent face normal
      const pa0: [number, number, number] = [positions[a0 * 3], positions[a0 * 3 + 1], positions[a0 * 3 + 2]];
      const pb0: [number, number, number] = [positions[b0 * 3], positions[b0 * 3 + 1], positions[b0 * 3 + 2]];
      const pa1: [number, number, number] = [positions[a1 * 3], positions[a1 * 3 + 1], positions[a1 * 3 + 2]];
      const fn = vecCross(vecSub(pb0, pa0), vecSub(pa1, pa0));
      if (vecDot(fn, avgNorm) >= 0) {
        newIndices.push(a0, b0, b1, a0, b1, a1);
      } else {
        newIndices.push(a0, b1, b0, a0, a1, b1);
      }
    }
  }

  return {
    geometry: { positions, indices: newIndices, uvs },
    clamped,
    effectiveWidth,
    addedVertices: positions.length / 3 - initVerts,
    addedTriangles: newIndices.length / 3 - initTris,
  };
}
