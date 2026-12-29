/**
 * APEX Geometry Core — Phase 9 Retopology Engine
 *
 * Manages an interactive retopology mesh (vertices, edges, faces) with
 * closest-point surface snapping against a reference mesh and X-axis symmetry.
 */

export interface RetopoGeometry {
  positions: number[];
  indices: number[];
}

export interface RetopoMesh {
  vertices: [number, number, number][];
  edges: [number, number][];
  faces: [number, number, number][];
}

export function createEmptyRetopo(): RetopoMesh {
  return { vertices: [], edges: [], faces: [] };
}

/** Find the closest point on triangle (a, b, c) to point p. */
function closestPointOnTri(
  p: [number, number, number],
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
): [number, number, number] {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
  const apx = p[0] - a[0], apy = p[1] - a[1], apz = p[2] - a[2];

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return a;

  const bpx = p[0] - b[0], bpy = p[1] - b[1], bpz = p[2] - b[2];
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return b;

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return [a[0] + v * abx, a[1] + v * aby, a[2] + v * abz];
  }

  const cpx = p[0] - c[0], cpy = p[1] - c[1], cpz = p[2] - c[2];
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return c;

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return [a[0] + w * acx, a[1] + w * acy, a[2] + w * acz];
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return [b[0] + w * (c[0] - b[0]), b[1] + w * (c[1] - b[1]), b[2] + w * (c[2] - b[2])];
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return [
    a[0] + abx * v + acx * w,
    a[1] + aby * v + acy * w,
    a[2] + abz * v + acz * w,
  ];
}

/** Snap a point to the nearest surface point on a reference mesh. */
export function snapPointToSurface(
  point: [number, number, number],
  ref: RetopoGeometry,
): [number, number, number] {
  const triCount = Math.floor(ref.indices.length / 3);
  if (triCount === 0) return point;

  let best = point;
  let bestDistSq = Infinity;
  for (let t = 0; t < triCount; t++) {
    const ia = ref.indices[t * 3], ib = ref.indices[t * 3 + 1], ic = ref.indices[t * 3 + 2];
    const a: [number, number, number] = [ref.positions[ia * 3], ref.positions[ia * 3 + 1], ref.positions[ia * 3 + 2]];
    const b: [number, number, number] = [ref.positions[ib * 3], ref.positions[ib * 3 + 1], ref.positions[ib * 3 + 2]];
    const c: [number, number, number] = [ref.positions[ic * 3], ref.positions[ic * 3 + 1], ref.positions[ic * 3 + 2]];
    const cp = closestPointOnTri(point, a, b, c);
    const dSq = (cp[0] - point[0]) ** 2 + (cp[1] - point[1]) ** 2 + (cp[2] - point[2]) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = cp;
    }
  }
  return best;
}

/** Add a vertex to the retopology mesh (with optional surface snapping & X symmetry). */
export function addRetopoVertex(
  mesh: RetopoMesh,
  rawPoint: [number, number, number],
  ref: RetopoGeometry | null,
  snap: boolean,
  mirrorX: boolean,
): RetopoMesh {
  const p = snap && ref ? snapPointToSurface(rawPoint, ref) : rawPoint;
  const vertices: [number, number, number][] = [...mesh.vertices, p];
  if (mirrorX && Math.abs(p[0]) > 1e-4) {
    const mp: [number, number, number] = [-p[0], p[1], p[2]];
    vertices.push(snap && ref ? snapPointToSurface(mp, ref) : mp);
  }
  return { ...mesh, vertices };
}

/** Add an edge between two existing retopology vertices. */
export function addRetopoEdge(mesh: RetopoMesh, a: number, b: number): RetopoMesh {
  if (a === b || a < 0 || b < 0 || a >= mesh.vertices.length || b >= mesh.vertices.length) {
    throw new Error('Select two valid retopology vertex indices.');
  }
  const exists = mesh.edges.some(([u, v]) => (u === a && v === b) || (u === b && v === a));
  if (exists) return mesh;
  return { ...mesh, edges: [...mesh.edges, [a, b]] };
}

/** Add a triangle face between three existing retopology vertices. */
export function addRetopoFace(mesh: RetopoMesh, a: number, b: number, c: number): RetopoMesh {
  const n = mesh.vertices.length;
  if (a === b || b === c || c === a || a < 0 || b < 0 || c < 0 || a >= n || b >= n || c >= n) {
    throw new Error('Provide three distinct valid retopology vertex indices.');
  }
  return { ...mesh, faces: [...mesh.faces, [a, b, c]] };
}

/** Convert a RetopoMesh into a standard APEX GeometryData object. */
export function retopoToGeometryData(mesh: RetopoMesh): RetopoGeometry {
  if (mesh.faces.length === 0) {
    throw new Error('Create at least one face before converting to a scene mesh.');
  }
  const positions: number[] = [];
  for (const v of mesh.vertices) positions.push(v[0], v[1], v[2]);
  const indices: number[] = [];
  for (const f of mesh.faces) indices.push(f[0], f[1], f[2]);
  return { positions, indices };
}
