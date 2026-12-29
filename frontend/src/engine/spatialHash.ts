/**
 * APEX Geometry Core — Phase 8 Spatial Acceleration (3D Spatial Hash)
 *
 * Provides O(1) cell-bucket insertion and fast local radius queries for
 * continuous brush-based sculpting on dense meshes.
 */

export interface RadiusHit {
  index: number;
  dist: number;
  distSq: number;
}

export class SpatialHash3D {
  private readonly cellSize: number;
  private readonly invCellSize: number;
  private readonly buckets = new Map<string, number[]>();
  private readonly vertCell = new Map<number, string>();
  private positions: ArrayLike<number> = [];

  constructor(cellSize = 0.5) {
    this.cellSize = Math.max(0.02, cellSize);
    this.invCellSize = 1 / this.cellSize;
  }

  private key(cx: number, cy: number, cz: number): string {
    return `${cx}:${cy}:${cz}`;
  }

  private cellOf(x: number, y: number, z: number): [number, number, number] {
    return [
      Math.floor(x * this.invCellSize),
      Math.floor(y * this.invCellSize),
      Math.floor(z * this.invCellSize),
    ];
  }

  /** Build the spatial hash index from a flat [x,y,z,...] vertex position array. */
  build(positions: ArrayLike<number>): void {
    this.buckets.clear();
    this.vertCell.clear();
    this.positions = positions;
    const vertCount = Math.floor(positions.length / 3);
    for (let i = 0; i < vertCount; i++) {
      const [cx, cy, cz] = this.cellOf(
        positions[i * 3],
        positions[i * 3 + 1],
        positions[i * 3 + 2],
      );
      const k = this.key(cx, cy, cz);
      let list = this.buckets.get(k);
      if (!list) {
        list = [];
        this.buckets.set(k, list);
      }
      list.push(i);
      this.vertCell.set(i, k);
    }
  }

  /** Incrementally update bucket placement for a subset of moved vertices. */
  updateVertices(indices: number[], positions: ArrayLike<number>): void {
    this.positions = positions;
    for (const i of indices) {
      const [cx, cy, cz] = this.cellOf(
        positions[i * 3],
        positions[i * 3 + 1],
        positions[i * 3 + 2],
      );
      const nextKey = this.key(cx, cy, cz);
      const prevKey = this.vertCell.get(i);
      if (prevKey === nextKey) continue;

      if (prevKey !== undefined) {
        const oldBucket = this.buckets.get(prevKey);
        if (oldBucket) {
          const pos = oldBucket.indexOf(i);
          if (pos !== -1) oldBucket.splice(pos, 1);
          if (oldBucket.length === 0) this.buckets.delete(prevKey);
        }
      }

      let list = this.buckets.get(nextKey);
      if (!list) {
        list = [];
        this.buckets.set(nextKey, list);
      }
      list.push(i);
      this.vertCell.set(i, nextKey);
    }
  }

  /** Query all vertex indices within `radius` of (x, y, z). */
  queryRadius(x: number, y: number, z: number, radius: number): RadiusHit[] {
    const r = Math.max(1e-4, radius);
    const rSq = r * r;
    const minC = this.cellOf(x - r, y - r, z - r);
    const maxC = this.cellOf(x + r, y + r, z + r);
    const hits: RadiusHit[] = [];

    for (let cx = minC[0]; cx <= maxC[0]; cx++) {
      for (let cy = minC[1]; cy <= maxC[1]; cy++) {
        for (let cz = minC[2]; cz <= maxC[2]; cz++) {
          const bucket = this.buckets.get(this.key(cx, cy, cz));
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            const idx = bucket[b];
            const dx = this.positions[idx * 3] - x;
            const dy = this.positions[idx * 3 + 1] - y;
            const dz = this.positions[idx * 3 + 2] - z;
            const distSq = dx * dx + dy * dy + dz * dz;
            if (distSq <= rSq) {
              hits.push({ index: idx, dist: Math.sqrt(distSq), distSq });
            }
          }
        }
      }
    }
    return hits;
  }

  get bucketCount(): number {
    return this.buckets.size;
  }
}
