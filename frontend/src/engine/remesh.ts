/**
 * APEX Geometry Core — Phase 9 Remeshing, Decimation & Catmull-Clark Subdivision
 *
 * Implements:
 * - Sparse voxel surface remeshing with Laplacian silhouette smoothing
 * - Adaptive vertex-clustering mesh decimation (target count or %)
 * - Catmull-Clark subdivision (levels 1-3) with smooth normal recomputation
 */

import { computeWeightedNormals } from './normals';

export interface RemeshGeometry {
  positions: number[];
  indices: number[];
  uvs?: number[];
  normals?: number[];
}

export interface RemeshResult {
  geometry: RemeshGeometry;
  originalTriangles: number;
  resultTriangles: number;
  voxelCount?: number;
  clamped?: boolean;
}

function posKey(x: number, y: number, z: number, tol = 1e-4): string {
  return `${Math.round(x / tol)}:${Math.round(y / tol)}:${Math.round(z / tol)}`;
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function getBounds(positions: number[]) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

/**
 * Sparse Voxel Remeshing.
 * Samples input triangles into a 3D voxel occupancy grid, extracts exposed
 * boundary faces, welds vertices, applies one light smoothing pass to preserve
 * the original curved shape, and recalculates weighted normals.
 */
export function voxelRemesh(
  geom: RemeshGeometry,
  requestedVoxelSize = 0.18,
  smoothIterations = 1,
): RemeshResult {
  const originalTriangles = Math.floor(geom.indices.length / 3);
  if (originalTriangles === 0) {
    throw new Error('Cannot remesh an empty geometry.');
  }

  const b = getBounds(geom.positions);
  const maxSpan = Math.max(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ, 1e-3);
  // Keep grid bounded for responsive browser execution (~36 voxels across max axis)
  const minSafeVoxel = maxSpan / 36;
  let voxelSize = Math.max(0.02, requestedVoxelSize);
  let clamped = false;
  if (voxelSize < minSafeVoxel) {
    voxelSize = minSafeVoxel;
    clamped = true;
  }

  const voxels = new Set<string>();
  const vKey = (ix: number, iy: number, iz: number) => `${ix}:${iy}:${iz}`;
  const mark = (x: number, y: number, z: number) => {
    voxels.add(
      vKey(
        Math.floor((x - b.minX) / voxelSize),
        Math.floor((y - b.minY) / voxelSize),
        Math.floor((z - b.minZ) / voxelSize),
      ),
    );
  };

  // Sample each triangle surface densely relative to voxelSize
  for (let t = 0; t < originalTriangles; t++) {
    const a = geom.indices[t * 3];
    const bIdx = geom.indices[t * 3 + 1];
    const c = geom.indices[t * 3 + 2];
    const ax = geom.positions[a * 3], ay = geom.positions[a * 3 + 1], az = geom.positions[a * 3 + 2];
    const bx = geom.positions[bIdx * 3], by = geom.positions[bIdx * 3 + 1], bz = geom.positions[bIdx * 3 + 2];
    const cx = geom.positions[c * 3], cy = geom.positions[c * 3 + 1], cz = geom.positions[c * 3 + 2];

    const e1 = Math.hypot(bx - ax, by - ay, bz - az);
    const e2 = Math.hypot(cx - ax, cy - ay, cz - az);
    const e3 = Math.hypot(cx - bx, cy - by, cz - bz);
    const steps = Math.max(1, Math.min(12, Math.ceil(Math.max(e1, e2, e3) / (voxelSize * 0.7))));

    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps - i; j++) {
        const u = i / steps;
        const v = j / steps;
        const w = 1 - u - v;
        mark(
          ax * w + bx * u + cx * v,
          ay * w + by * u + cy * v,
          az * w + bz * u + cz * v,
        );
      }
    }
  }

  // Extract exposed faces for each occupied voxel
  const positions: number[] = [];
  const indices: number[] = [];
  const vertMap = new Map<string, number>();

  const getVert = (ix: number, iy: number, iz: number): number => {
    const k = vKey(ix, iy, iz);
    const existing = vertMap.get(k);
    if (existing !== undefined) return existing;
    const idx = positions.length / 3;
    positions.push(
      b.minX + ix * voxelSize,
      b.minY + iy * voxelSize,
      b.minZ + iz * voxelSize,
    );
    vertMap.set(k, idx);
    return idx;
  };

  // 6 face definitions: neighbor delta + 4 corner offsets (CCW outward winding)
  const faces: { d: [number, number, number]; corners: [number, number, number][] }[] = [
    { d: [1, 0, 0], corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
    { d: [-1, 0, 0], corners: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]] },
    { d: [0, 1, 0], corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] },
    { d: [0, -1, 0], corners: [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]] },
    { d: [0, 0, 1], corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
    { d: [0, 0, -1], corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]] },
  ];

  for (const key of voxels) {
    const [ix, iy, iz] = key.split(':').map(Number);
    for (const f of faces) {
      if (voxels.has(vKey(ix + f.d[0], iy + f.d[1], iz + f.d[2]))) continue;
      const q = f.corners.map(([cx, cy, cz]) => getVert(ix + cx, iy + cy, iz + cz));
      indices.push(q[0], q[1], q[2], q[0], q[2], q[3]);
    }
  }

  // Light Laplacian smoothing pass to soften stair-stepping while preserving silhouette
  const vertCount = Math.floor(positions.length / 3);
  if (smoothIterations > 0 && vertCount > 0) {
    const adj: Set<number>[] = Array.from({ length: vertCount }, () => new Set<number>());
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t], bIdx = indices[t + 1], c = indices[t + 2];
      adj[a].add(bIdx); adj[a].add(c);
      adj[bIdx].add(a); adj[bIdx].add(c);
      adj[c].add(a); adj[c].add(bIdx);
    }
    for (let iter = 0; iter < smoothIterations; iter++) {
      const snap = [...positions];
      for (let i = 0; i < vertCount; i++) {
        const nbs = adj[i];
        if (nbs.size === 0) continue;
        let ax = 0, ay = 0, az = 0;
        for (const nb of nbs) {
          ax += snap[nb * 3];
          ay += snap[nb * 3 + 1];
          az += snap[nb * 3 + 2];
        }
        ax /= nbs.size; ay /= nbs.size; az /= nbs.size;
        positions[i * 3] += (ax - snap[i * 3]) * 0.45;
        positions[i * 3 + 1] += (ay - snap[i * 3 + 1]) * 0.45;
        positions[i * 3 + 2] += (az - snap[i * 3 + 2]) * 0.45;
      }
    }
  }

  const geometry = computeWeightedNormals({ positions, indices });
  return {
    geometry,
    originalTriangles,
    resultTriangles: Math.floor(geometry.indices.length / 3),
    voxelCount: voxels.size,
    clamped,
  };
}

/**
 * Adaptive Vertex-Clustering Decimation.
 * Reduces triangle count toward `targetTriangles` or `ratio` (0.1..0.95)
 * by grouping vertices into spatial cells and collapsing degenerate triangles.
 */
export function decimateMesh(
  geom: RemeshGeometry,
  options: { targetTriangles?: number; ratio?: number },
): RemeshResult {
  const originalTriangles = Math.floor(geom.indices.length / 3);
  if (originalTriangles <= 4) {
    return {
      geometry: computeWeightedNormals({ ...geom }),
      originalTriangles,
      resultTriangles: originalTriangles,
    };
  }

  const target =
    options.targetTriangles !== undefined
      ? Math.max(4, Math.min(originalTriangles, Math.round(options.targetTriangles)))
      : Math.max(4, Math.round(originalTriangles * Math.max(0.05, Math.min(0.95, options.ratio ?? 0.5))));

  if (target >= originalTriangles) {
    return {
      geometry: computeWeightedNormals({ ...geom }),
      originalTriangles,
      resultTriangles: originalTriangles,
    };
  }

  const b = getBounds(geom.positions);
  const maxSpan = Math.max(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ, 1e-3);

  const clusterAt = (cellSize: number): RemeshGeometry => {
    const vertCount = Math.floor(geom.positions.length / 3);
    const buckets = new Map<string, { sx: number; sy: number; sz: number; su: number; sv: number; count: number; id: number }>();
    const remap = new Array<number>(vertCount);

    for (let i = 0; i < vertCount; i++) {
      const x = geom.positions[i * 3];
      const y = geom.positions[i * 3 + 1];
      const z = geom.positions[i * 3 + 2];
      const k = `${Math.floor((x - b.minX) / cellSize)}:${Math.floor((y - b.minY) / cellSize)}:${Math.floor((z - b.minZ) / cellSize)}`;
      let bucket = buckets.get(k);
      if (!bucket) {
        bucket = { sx: 0, sy: 0, sz: 0, su: 0, sv: 0, count: 0, id: buckets.size };
        buckets.set(k, bucket);
      }
      bucket.sx += x;
      bucket.sy += y;
      bucket.sz += z;
      if (geom.uvs) {
        bucket.su += geom.uvs[i * 2] ?? 0;
        bucket.sv += geom.uvs[i * 2 + 1] ?? 0;
      }
      bucket.count++;
      remap[i] = bucket.id;
    }

    const positions = new Array<number>(buckets.size * 3);
    const uvs: number[] | undefined = geom.uvs ? new Array<number>(buckets.size * 2) : undefined;
    for (const bucket of buckets.values()) {
      positions[bucket.id * 3] = bucket.sx / bucket.count;
      positions[bucket.id * 3 + 1] = bucket.sy / bucket.count;
      positions[bucket.id * 3 + 2] = bucket.sz / bucket.count;
      if (uvs) {
        uvs[bucket.id * 2] = bucket.su / bucket.count;
        uvs[bucket.id * 2 + 1] = bucket.sv / bucket.count;
      }
    }

    const indices: number[] = [];
    for (let t = 0; t < originalTriangles; t++) {
      const a = remap[geom.indices[t * 3]];
      const c = remap[geom.indices[t * 3 + 2]];
      const d = remap[geom.indices[t * 3 + 1]];
      if (a !== d && d !== c && c !== a) {
        indices.push(a, d, c);
      }
    }

    return { positions, indices, uvs };
  };

  // Binary search cell size to land close to requested target triangle count
  let lo = maxSpan * 0.002;
  let hi = maxSpan * 0.65;
  let best = clusterAt(lo);
  let bestDiff = Math.abs(Math.floor(best.indices.length / 3) - target);

  for (let iter = 0; iter < 12; iter++) {
    const mid = (lo + hi) * 0.5;
    const cand = clusterAt(mid);
    const tris = Math.floor(cand.indices.length / 3);
    const diff = Math.abs(tris - target);
    if (tris >= 4 && diff < bestDiff) {
      best = cand;
      bestDiff = diff;
    }
    if (tris > target) lo = mid;
    else hi = mid;
  }

  const geometry = computeWeightedNormals(best);
  return {
    geometry,
    originalTriangles,
    resultTriangles: Math.floor(geometry.indices.length / 3),
  };
}

/**
 * Catmull-Clark Subdivision (triangle-adapted).
 * Computes face points, edge points, and smoothed original vertex positions,
 * subdividing each face cleanly across `levels` (1..3) with safety cap.
 */
export function catmullClarkSubdivide(
  geom: RemeshGeometry,
  levels = 1,
): RemeshResult {
  const originalTriangles = Math.floor(geom.indices.length / 3);
  const steps = Math.max(1, Math.min(3, Math.round(levels)));
  let cur: RemeshGeometry = {
    positions: [...geom.positions],
    indices: [...geom.indices],
    uvs: geom.uvs ? [...geom.uvs] : undefined,
  };
  let clamped = false;

  for (let lvl = 0; lvl < steps; lvl++) {
    const triCount = Math.floor(cur.indices.length / 3);
    if (triCount > 4000) {
      clamped = true;
      break;
    }

    const vertCount = Math.floor(cur.positions.length / 3);
    // Weld positions so split-normal primitives smooth continuously across faces
    const weldMap = new Map<string, number>();
    const weldOf = new Array<number>(vertCount);
    const weldPos: [number, number, number][] = [];
    for (let i = 0; i < vertCount; i++) {
      const k = posKey(cur.positions[i * 3], cur.positions[i * 3 + 1], cur.positions[i * 3 + 2]);
      let w = weldMap.get(k);
      if (w === undefined) {
        w = weldPos.length;
        weldMap.set(k, w);
        weldPos.push([cur.positions[i * 3], cur.positions[i * 3 + 1], cur.positions[i * 3 + 2]]);
      }
      weldOf[i] = w;
    }

    // 1. Face points
    const facePts: [number, number, number][] = [];
    const vertAdjFaces: number[][] = Array.from({ length: weldPos.length }, () => []);
    const edgeFaces = new Map<string, number[]>();
    const edgeEndpoints = new Map<string, [number, number]>();

    for (let t = 0; t < triCount; t++) {
      const wa = weldOf[cur.indices[t * 3]];
      const wb = weldOf[cur.indices[t * 3 + 1]];
      const wc = weldOf[cur.indices[t * 3 + 2]];
      const pa = weldPos[wa], pb = weldPos[wb], pc = weldPos[wc];
      facePts.push([
        (pa[0] + pb[0] + pc[0]) / 3,
        (pa[1] + pb[1] + pc[1]) / 3,
        (pa[2] + pb[2] + pc[2]) / 3,
      ]);
      vertAdjFaces[wa].push(t);
      vertAdjFaces[wb].push(t);
      vertAdjFaces[wc].push(t);
      for (const [u, v] of [[wa, wb], [wb, wc], [wc, wa]] as [number, number][]) {
        const ek = edgeKey(u, v);
        if (!edgeFaces.has(ek)) {
          edgeFaces.set(ek, []);
          edgeEndpoints.set(ek, [u, v]);
        }
        edgeFaces.get(ek)!.push(t);
      }
    }

    // 2. Edge points & vertex-edge adjacency
    const edgePts = new Map<string, [number, number, number]>();
    const vertAdjEdges: string[][] = Array.from({ length: weldPos.length }, () => []);
    for (const [ek, fs] of edgeFaces.entries()) {
      const [u, v] = edgeEndpoints.get(ek)!;
      const pu = weldPos[u], pv = weldPos[v];
      if (fs.length === 2) {
        const f0 = facePts[fs[0]], f1 = facePts[fs[1]];
        edgePts.set(ek, [
          (pu[0] + pv[0] + f0[0] + f1[0]) / 4,
          (pu[1] + pv[1] + f0[1] + f1[1]) / 4,
          (pu[2] + pv[2] + f0[2] + f1[2]) / 4,
        ]);
      } else {
        edgePts.set(ek, [(pu[0] + pv[0]) / 2, (pu[1] + pv[1]) / 2, (pu[2] + pv[2]) / 2]);
      }
      vertAdjEdges[u].push(ek);
      vertAdjEdges[v].push(ek);
    }

    // 3. Smoothed original welded vertex positions: (F + 2R + (n-3)P) / n
    const nextWeldPos: [number, number, number][] = weldPos.map((p, w) => {
      const fs = vertAdjFaces[w];
      const es = vertAdjEdges[w];
      const n = es.length;
      if (n < 3 || fs.length === 0) return p;

      let fx = 0, fy = 0, fz = 0;
      for (const fi of fs) {
        fx += facePts[fi][0]; fy += facePts[fi][1]; fz += facePts[fi][2];
      }
      fx /= fs.length; fy /= fs.length; fz /= fs.length;

      let rx = 0, ry = 0, rz = 0;
      for (const ek of es) {
        const [u, v] = edgeEndpoints.get(ek)!;
        rx += (weldPos[u][0] + weldPos[v][0]) / 2;
        ry += (weldPos[u][1] + weldPos[v][1]) / 2;
        rz += (weldPos[u][2] + weldPos[v][2]) / 2;
      }
      rx /= n; ry /= n; rz /= n;

      return [
        (fx + 2 * rx + (n - 3) * p[0]) / n,
        (fy + 2 * ry + (n - 3) * p[1]) / n,
        (fz + 2 * rz + (n - 3) * p[2]) / n,
      ];
    });

    // 4. Emit subdivided mesh (each triangle -> 3 quads -> 6 triangles)
    const positions: number[] = [];
    for (const wp of nextWeldPos) positions.push(wp[0], wp[1], wp[2]);
    const faceBase = positions.length / 3;
    for (const fp of facePts) positions.push(fp[0], fp[1], fp[2]);
    const edgeIdx = new Map<string, number>();
    for (const [ek, ep] of edgePts.entries()) {
      edgeIdx.set(ek, positions.length / 3);
      positions.push(ep[0], ep[1], ep[2]);
    }

    const indices: number[] = [];
    for (let t = 0; t < triCount; t++) {
      const wa = weldOf[cur.indices[t * 3]];
      const wb = weldOf[cur.indices[t * 3 + 1]];
      const wc = weldOf[cur.indices[t * 3 + 2]];
      const f = faceBase + t;
      const eAB = edgeIdx.get(edgeKey(wa, wb))!;
      const eBC = edgeIdx.get(edgeKey(wb, wc))!;
      const eCA = edgeIdx.get(edgeKey(wc, wa))!;
      // 3 quads around the face point, triangulated cleanly
      indices.push(
        wa, eAB, f, wa, f, eCA,
        wb, eBC, f, wb, f, eAB,
        wc, eCA, f, wc, f, eBC,
      );
    }

    cur = { positions, indices };
  }

  const geometry = computeWeightedNormals(cur);
  return {
    geometry,
    originalTriangles,
    resultTriangles: Math.floor(geometry.indices.length / 3),
    clamped,
  };
}
