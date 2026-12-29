/**
 * APEX Geometry Core — Phase 8 Continuous Brush-Based Sculpting Engine
 *
 * Implements 9 brushes: Draw, Inflate, Smooth, Grab, Flatten, Pinch, Crease,
 * Clay, and Scrape with SpatialHash3D acceleration, falloff curves,
 * X/Y/Z symmetry, stylus pressure support, brush inversion, and mesh density info.
 */

import { SpatialHash3D } from './spatialHash';

export type SculptBrush =
  | 'draw'
  | 'inflate'
  | 'smooth'
  | 'grab'
  | 'flatten'
  | 'pinch'
  | 'crease'
  | 'clay'
  | 'scrape';

export type SculptFalloff = 'smooth' | 'sharp' | 'linear' | 'constant';

export interface SculptSymmetry {
  x: boolean;
  y: boolean;
  z: boolean;
}

export interface SculptStrokeParams {
  brush: SculptBrush;
  center: [number, number, number];
  normal: [number, number, number];
  /** World/local-space drag delta for Grab brush */
  delta?: [number, number, number];
  radius: number;
  strength: number;
  falloff: SculptFalloff;
  symmetry: SculptSymmetry;
  invert: boolean;
  /** Stylus pressure (0..1), defaults to 1.0 */
  pressure?: number;
}

export interface MeshDensityInfo {
  vertices: number;
  triangles: number;
  surfaceArea: number;
  avgEdgeLength: number;
  trianglesPerUnitArea: number;
}

export interface SculptGeometryState {
  positions: number[];
  indices: number[];
  normals?: number[];
  uvs?: number[];
}

export function evalFalloff(dist: number, radius: number, curve: SculptFalloff): number {
  const t = Math.max(0, Math.min(1, dist / Math.max(1e-5, radius)));
  const inv = 1 - t;
  switch (curve) {
    case 'constant':
      return t <= 0.92 ? 1 : inv / 0.08;
    case 'linear':
      return inv;
    case 'sharp':
      return inv * inv * inv;
    case 'smooth':
    default:
      return inv * inv * (3 - 2 * inv);
  }
}

/** Build vertex-to-neighbor adjacency lists for fast Laplacian smoothing during drags. */
export function buildVertexAdjacency(indices: number[], vertCount: number): number[][] {
  const sets: Set<number>[] = Array.from({ length: vertCount }, () => new Set<number>());
  const triCount = Math.floor(indices.length / 3);
  for (let t = 0; t < triCount; t++) {
    const a = indices[t * 3];
    const b = indices[t * 3 + 1];
    const c = indices[t * 3 + 2];
    if (a < vertCount && b < vertCount && c < vertCount) {
      sets[a].add(b); sets[a].add(c);
      sets[b].add(a); sets[b].add(c);
      sets[c].add(a); sets[c].add(b);
    }
  }
  return sets.map((s) => Array.from(s));
}

/** Compute quick per-vertex normals when not cached. */
export function computeVertexNormalsFast(positions: number[], indices: number[]): number[] {
  const vertCount = Math.floor(positions.length / 3);
  const normals = new Array<number>(vertCount * 3).fill(0);
  const triCount = Math.floor(indices.length / 3);
  for (let t = 0; t < triCount; t++) {
    const ia = indices[t * 3], ib = indices[t * 3 + 1], ic = indices[t * 3 + 2];
    const ux = positions[ib * 3] - positions[ia * 3];
    const uy = positions[ib * 3 + 1] - positions[ia * 3 + 1];
    const uz = positions[ib * 3 + 2] - positions[ia * 3 + 2];
    const vx = positions[ic * 3] - positions[ia * 3];
    const vy = positions[ic * 3 + 1] - positions[ia * 3 + 1];
    const vz = positions[ic * 3 + 2] - positions[ia * 3 + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const vi of [ia, ib, ic]) {
      normals[vi * 3] += nx;
      normals[vi * 3 + 1] += ny;
      normals[vi * 3 + 2] += nz;
    }
  }
  for (let i = 0; i < vertCount; i++) {
    const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len > 1e-9) {
      normals[i * 3] = nx / len;
      normals[i * 3 + 1] = ny / len;
      normals[i * 3 + 2] = nz / len;
    } else {
      normals[i * 3] = 0; normals[i * 3 + 1] = 1; normals[i * 3 + 2] = 0;
    }
  }
  return normals;
}

/** Generate mirrored brush stamps according to active X / Y / Z symmetry flags. */
function buildSymmetryStamps(
  center: [number, number, number],
  normal: [number, number, number],
  delta: [number, number, number],
  sym: SculptSymmetry,
): { c: [number, number, number]; n: [number, number, number]; d: [number, number, number] }[] {
  const xs = sym.x ? [1, -1] : [1];
  const ys = sym.y ? [1, -1] : [1];
  const zs = sym.z ? [1, -1] : [1];
  const stamps: { c: [number, number, number]; n: [number, number, number]; d: [number, number, number] }[] = [];
  for (const sx of xs) {
    for (const sy of ys) {
      for (const sz of zs) {
        stamps.push({
          c: [center[0] * sx, center[1] * sy, center[2] * sz],
          n: [normal[0] * sx, normal[1] * sy, normal[2] * sz],
          d: [delta[0] * sx, delta[1] * sy, delta[2] * sz],
        });
      }
    }
  }
  return stamps;
}

/**
 * Apply a single continuous sculpt dab using SpatialHash3D radius queries.
 * Mutates `positions` in place for high-FPS dragging and updates the spatial
 * hash incrementally for all modified vertices. Returns the number of affected vertices.
 */
export function applySculptDab(
  positions: number[],
  normals: number[],
  adjacency: number[][],
  spatialHash: SpatialHash3D,
  params: SculptStrokeParams,
): number {
  const radius = Math.max(0.05, Math.min(8, params.radius));
  const pressure = params.pressure !== undefined ? Math.max(0.05, Math.min(1, params.pressure)) : 1;
  const baseStrength = Math.max(0.005, Math.min(1, params.strength)) * pressure;
  const dir = params.invert ? -1 : 1;
  const delta: [number, number, number] = params.delta ?? [0, 0, 0];

  const stamps = buildSymmetryStamps(params.center, params.normal, delta, params.symmetry);
  const movedSet = new Set<number>();

  // Snapshot original positions when smoothing so neighbor reads aren't skewed mid-pass
  const needSnapshot = params.brush === 'smooth';
  const origSnapshot = needSnapshot ? [...positions] : null;

  for (const stamp of stamps) {
    const hits = spatialHash.queryRadius(stamp.c[0], stamp.c[1], stamp.c[2], radius);
    if (hits.length === 0) continue;

    // Normalize stamp normal
    const nl = Math.sqrt(stamp.n[0] ** 2 + stamp.n[1] ** 2 + stamp.n[2] ** 2);
    const snx = nl > 1e-6 ? stamp.n[0] / nl : 0;
    const sny = nl > 1e-6 ? stamp.n[1] / nl : 1;
    const snz = nl > 1e-6 ? stamp.n[2] / nl : 0;

    // Compute average plane point for Flatten / Clay / Scrape
    let avgX = stamp.c[0], avgY = stamp.c[1], avgZ = stamp.c[2];
    if (params.brush === 'flatten' || params.brush === 'clay' || params.brush === 'scrape') {
      let sx = 0, sy = 0, sz = 0;
      for (const h of hits) {
        sx += positions[h.index * 3];
        sy += positions[h.index * 3 + 1];
        sz += positions[h.index * 3 + 2];
      }
      avgX = sx / hits.length;
      avgY = sy / hits.length;
      avgZ = sz / hits.length;
    }

    for (const h of hits) {
      const i = h.index;
      const f = evalFalloff(h.dist, radius, params.falloff) * baseStrength;
      if (f <= 1e-6) continue;

      const px = positions[i * 3];
      const py = positions[i * 3 + 1];
      const pz = positions[i * 3 + 2];

      switch (params.brush) {
        case 'draw': {
          // Displace along brush surface normal
          const step = f * radius * 0.18 * dir;
          positions[i * 3] = px + snx * step;
          positions[i * 3 + 1] = py + sny * step;
          positions[i * 3 + 2] = pz + snz * step;
          break;
        }
        case 'inflate': {
          // Displace along each vertex's own normal
          const vnx = normals[i * 3] ?? snx;
          const vny = normals[i * 3 + 1] ?? sny;
          const vnz = normals[i * 3 + 2] ?? snz;
          const step = f * radius * 0.18 * dir;
          positions[i * 3] = px + vnx * step;
          positions[i * 3 + 1] = py + vny * step;
          positions[i * 3 + 2] = pz + vnz * step;
          break;
        }
        case 'smooth': {
          const nbs = adjacency[i];
          if (!nbs || nbs.length === 0 || !origSnapshot) continue;
          let ax = 0, ay = 0, az = 0;
          for (const nb of nbs) {
            ax += origSnapshot[nb * 3];
            ay += origSnapshot[nb * 3 + 1];
            az += origSnapshot[nb * 3 + 2];
          }
          ax /= nbs.length;
          ay /= nbs.length;
          az /= nbs.length;
          const s = Math.min(0.85, f * 0.6);
          positions[i * 3] = px + (ax - px) * s;
          positions[i * 3 + 1] = py + (ay - py) * s;
          positions[i * 3 + 2] = pz + (az - pz) * s;
          break;
        }
        case 'grab': {
          positions[i * 3] = px + stamp.d[0] * f * dir;
          positions[i * 3 + 1] = py + stamp.d[1] * f * dir;
          positions[i * 3 + 2] = pz + stamp.d[2] * f * dir;
          break;
        }
        case 'flatten': {
          const signedDist = (px - avgX) * snx + (py - avgY) * sny + (pz - avgZ) * snz;
          const push = -signedDist * f * 0.45 * dir;
          positions[i * 3] = px + snx * push;
          positions[i * 3 + 1] = py + sny * push;
          positions[i * 3 + 2] = pz + snz * push;
          break;
        }
        case 'pinch': {
          // Pull vertices radially toward (or away from when inverted) brush center
          const pull = Math.min(0.4, f * 0.22) * dir;
          positions[i * 3] = px + (stamp.c[0] - px) * pull;
          positions[i * 3 + 1] = py + (stamp.c[1] - py) * pull;
          positions[i * 3 + 2] = pz + (stamp.c[2] - pz) * pull;
          break;
        }
        case 'crease': {
          // Combine inward pinch with sharp groove displacement along normal
          const pull = Math.min(0.35, f * 0.2);
          const groove = -f * f * radius * 0.22 * dir;
          positions[i * 3] = px + (stamp.c[0] - px) * pull + snx * groove;
          positions[i * 3 + 1] = py + (stamp.c[1] - py) * pull + sny * groove;
          positions[i * 3 + 2] = pz + (stamp.c[2] - pz) * pull + snz * groove;
          break;
        }
        case 'clay': {
          // Build up material toward a raised plane along normal
          const offsetPlane = radius * 0.14 * dir;
          const signedDist = (px - avgX) * snx + (py - avgY) * sny + (pz - avgZ) * snz;
          const diff = offsetPlane - signedDist;
          if ((dir > 0 && diff > 0) || (dir < 0 && diff < 0)) {
            const push = diff * f * 0.4;
            positions[i * 3] = px + snx * push;
            positions[i * 3 + 1] = py + sny * push;
            positions[i * 3 + 2] = pz + snz * push;
          }
          break;
        }
        case 'scrape': {
          // Flatten only peaks that protrude above the average surface plane
          const signedDist = (px - avgX) * snx + (py - avgY) * sny + (pz - avgZ) * snz;
          if ((dir > 0 && signedDist > 0) || (dir < 0 && signedDist < 0)) {
            const push = -signedDist * f * 0.55;
            positions[i * 3] = px + snx * push;
            positions[i * 3 + 1] = py + sny * push;
            positions[i * 3 + 2] = pz + snz * push;
          }
          break;
        }
      }

      movedSet.add(i);
    }
  }

  const movedList = Array.from(movedSet);
  if (movedList.length > 0) {
    spatialHash.updateVertices(movedList, positions);
  }
  return movedList.length;
}

/** Calculate mesh density metrics for display in the Sculpt workspace. */
export function getMeshDensityInfo(geom: SculptGeometryState): MeshDensityInfo {
  const vertices = Math.floor(geom.positions.length / 3);
  const triangles = Math.floor(geom.indices.length / 3);
  let surfaceArea = 0;
  let totalEdgeLen = 0;
  let edgeCount = 0;

  for (let t = 0; t < triangles; t++) {
    const a = geom.indices[t * 3];
    const b = geom.indices[t * 3 + 1];
    const c = geom.indices[t * 3 + 2];
    const ax = geom.positions[a * 3], ay = geom.positions[a * 3 + 1], az = geom.positions[a * 3 + 2];
    const bx = geom.positions[b * 3], by = geom.positions[b * 3 + 1], bz = geom.positions[b * 3 + 2];
    const cx = geom.positions[c * 3], cy = geom.positions[c * 3 + 1], cz = geom.positions[c * 3 + 2];

    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const wx = cx - bx, wy = cy - by, wz = cz - bz;

    const crx = uy * vz - uz * vy;
    const cry = uz * vx - ux * vz;
    const crz = ux * vy - uy * vx;
    surfaceArea += 0.5 * Math.sqrt(crx * crx + cry * cry + crz * crz);

    totalEdgeLen +=
      Math.sqrt(ux * ux + uy * uy + uz * uz) +
      Math.sqrt(vx * vx + vy * vy + vz * vz) +
      Math.sqrt(wx * wx + wy * wy + wz * wz);
    edgeCount += 3;
  }

  return {
    vertices,
    triangles,
    surfaceArea,
    avgEdgeLength: edgeCount > 0 ? totalEdgeLen / edgeCount : 0,
    trianglesPerUnitArea: surfaceArea > 1e-6 ? triangles / surfaceArea : 0,
  };
}
