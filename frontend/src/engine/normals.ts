/**
 * APEX Geometry Core — Phase 7 Normals & Shading System
 *
 * Implements normal recalculation (with outward signed-volume check),
 * flip normals, smooth shading, flat shading (per-face unshared vertices),
 * area- and angle-weighted normals, and normal visualization segments.
 */

export interface NormalGeometry {
  positions: number[];
  indices: number[];
  uvs?: number[];
  normals?: number[];
}

function posKey(x: number, y: number, z: number, tol = 1e-4): string {
  return `${Math.round(x / tol)}:${Math.round(y / tol)}:${Math.round(z / tol)}`;
}

function cross(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
): [number, number, number] {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

function norm(x: number, y: number, z: number): [number, number, number] {
  const l = Math.sqrt(x * x + y * y + z * z);
  if (l < 1e-9) return [0, 1, 0];
  return [x / l, y / l, z / l];
}

function angleBetween(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
): number {
  const la = Math.sqrt(ax * ax + ay * ay + az * az);
  const lb = Math.sqrt(bx * bx + by * by + bz * bz);
  if (la < 1e-9 || lb < 1e-9) return 0;
  const d = Math.max(-1, Math.min(1, (ax * bx + ay * by + az * bz) / (la * lb)));
  return Math.acos(d);
}

/** Signed volume of a mesh; negative values indicate inward-facing winding. */
export function computeSignedVolume(positions: number[], indices: number[]): number {
  let vol = 0;
  const triCount = Math.floor(indices.length / 3);
  for (let t = 0; t < triCount; t++) {
    const ia = indices[t * 3];
    const ib = indices[t * 3 + 1];
    const ic = indices[t * 3 + 2];
    const ax = positions[ia * 3], ay = positions[ia * 3 + 1], az = positions[ia * 3 + 2];
    const bx = positions[ib * 3], by = positions[ib * 3 + 1], bz = positions[ib * 3 + 2];
    const cx = positions[ic * 3], cy = positions[ic * 3 + 1], cz = positions[ic * 3 + 2];
    vol += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }
  return vol;
}

/** Flip triangle winding and invert existing normals if present. */
export function flipNormalsData(geom: NormalGeometry): NormalGeometry {
  const indices = [...geom.indices];
  for (let i = 0; i < indices.length; i += 3) {
    const tmp = indices[i + 1];
    indices[i + 1] = indices[i + 2];
    indices[i + 2] = tmp;
  }
  const normals = geom.normals ? geom.normals.map((v) => -v) : undefined;
  return { ...geom, indices, normals };
}

/** Compute smooth vertex normals averaged across welded positions. */
export function computeSmoothNormals(geom: NormalGeometry): NormalGeometry {
  const vertCount = Math.floor(geom.positions.length / 3);
  const weldMap = new Map<string, number>();
  const weldOf = new Array<number>(vertCount);
  const acc: [number, number, number][] = [];

  for (let i = 0; i < vertCount; i++) {
    const key = posKey(geom.positions[i * 3], geom.positions[i * 3 + 1], geom.positions[i * 3 + 2]);
    let w = weldMap.get(key);
    if (w === undefined) {
      w = acc.length;
      weldMap.set(key, w);
      acc.push([0, 0, 0]);
    }
    weldOf[i] = w;
  }

  const triCount = Math.floor(geom.indices.length / 3);
  for (let t = 0; t < triCount; t++) {
    const ia = geom.indices[t * 3], ib = geom.indices[t * 3 + 1], ic = geom.indices[t * 3 + 2];
    const ux = geom.positions[ib * 3] - geom.positions[ia * 3];
    const uy = geom.positions[ib * 3 + 1] - geom.positions[ia * 3 + 1];
    const uz = geom.positions[ib * 3 + 2] - geom.positions[ia * 3 + 2];
    const vx = geom.positions[ic * 3] - geom.positions[ia * 3];
    const vy = geom.positions[ic * 3 + 1] - geom.positions[ia * 3 + 1];
    const vz = geom.positions[ic * 3 + 2] - geom.positions[ia * 3 + 2];
    const [nx, ny, nz] = norm(...cross(ux, uy, uz, vx, vy, vz));
    for (const vi of [ia, ib, ic]) {
      const a = acc[weldOf[vi]];
      a[0] += nx;
      a[1] += ny;
      a[2] += nz;
    }
  }

  const normals = new Array<number>(vertCount * 3);
  for (let i = 0; i < vertCount; i++) {
    const [nx, ny, nz] = norm(...acc[weldOf[i]]);
    normals[i * 3] = nx;
    normals[i * 3 + 1] = ny;
    normals[i * 3 + 2] = nz;
  }

  return { ...geom, normals };
}

/**
 * Compute flat shading by unsharing triangle vertices so every face
 * holds its own crisp geometric normal.
 */
export function computeFlatNormals(geom: NormalGeometry): NormalGeometry {
  const triCount = Math.floor(geom.indices.length / 3);
  const positions: number[] = [];
  const indices: number[] = [];
  const normals: number[] = [];
  const uvs: number[] | undefined = geom.uvs ? [] : undefined;

  for (let t = 0; t < triCount; t++) {
    const ia = geom.indices[t * 3], ib = geom.indices[t * 3 + 1], ic = geom.indices[t * 3 + 2];
    const ax = geom.positions[ia * 3], ay = geom.positions[ia * 3 + 1], az = geom.positions[ia * 3 + 2];
    const bx = geom.positions[ib * 3], by = geom.positions[ib * 3 + 1], bz = geom.positions[ib * 3 + 2];
    const cx = geom.positions[ic * 3], cy = geom.positions[ic * 3 + 1], cz = geom.positions[ic * 3 + 2];
    const [nx, ny, nz] = norm(...cross(bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az));
    const base = positions.length / 3;
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    indices.push(base, base + 1, base + 2);
    if (uvs && geom.uvs) {
      uvs.push(
        geom.uvs[ia * 2], geom.uvs[ia * 2 + 1],
        geom.uvs[ib * 2], geom.uvs[ib * 2 + 1],
        geom.uvs[ic * 2], geom.uvs[ic * 2 + 1],
      );
    }
  }

  return { positions, indices, uvs, normals };
}

/**
 * Compute area- and corner-angle-weighted normals across welded positions.
 * Gives much cleaner shading on beveled boxes and low-poly hard surfaces.
 */
export function computeWeightedNormals(geom: NormalGeometry): NormalGeometry {
  const vertCount = Math.floor(geom.positions.length / 3);
  const weldMap = new Map<string, number>();
  const weldOf = new Array<number>(vertCount);
  const acc: [number, number, number][] = [];

  for (let i = 0; i < vertCount; i++) {
    const key = posKey(geom.positions[i * 3], geom.positions[i * 3 + 1], geom.positions[i * 3 + 2]);
    let w = weldMap.get(key);
    if (w === undefined) {
      w = acc.length;
      weldMap.set(key, w);
      acc.push([0, 0, 0]);
    }
    weldOf[i] = w;
  }

  const triCount = Math.floor(geom.indices.length / 3);
  for (let t = 0; t < triCount; t++) {
    const ia = geom.indices[t * 3], ib = geom.indices[t * 3 + 1], ic = geom.indices[t * 3 + 2];
    const ax = geom.positions[ia * 3], ay = geom.positions[ia * 3 + 1], az = geom.positions[ia * 3 + 2];
    const bx = geom.positions[ib * 3], by = geom.positions[ib * 3 + 1], bz = geom.positions[ib * 3 + 2];
    const cx = geom.positions[ic * 3], cy = geom.positions[ic * 3 + 1], cz = geom.positions[ic * 3 + 2];

    const c = cross(bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az);
    const area2 = Math.sqrt(c[0] * c[0] + c[1] * c[1] + c[2] * c[2]);
    if (area2 < 1e-9) continue;
    const nx = c[0] / area2, ny = c[1] / area2, nz = c[2] / area2;

    const wA = area2 * angleBetween(bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az);
    const wB = area2 * angleBetween(ax - bx, ay - by, az - bz, cx - bx, cy - by, cz - bz);
    const wC = area2 * angleBetween(ax - cx, ay - cy, az - cz, bx - cx, by - cy, bz - cz);

    const aa = acc[weldOf[ia]]; aa[0] += nx * wA; aa[1] += ny * wA; aa[2] += nz * wA;
    const ab = acc[weldOf[ib]]; ab[0] += nx * wB; ab[1] += ny * wB; ab[2] += nz * wB;
    const ac = acc[weldOf[ic]]; ac[0] += nx * wC; ac[1] += ny * wC; ac[2] += nz * wC;
  }

  const normals = new Array<number>(vertCount * 3);
  for (let i = 0; i < vertCount; i++) {
    const [nx, ny, nz] = norm(...acc[weldOf[i]]);
    normals[i * 3] = nx;
    normals[i * 3 + 1] = ny;
    normals[i * 3 + 2] = nz;
  }

  return { ...geom, normals };
}

/** Recalculate normals outward (flipping winding automatically if signed volume < 0). */
export function recalculateNormals(geom: NormalGeometry): { geometry: NormalGeometry; flipped: boolean } {
  const vol = computeSignedVolume(geom.positions, geom.indices);
  const oriented = vol < -1e-6 ? flipNormalsData(geom) : geom;
  return { geometry: computeWeightedNormals(oriented), flipped: vol < -1e-6 };
}

/** Build line segment pairs `[x0,y0,z0, x1,y1,z1, ...]` for visualizing vertex normals. */
export function buildNormalVisualizationSegments(
  geom: NormalGeometry,
  length = 0.25,
  maxNormals = 1200,
): number[] {
  const withNorms =
    geom.normals && geom.normals.length === geom.positions.length
      ? geom
      : computeWeightedNormals(geom);
  const vertCount = Math.floor(withNorms.positions.length / 3);
  const step = Math.max(1, Math.ceil(vertCount / maxNormals));
  const segs: number[] = [];
  for (let i = 0; i < vertCount; i += step) {
    const px = withNorms.positions[i * 3];
    const py = withNorms.positions[i * 3 + 1];
    const pz = withNorms.positions[i * 3 + 2];
    const nx = withNorms.normals![i * 3];
    const ny = withNorms.normals![i * 3 + 1];
    const nz = withNorms.normals![i * 3 + 2];
    segs.push(px, py, pz, px + nx * length, py + ny * length, pz + nz * length);
  }
  return segs;
}
