/**
 * APEX Geometry Core — Phase 6 Native CSG Boolean Engine
 *
 * Implements BSP-tree Constructive Solid Geometry (Union, Difference,
 * Intersection) directly in APEX without external CSG dependencies.
 * Supports transformed objects (position, rotation, scale), validates
 * geometry before execution, detects non-manifold edges, and preserves
 * material metadata and UVs where possible.
 */

export type Vec3Tuple = [number, number, number];

export type BooleanOperation = 'union' | 'difference' | 'intersection';

export interface CSGGeometryInput {
  positions: number[];
  indices: number[];
  uvs?: number[];
}

export interface CSGTransform {
  position: Vec3Tuple;
  rotation?: Vec3Tuple;
  scale: Vec3Tuple;
}

export interface CSGMaterialMeta {
  color: string;
  roughness?: number;
  metalness?: number;
}

export interface MeshValidationReport {
  valid: boolean;
  vertexCount: number;
  triangleCount: number;
  nonManifoldEdges: number;
  openBoundaryEdges: number;
  degenerateTriangles: number;
  invalidNumbers: number;
  warnings: string[];
  errors: string[];
}

export interface BooleanResult {
  geometry: {
    positions: number[];
    indices: number[];
    uvs: number[];
    materialGroups: {
      start: number;
      count: number;
      color: string;
      roughness?: number;
      metalness?: number;
    }[];
  };
  warnings: string[];
  primaryValidation: MeshValidationReport;
  secondaryValidation: MeshValidationReport;
  resultValidation: MeshValidationReport;
}

const CSG_EPS = 1e-5;
const MAX_CSG_DEPTH = 48;
const MAX_TRIANGLES_WARN = 1500;
const MAX_TRIANGLES_HARD = 6000;

class Vec3 {
  constructor(
    public x: number,
    public y: number,
    public z: number,
  ) {}

  clone(): Vec3 {
    return new Vec3(this.x, this.y, this.z);
  }

  add(v: Vec3): Vec3 {
    return new Vec3(this.x + v.x, this.y + v.y, this.z + v.z);
  }

  sub(v: Vec3): Vec3 {
    return new Vec3(this.x - v.x, this.y - v.y, this.z - v.z);
  }

  mul(s: number): Vec3 {
    return new Vec3(this.x * s, this.y * s, this.z * s);
  }

  dot(v: Vec3): number {
    return this.x * v.x + this.y * v.y + this.z * v.z;
  }

  cross(v: Vec3): Vec3 {
    return new Vec3(
      this.y * v.z - this.z * v.y,
      this.z * v.x - this.x * v.z,
      this.x * v.y - this.y * v.x,
    );
  }

  length(): number {
    return Math.sqrt(this.dot(this));
  }

  normalize(): Vec3 {
    const len = this.length();
    if (len < 1e-12) return new Vec3(0, 1, 0);
    return this.mul(1 / len);
  }

  lerp(v: Vec3, t: number): Vec3 {
    return new Vec3(
      this.x + (v.x - this.x) * t,
      this.y + (v.y - this.y) * t,
      this.z + (v.z - this.z) * t,
    );
  }

  negate(): Vec3 {
    return new Vec3(-this.x, -this.y, -this.z);
  }
}

class Vertex {
  constructor(
    public pos: Vec3,
    public normal: Vec3,
    public uv: [number, number],
  ) {}

  clone(): Vertex {
    return new Vertex(this.pos.clone(), this.normal.clone(), [this.uv[0], this.uv[1]]);
  }

  flip(): void {
    this.normal = this.normal.negate();
  }

  interpolate(other: Vertex, t: number): Vertex {
    return new Vertex(
      this.pos.lerp(other.pos, t),
      this.normal.lerp(other.normal, t).normalize(),
      [
        this.uv[0] + (other.uv[0] - this.uv[0]) * t,
        this.uv[1] + (other.uv[1] - this.uv[1]) * t,
      ],
    );
  }
}

class Plane {
  constructor(
    public normal: Vec3,
    public w: number,
  ) {}

  static fromPoints(a: Vec3, b: Vec3, c: Vec3): Plane | null {
    const cross = b.sub(a).cross(c.sub(a));
    if (cross.length() < 1e-9) return null;
    const n = cross.normalize();
    return new Plane(n, n.dot(a));
  }

  clone(): Plane {
    return new Plane(this.normal.clone(), this.w);
  }

  flip(): void {
    this.normal = this.normal.negate();
    this.w = -this.w;
  }

  splitPolygon(
    polygon: Polygon,
    coplanarFront: Polygon[],
    coplanarBack: Polygon[],
    front: Polygon[],
    back: Polygon[],
  ): void {
    const COPLANAR = 0;
    const FRONT = 1;
    const BACK = 2;
    const SPANNING = 3;

    let polygonType = 0;
    const types: number[] = [];
    for (let i = 0; i < polygon.vertices.length; i++) {
      const t = this.normal.dot(polygon.vertices[i].pos) - this.w;
      const type = t < -CSG_EPS ? BACK : t > CSG_EPS ? FRONT : COPLANAR;
      polygonType |= type;
      types.push(type);
    }

    switch (polygonType) {
      case COPLANAR:
        if (this.normal.dot(polygon.plane.normal) > 0) {
          coplanarFront.push(polygon);
        } else {
          coplanarBack.push(polygon);
        }
        break;
      case FRONT:
        front.push(polygon);
        break;
      case BACK:
        back.push(polygon);
        break;
      case SPANNING: {
        const f: Vertex[] = [];
        const b: Vertex[] = [];
        for (let i = 0; i < polygon.vertices.length; i++) {
          const j = (i + 1) % polygon.vertices.length;
          const ti = types[i];
          const tj = types[j];
          const vi = polygon.vertices[i];
          const vj = polygon.vertices[j];
          if (ti !== BACK) f.push(vi);
          if (ti !== FRONT) b.push(ti !== BACK ? vi.clone() : vi);
          if ((ti | tj) === SPANNING) {
            const denom = this.normal.dot(vj.pos.sub(vi.pos));
            if (Math.abs(denom) > 1e-12) {
              const t = (this.w - this.normal.dot(vi.pos)) / denom;
              const clampedT = Math.max(0, Math.min(1, t));
              const v = vi.interpolate(vj, clampedT);
              f.push(v);
              b.push(v.clone());
            }
          }
        }
        if (f.length >= 3) {
          const pf = Polygon.create(f, polygon.matIndex);
          if (pf) front.push(pf);
        }
        if (b.length >= 3) {
          const pb = Polygon.create(b, polygon.matIndex);
          if (pb) back.push(pb);
        }
        break;
      }
    }
  }
}

class Polygon {
  constructor(
    public vertices: Vertex[],
    public plane: Plane,
    public matIndex: number,
  ) {}

  static create(vertices: Vertex[], matIndex: number): Polygon | null {
    if (vertices.length < 3) return null;
    for (let i = 1; i < vertices.length - 1; i++) {
      const plane = Plane.fromPoints(
        vertices[0].pos,
        vertices[i].pos,
        vertices[i + 1].pos,
      );
      if (plane) {
        return new Polygon(vertices, plane, matIndex);
      }
    }
    return null;
  }

  clone(): Polygon {
    return new Polygon(
      this.vertices.map((v) => v.clone()),
      this.plane.clone(),
      this.matIndex,
    );
  }

  flip(): void {
    this.vertices.reverse().forEach((v) => v.flip());
    this.plane.flip();
  }
}

class BSPNode {
  plane: Plane | null = null;
  front: BSPNode | null = null;
  back: BSPNode | null = null;
  polygons: Polygon[] = [];

  constructor(polygons?: Polygon[], depth = 0) {
    if (polygons && polygons.length > 0) {
      this.build(polygons, depth);
    }
  }

  invert(): void {
    for (const p of this.polygons) p.flip();
    if (this.plane) this.plane.flip();
    if (this.front) this.front.invert();
    if (this.back) this.back.invert();
    const tmp = this.front;
    this.front = this.back;
    this.back = tmp;
  }

  clipPolygons(polygons: Polygon[]): Polygon[] {
    if (!this.plane) return polygons.slice();
    let front: Polygon[] = [];
    let back: Polygon[] = [];
    for (const p of polygons) {
      this.plane.splitPolygon(p, front, back, front, back);
    }
    if (this.front) front = this.front.clipPolygons(front);
    back = this.back ? this.back.clipPolygons(back) : [];
    return front.concat(back);
  }

  clipTo(bsp: BSPNode): void {
    this.polygons = bsp.clipPolygons(this.polygons);
    if (this.front) this.front.clipTo(bsp);
    if (this.back) this.back.clipTo(bsp);
  }

  allPolygons(): Polygon[] {
    let polys = this.polygons.slice();
    if (this.front) polys = polys.concat(this.front.allPolygons());
    if (this.back) polys = polys.concat(this.back.allPolygons());
    return polys;
  }

  build(polygons: Polygon[], depth = 0): void {
    if (!polygons.length) return;
    if (!this.plane) {
      this.plane = polygons[0].plane.clone();
    }
    const front: Polygon[] = [];
    const back: Polygon[] = [];
    for (const p of polygons) {
      this.plane.splitPolygon(p, this.polygons, this.polygons, front, back);
    }
    if (depth >= MAX_CSG_DEPTH) {
      this.polygons.push(...front, ...back);
      return;
    }
    if (front.length > 0) {
      if (!this.front) this.front = new BSPNode();
      this.front.build(front, depth + 1);
    }
    if (back.length > 0) {
      if (!this.back) this.back = new BSPNode();
      this.back.build(back, depth + 1);
    }
  }
}

function posKey(x: number, y: number, z: number, tol = 1e-4): string {
  return `${Math.round(x / tol)}:${Math.round(y / tol)}:${Math.round(z / tol)}`;
}

/** Validate a mesh for CSG readiness, reporting non-manifold edges and degenerates. */
export function validateMeshForBoolean(geom: CSGGeometryInput): MeshValidationReport {
  const warnings: string[] = [];
  const errors: string[] = [];
  const vertexCount = Math.floor(geom.positions.length / 3);
  const triangleCount = Math.floor(geom.indices.length / 3);

  let invalidNumbers = 0;
  for (let i = 0; i < geom.positions.length; i++) {
    if (!Number.isFinite(geom.positions[i])) invalidNumbers++;
  }
  if (vertexCount < 3 || triangleCount < 1) {
    errors.push('Mesh has insufficient geometry (fewer than 3 vertices or 1 triangle).');
  }
  if (invalidNumbers > 0) {
    errors.push(`Mesh contains ${invalidNumbers} NaN or infinite coordinate values.`);
  }
  if (geom.indices.length % 3 !== 0) {
    warnings.push('Index buffer length is not a multiple of 3; trailing indices ignored.');
  }

  // Welded position map so split-normal box/cylinder primitives are judged geometrically.
  const weldedId = new Map<string, number>();
  const vertToWeld = new Array<number>(vertexCount);
  let nextWeld = 0;
  for (let i = 0; i < vertexCount; i++) {
    const key = posKey(
      geom.positions[i * 3],
      geom.positions[i * 3 + 1],
      geom.positions[i * 3 + 2],
    );
    let id = weldedId.get(key);
    if (id === undefined) {
      id = nextWeld++;
      weldedId.set(key, id);
    }
    vertToWeld[i] = id;
  }

  const edgeCounts = new Map<string, number>();
  let degenerateTriangles = 0;

  for (let t = 0; t < triangleCount; t++) {
    const ia = geom.indices[t * 3];
    const ib = geom.indices[t * 3 + 1];
    const ic = geom.indices[t * 3 + 2];
    if (ia >= vertexCount || ib >= vertexCount || ic >= vertexCount || ia < 0 || ib < 0 || ic < 0) {
      errors.push(`Triangle ${t} references an out-of-range vertex index.`);
      break;
    }
    const va = new Vec3(
      geom.positions[ia * 3],
      geom.positions[ia * 3 + 1],
      geom.positions[ia * 3 + 2],
    );
    const vb = new Vec3(
      geom.positions[ib * 3],
      geom.positions[ib * 3 + 1],
      geom.positions[ib * 3 + 2],
    );
    const vc = new Vec3(
      geom.positions[ic * 3],
      geom.positions[ic * 3 + 1],
      geom.positions[ic * 3 + 2],
    );
    const area2 = vb.sub(va).cross(vc.sub(va)).length();
    if (area2 < 1e-8) {
      degenerateTriangles++;
      continue;
    }
    const wa = vertToWeld[ia];
    const wb = vertToWeld[ib];
    const wc = vertToWeld[ic];
    const edges: [number, number][] = [
      [wa, wb],
      [wb, wc],
      [wc, wa],
    ];
    for (const [u, v] of edges) {
      const ek = u < v ? `${u}:${v}` : `${v}:${u}`;
      edgeCounts.set(ek, (edgeCounts.get(ek) ?? 0) + 1);
    }
  }

  let nonManifoldEdges = 0;
  let openBoundaryEdges = 0;
  for (const count of edgeCounts.values()) {
    if (count > 2) nonManifoldEdges++;
    else if (count === 1) openBoundaryEdges++;
  }

  if (degenerateTriangles > 0) {
    warnings.push(`${degenerateTriangles} zero-area/degenerate triangle(s) will be skipped.`);
  }
  if (openBoundaryEdges > 0) {
    warnings.push(`Mesh is not closed (${openBoundaryEdges} open boundary edge(s)). Boolean output may be approximate.`);
  }
  if (nonManifoldEdges > 0) {
    warnings.push(`Mesh has ${nonManifoldEdges} non-manifold edge(s). APEX will attempt a graceful CSG pass.`);
  }
  if (triangleCount > MAX_TRIANGLES_HARD) {
    errors.push(
      `Mesh exceeds the safe interactive CSG limit (${triangleCount} > ${MAX_TRIANGLES_HARD} triangles).`,
    );
  } else if (triangleCount > MAX_TRIANGLES_WARN) {
    warnings.push(`Dense mesh (${triangleCount} triangles) may take slightly longer to compute.`);
  }

  return {
    valid: errors.length === 0,
    vertexCount,
    triangleCount,
    nonManifoldEdges,
    openBoundaryEdges,
    degenerateTriangles,
    invalidNumbers,
    warnings,
    errors,
  };
}

/** Build a 4x4 column-major transform matrix from TRS (XYZ Euler order, matching Three.js). */
function buildMatrix(t: CSGTransform): number[] {
  const [rx, ry, rz] = t.rotation ?? [0, 0, 0];
  const [sx, sy, sz] = t.scale;
  const [tx, ty, tz] = t.position;

  const cx = Math.cos(rx), sxr = Math.sin(rx);
  const cy = Math.cos(ry), syr = Math.sin(ry);
  const cz = Math.cos(rz), szr = Math.sin(rz);

  // R = Rx * Ry * Rz (Three.js default Euler 'XYZ')
  const r00 = cy * cz;
  const r01 = -cy * szr;
  const r02 = syr;

  const r10 = cx * szr + sxr * syr * cz;
  const r11 = cx * cz - sxr * syr * szr;
  const r12 = -sxr * cy;

  const r20 = sxr * szr - cx * syr * cz;
  const r21 = sxr * cz + cx * syr * szr;
  const r22 = cx * cy;

  return [
    r00 * sx, r10 * sx, r20 * sx, 0,
    r01 * sy, r11 * sy, r21 * sy, 0,
    r02 * sz, r12 * sz, r22 * sz, 0,
    tx, ty, tz, 1,
  ];
}

function invertMatrix(m: number[]): number[] | null {
  const inv = new Array<number>(16);
  inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
  inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
  inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
  inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
  inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
  inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
  inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
  inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
  inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
  inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
  inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
  inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
  inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
  inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
  inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
  inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];

  let det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
  if (Math.abs(det) < 1e-12) return null;
  det = 1 / det;
  for (let i = 0; i < 16; i++) inv[i] *= det;
  return inv;
}

function mulMat4(a: number[], b: number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += a[k * 4 + row] * b[col * 4 + k];
      }
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

function transformPoint(p: Vec3, m: number[]): Vec3 {
  return new Vec3(
    m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12],
    m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13],
    m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14],
  );
}

function geometryToPolygons(
  geom: CSGGeometryInput,
  transform: CSGTransform,
  matIndex: number,
  worldToLocal?: number[],
): Polygon[] {
  const model = buildMatrix(transform);
  const finalM = worldToLocal ? mulMat4(worldToLocal, model) : model;
  const polys: Polygon[] = [];
  const triCount = Math.floor(geom.indices.length / 3);
  const hasUVs = Boolean(geom.uvs && geom.uvs.length >= (geom.positions.length / 3) * 2);

  for (let t = 0; t < triCount; t++) {
    const ia = geom.indices[t * 3];
    const ib = geom.indices[t * 3 + 1];
    const ic = geom.indices[t * 3 + 2];

    const pa = transformPoint(
      new Vec3(geom.positions[ia * 3], geom.positions[ia * 3 + 1], geom.positions[ia * 3 + 2]),
      finalM,
    );
    const pb = transformPoint(
      new Vec3(geom.positions[ib * 3], geom.positions[ib * 3 + 1], geom.positions[ib * 3 + 2]),
      finalM,
    );
    const pc = transformPoint(
      new Vec3(geom.positions[ic * 3], geom.positions[ic * 3 + 1], geom.positions[ic * 3 + 2]),
      finalM,
    );
    const plane = Plane.fromPoints(pa, pb, pc);
    if (!plane) continue;

    const uva: [number, number] = hasUVs ? [geom.uvs![ia * 2], geom.uvs![ia * 2 + 1]] : [0, 0];
    const uvb: [number, number] = hasUVs ? [geom.uvs![ib * 2], geom.uvs![ib * 2 + 1]] : [0, 0];
    const uvc: [number, number] = hasUVs ? [geom.uvs![ic * 2], geom.uvs![ic * 2 + 1]] : [0, 0];

    polys.push(
      new Polygon(
        [
          new Vertex(pa, plane.normal.clone(), uva),
          new Vertex(pb, plane.normal.clone(), uvb),
          new Vertex(pc, plane.normal.clone(), uvc),
        ],
        plane,
        matIndex,
      ),
    );
  }
  return polys;
}

/**
 * Perform a CSG Boolean operation (Union, Difference, Intersection) between two
 * meshes. The resulting geometry is returned in the primary object's world-baked
 * or local coordinate space (use identity transform on the updated primary if
 * `worldSpaceOutput` is true, or keep primary's transform when false).
 */
export function runBooleanCSG(
  primaryGeom: CSGGeometryInput,
  primaryTransform: CSGTransform,
  primaryMat: CSGMaterialMeta,
  secondaryGeom: CSGGeometryInput,
  secondaryTransform: CSGTransform,
  secondaryMat: CSGMaterialMeta,
  operation: BooleanOperation,
): BooleanResult {
  const primaryValidation = validateMeshForBoolean(primaryGeom);
  const secondaryValidation = validateMeshForBoolean(secondaryGeom);
  const warnings: string[] = [
    ...primaryValidation.warnings.map((w) => `Primary: ${w}`),
    ...secondaryValidation.warnings.map((w) => `Secondary: ${w}`),
  ];

  if (!primaryValidation.valid) {
    throw new Error(`Primary mesh invalid: ${primaryValidation.errors.join(' ')}`);
  }
  if (!secondaryValidation.valid) {
    throw new Error(`Secondary mesh invalid: ${secondaryValidation.errors.join(' ')}`);
  }

  // Transform secondary into primary's local space so primary's transform stays intact.
  const primaryMat4 = buildMatrix(primaryTransform);
  const invPrimary = invertMatrix(primaryMat4);
  if (!invPrimary) {
    throw new Error('Primary object has a singular (zero-scale) transform.');
  }

  const polysA = geometryToPolygons(primaryGeom, { position: [0, 0, 0], scale: [1, 1, 1] }, 0);
  const polysB = geometryToPolygons(secondaryGeom, secondaryTransform, 1, invPrimary);

  if (polysA.length === 0 || polysB.length === 0) {
    throw new Error('One of the selected objects contains no valid triangles.');
  }

  const a = new BSPNode(polysA);
  const b = new BSPNode(polysB);

  let resultPolys: Polygon[];
  if (operation === 'union') {
    a.clipTo(b);
    b.clipTo(a);
    b.invert();
    b.clipTo(a);
    b.invert();
    a.build(b.allPolygons());
    resultPolys = a.allPolygons();
  } else if (operation === 'difference') {
    a.invert();
    a.clipTo(b);
    b.clipTo(a);
    b.invert();
    b.clipTo(a);
    b.invert();
    a.build(b.allPolygons());
    a.invert();
    resultPolys = a.allPolygons();
  } else {
    // intersection
    a.invert();
    b.clipTo(a);
    b.invert();
    a.clipTo(b);
    b.clipTo(a);
    a.build(b.allPolygons());
    a.invert();
    resultPolys = a.allPolygons();
  }

  if (resultPolys.length === 0) {
    throw new Error(
      `Boolean ${operation} produced an empty mesh. Check that the two objects overlap properly.`,
    );
  }

  // Group triangles by source material index to preserve material metadata.
  const byMat: [Polygon[], Polygon[]] = [[], []];
  for (const poly of resultPolys) {
    const idx = poly.matIndex === 1 ? 1 : 0;
    byMat[idx].push(poly);
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const materialGroups: BooleanResult['geometry']['materialGroups'] = [];

  for (let matIdx = 0; matIdx < 2; matIdx++) {
    const list = byMat[matIdx];
    if (list.length === 0) continue;
    const start = indices.length;
    for (const poly of list) {
      const base = positions.length / 3;
      for (const v of poly.vertices) {
        positions.push(v.pos.x, v.pos.y, v.pos.z);
        uvs.push(v.uv[0], v.uv[1]);
      }
      for (let i = 2; i < poly.vertices.length; i++) {
        indices.push(base, base + i - 1, base + i);
      }
    }
    const meta = matIdx === 0 ? primaryMat : secondaryMat;
    materialGroups.push({
      start,
      count: indices.length - start,
      color: meta.color,
      roughness: meta.roughness,
      metalness: meta.metalness,
    });
  }

  const resultValidation = validateMeshForBoolean({ positions, indices, uvs });
  if (resultValidation.nonManifoldEdges > 0) {
    warnings.push(
      `Result contains ${resultValidation.nonManifoldEdges} non-manifold edge(s). Use Merge Vertices if needed.`,
    );
  }

  return {
    geometry: {
      positions,
      indices,
      uvs,
      materialGroups,
    },
    warnings,
    primaryValidation,
    secondaryValidation,
    resultValidation,
  };
}
