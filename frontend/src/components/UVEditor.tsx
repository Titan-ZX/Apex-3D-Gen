import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Grid3X3, Layers, Minimize2, AlertTriangle, RotateCw, X } from 'lucide-react';
import {
  detectUVIslands,
  detectUVOverlaps,
  generateUVs,
  packUVIslands,
  separateUVIslands,
  setVertexUV,
  transformUVs,
  type UVProjectionMode,
} from '../engine/uv';
import { extractGeometryData, type MeshPart } from '../engine/geometry';

interface UVEditorProps {
  part: MeshPart;
  onApply: (label: string, updated: MeshPart) => void;
  onClose: () => void;
}

const ISLAND_COLORS = [
  '#9b72ff',
  '#38d9f5',
  '#ffdf55',
  '#52e5a5',
  '#ff8a5b',
  '#e879f9',
  '#60a5fa',
  '#fbbf24',
];

export function UVEditor({ part, onApply, onClose }: UVEditorProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [projMode, setProjMode] = useState<UVProjectionMode>('box');
  const [scaleU, setScaleU] = useState(1);
  const [scaleV, setScaleV] = useState(1);
  const [rotDeg, setRotDeg] = useState(0);
  const [padding, setPadding] = useState(0.02);
  const [selectedVert, setSelectedVert] = useState<number | null>(null);
  const [draggingVert, setDraggingVert] = useState<number | null>(null);
  const [showOverlaps, setShowOverlaps] = useState(true);
  const [statusNote, setStatusNote] = useState('UV Editor ready.');

  const geom = useMemo(() => extractGeometryData(part), [part]);
  const uvs = useMemo(() => {
    const vertCount = Math.floor(geom.positions.length / 3);
    if (geom.uvs && geom.uvs.length === vertCount * 2) return geom.uvs;
    return generateUVs(geom.positions, geom.indices, 'box');
  }, [geom]);

  const islands = useMemo(() => detectUVIslands(geom.indices, uvs), [geom.indices, uvs]);
  const overlaps = useMemo(
    () => (showOverlaps ? detectUVOverlaps(geom.indices, uvs) : { overlappingPairs: [], overlappingTriangles: [], checkedPairs: 0 }),
    [geom.indices, uvs, showOverlaps],
  );
  const overlapSet = useMemo(() => new Set(overlaps.overlappingTriangles), [overlaps]);

  const triIsland = useMemo(() => {
    const map = new Map<number, number>();
    islands.forEach((isl) => isl.triangles.forEach((t) => map.set(t, isl.id)));
    return map;
  }, [islands]);

  // Draw UV space on Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const margin = 32;
    const size = Math.min(w, h) - margin * 2;
    const ox = (w - size) / 2;
    const oy = (h - size) / 2;
    const toX = (u: number) => ox + u * size;
    const toY = (v: number) => oy + (1 - v) * size;

    ctx.fillStyle = '#0b0913';
    ctx.fillRect(0, 0, w, h);

    // Grid
    ctx.strokeStyle = '#241e33';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      ctx.beginPath();
      ctx.moveTo(toX(t), toY(0));
      ctx.lineTo(toX(t), toY(1));
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(toX(0), toY(t));
      ctx.lineTo(toX(1), toY(t));
      ctx.stroke();
    }

    // [0,1] border
    ctx.strokeStyle = '#7550bd';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(ox, oy, size, size);

    // Triangles
    const triCount = Math.floor(geom.indices.length / 3);
    for (let t = 0; t < triCount; t++) {
      const a = geom.indices[t * 3];
      const b = geom.indices[t * 3 + 1];
      const c = geom.indices[t * 3 + 2];
      const isOverlap = overlapSet.has(t);
      const islId = triIsland.get(t) ?? 0;
      const baseColor = ISLAND_COLORS[islId % ISLAND_COLORS.length];

      ctx.beginPath();
      ctx.moveTo(toX(uvs[a * 2] ?? 0), toY(uvs[a * 2 + 1] ?? 0));
      ctx.lineTo(toX(uvs[b * 2] ?? 0), toY(uvs[b * 2 + 1] ?? 0));
      ctx.lineTo(toX(uvs[c * 2] ?? 0), toY(uvs[c * 2 + 1] ?? 0));
      ctx.closePath();

      ctx.fillStyle = isOverlap ? 'rgba(255, 77, 109, 0.32)' : `${baseColor}26`;
      ctx.fill();
      ctx.strokeStyle = isOverlap ? '#ff4d6d' : baseColor;
      ctx.lineWidth = isOverlap ? 1.4 : 0.9;
      ctx.stroke();
    }

    // Vertices
    const vertCount = Math.floor(uvs.length / 2);
    for (let i = 0; i < vertCount; i++) {
      const x = toX(uvs[i * 2]);
      const y = toY(uvs[i * 2 + 1]);
      const active = i === selectedVert;
      ctx.beginPath();
      ctx.arc(x, y, active ? 5 : 2.2, 0, Math.PI * 2);
      ctx.fillStyle = active ? '#ffdf55' : '#cfc4e4';
      ctx.fill();
    }

    // Axis labels
    ctx.fillStyle = '#8b829e';
    ctx.font = '10px DM Sans, sans-serif';
    ctx.fillText('0,0', ox - 2, oy + size + 14);
    ctx.fillText('1,0 (U)', ox + size - 32, oy + size + 14);
    ctx.fillText('0,1 (V)', ox - 2, oy - 8);
  }, [geom.indices, uvs, triIsland, overlapSet, selectedVert]);

  const pointerToUV = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const cx = (e.clientX - rect.left) * scaleX;
    const cy = (e.clientY - rect.top) * scaleY;
    const margin = 32;
    const size = Math.min(canvas.width, canvas.height) - margin * 2;
    const ox = (canvas.width - size) / 2;
    const oy = (canvas.height - size) / 2;
    const u = Math.max(-0.5, Math.min(1.5, (cx - ox) / size));
    const v = Math.max(-0.5, Math.min(1.5, 1 - (cy - oy) / size));
    return [u, v];
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const [u, v] = pointerToUV(e);
    const vertCount = Math.floor(uvs.length / 2);
    let best = -1;
    let bestDist = 0.045;
    for (let i = 0; i < vertCount; i++) {
      const d = Math.hypot((uvs[i * 2] ?? 0) - u, (uvs[i * 2 + 1] ?? 0) - v);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    if (best >= 0) {
      setSelectedVert(best);
      setDraggingVert(best);
      setStatusNote(`Selected UV vertex #${best}`);
    } else {
      setSelectedVert(null);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (draggingVert === null) return;
    const [u, v] = pointerToUV(e);
    const nextUVs = setVertexUV(uvs, draggingVert, u, v);
    onApply('UV Drag', {
      ...part,
      geometryData: { ...geom, uvs: nextUVs },
    });
  };

  const handlePointerUp = () => setDraggingVert(null);

  const commitProject = () => {
    const nextUVs = generateUVs(geom.positions, geom.indices, projMode);
    onApply(`UV Project (${projMode})`, {
      ...part,
      geometryData: { ...geom, uvs: nextUVs },
    });
    setStatusNote(`Applied ${projMode} projection.`);
  };

  const commitTransform = () => {
    const nextUVs = transformUVs(uvs, { scaleU, scaleV, rotationDeg: rotDeg });
    onApply('UV Transform', {
      ...part,
      geometryData: { ...geom, uvs: nextUVs },
    });
    setStatusNote(`Scaled (${scaleU}x, ${scaleV}x) & rotated ${rotDeg}°.`);
  };

  const commitSeparate = () => {
    const sep = separateUVIslands(geom.positions, geom.indices, uvs);
    onApply('Separate UV Islands', {
      ...part,
      geometryData: { ...geom, positions: sep.positions, indices: sep.indices, uvs: sep.uvs },
    });
    setStatusNote(`Separated into ${islands.length} independent island(s).`);
  };

  const commitPack = () => {
    const { geometry, islands: packed } = packUVIslands(geom.positions, geom.indices, uvs, padding);
    onApply('Pack UVs', {
      ...part,
      geometryData: {
        ...geom,
        positions: geometry.positions,
        indices: geometry.indices,
        uvs: geometry.uvs,
      },
    });
    setStatusNote(`Packed ${packed.length} UV island(s) into [0,1]² (padding ${padding}).`);
  };

  const updateSelectedUV = (axis: 0 | 1, val: number) => {
    if (selectedVert === null) return;
    const u = axis === 0 ? val : uvs[selectedVert * 2] ?? 0;
    const v = axis === 1 ? val : uvs[selectedVert * 2 + 1] ?? 0;
    const nextUVs = setVertexUV(uvs, selectedVert, u, v);
    onApply('Edit UV Vertex', {
      ...part,
      geometryData: { ...geom, uvs: nextUVs },
    });
  };

  return (
    <div className="overlay" onClick={onClose}>
      <section className="modal uv-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <small>APEX UV SYSTEM · PHASE 6</small>
            <h2>UV Editor — {part.name}</h2>
          </div>
          <button className="icon" onClick={onClose} title="Close UV Editor">
            <X size={18} />
          </button>
        </div>

        <div className="uv-layout">
          <div className="uv-canvas-wrap">
            <canvas
              ref={canvasRef}
              width={460}
              height={460}
              className="uv-canvas"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerLeave={handlePointerUp}
            />
            <div className="uv-metrics">
              <span><Layers size={12} /> Islands: <b>{islands.length}</b></span>
              <span><Grid3X3 size={12} /> UVs: <b>{Math.floor(uvs.length / 2)}</b></span>
              <span className={overlaps.overlappingPairs.length > 0 ? 'warn-text' : ''}>
                <AlertTriangle size={12} /> Overlaps: <b>{overlaps.overlappingPairs.length}</b>
              </span>
            </div>
          </div>

          <div className="uv-controls">
            <label>PROJECTION</label>
            <div className="uv-row">
              <select
                value={projMode}
                onChange={(e) => setProjMode(e.target.value as UVProjectionMode)}
              >
                <option value="box">Box (Tri-Planar)</option>
                <option value="planar-xy">Planar XY</option>
                <option value="planar-xz">Planar XZ</option>
                <option value="planar-yz">Planar YZ</option>
                <option value="cylindrical">Cylindrical</option>
                <option value="spherical">Spherical</option>
              </select>
              <button onClick={commitProject}>Apply</button>
            </div>

            <label>TRANSFORM (SCALE / ROTATE)</label>
            <div className="uv-grid3">
              <label>
                <span>SU</span>
                <input
                  type="number"
                  step="0.1"
                  value={scaleU}
                  onChange={(e) => setScaleU(Number(e.target.value) || 1)}
                />
              </label>
              <label>
                <span>SV</span>
                <input
                  type="number"
                  step="0.1"
                  value={scaleV}
                  onChange={(e) => setScaleV(Number(e.target.value) || 1)}
                />
              </label>
              <label>
                <span>°</span>
                <input
                  type="number"
                  step="15"
                  value={rotDeg}
                  onChange={(e) => setRotDeg(Number(e.target.value) || 0)}
                />
              </label>
            </div>
            <button className="uv-btn-wide" onClick={commitTransform}>
              <RotateCw size={13} /> Apply UV Scale / Rotation
            </button>

            <label>ISLANDS & PACKING</label>
            <div className="uv-row">
              <label className="uv-pad-label">
                Pad
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="0.15"
                  value={padding}
                  onChange={(e) => setPadding(Math.max(0, Math.min(0.15, Number(e.target.value) || 0)))}
                />
              </label>
              <button onClick={commitSeparate}>Separate</button>
              <button className="uv-accent" onClick={commitPack}>
                <Minimize2 size={13} /> Pack [0,1]
              </button>
            </div>

            <label className="wire-toggle">
              <input
                type="checkbox"
                checked={showOverlaps}
                onChange={(e) => setShowOverlaps(e.target.checked)}
              />
              Highlight overlapping UV triangles (red)
            </label>

            {selectedVert !== null && (
              <>
                <label>SELECTED VERTEX #{selectedVert}</label>
                <div className="uv-grid3">
                  <label>
                    <span>U</span>
                    <input
                      type="number"
                      step="0.02"
                      value={Number((uvs[selectedVert * 2] ?? 0).toFixed(3))}
                      onChange={(e) => updateSelectedUV(0, Number(e.target.value) || 0)}
                    />
                  </label>
                  <label>
                    <span>V</span>
                    <input
                      type="number"
                      step="0.02"
                      value={Number((uvs[selectedVert * 2 + 1] ?? 0).toFixed(3))}
                      onChange={(e) => updateSelectedUV(1, Number(e.target.value) || 0)}
                    />
                  </label>
                </div>
              </>
            )}

            <p className="uv-status">{statusNote}</p>
          </div>
        </div>
      </section>
    </div>
  );
}
