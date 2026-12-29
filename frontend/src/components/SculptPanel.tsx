import React, { useMemo } from 'react';
import { Brush, Undo2, Redo2, FlipHorizontal, Activity } from 'lucide-react';
import {
  getMeshDensityInfo,
  type SculptBrush,
  type SculptFalloff,
  type SculptSymmetry,
} from '../engine/sculpt';
import { extractGeometryData, type MeshPart } from '../engine/geometry';

const BRUSHES: { id: SculptBrush; label: string }[] = [
  { id: 'draw', label: 'Draw' },
  { id: 'inflate', label: 'Inflate' },
  { id: 'smooth', label: 'Smooth' },
  { id: 'grab', label: 'Grab' },
  { id: 'flatten', label: 'Flatten' },
  { id: 'pinch', label: 'Pinch' },
  { id: 'crease', label: 'Crease' },
  { id: 'clay', label: 'Clay' },
  { id: 'scrape', label: 'Scrape' },
];

interface SculptPanelProps {
  selected: MeshPart | null;
  brush: SculptBrush;
  onBrushChange: (b: SculptBrush) => void;
  radius: number;
  onRadiusChange: (r: number) => void;
  strength: number;
  onStrengthChange: (s: number) => void;
  falloff: SculptFalloff;
  onFalloffChange: (f: SculptFalloff) => void;
  symmetry: SculptSymmetry;
  onSymmetryChange: (sym: SculptSymmetry) => void;
  invert: boolean;
  onInvertChange: (v: boolean) => void;
  pressureEnabled: boolean;
  onPressureChange: (v: boolean) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onSubdivideForSculpt: () => void;
}

export function SculptPanel({
  selected,
  brush,
  onBrushChange,
  radius,
  onRadiusChange,
  strength,
  onStrengthChange,
  falloff,
  onFalloffChange,
  symmetry,
  onSymmetryChange,
  invert,
  onInvertChange,
  pressureEnabled,
  onPressureChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onSubdivideForSculpt,
}: SculptPanelProps) {
  const density = useMemo(
    () => (selected ? getMeshDensityInfo(extractGeometryData(selected)) : null),
    [selected],
  );

  return (
    <div className="panel sculpt-panel">
      <div className="subhead">
        <span className="sub-icon">
          <Brush size={14} /> SCULPTING STUDIO · SPATIAL HASH ACCELERATED
        </span>
        <span>PHASE 8 · 9 BRUSHES · CONTINUOUS DRAG</span>
      </div>

      <div className="sculpt-brush-grid">
        {BRUSHES.map((b) => (
          <button
            key={b.id}
            className={brush === b.id ? 'tool-active' : ''}
            onClick={() => onBrushChange(b.id)}
          >
            {b.label}
          </button>
        ))}
      </div>

      <div className="p7-sliders sculpt-sliders">
        <label>
          Radius <b>{radius.toFixed(2)}</b>
          <input
            type="range"
            min="0.08"
            max="2.5"
            step="0.02"
            value={radius}
            onChange={(e) => onRadiusChange(Number(e.target.value))}
          />
        </label>
        <label>
          Strength <b>{strength.toFixed(2)}</b>
          <input
            type="range"
            min="0.02"
            max="1"
            step="0.02"
            value={strength}
            onChange={(e) => onStrengthChange(Number(e.target.value))}
          />
        </label>
        <label>
          Falloff
          <select
            className="sculpt-select"
            value={falloff}
            onChange={(e) => onFalloffChange(e.target.value as SculptFalloff)}
          >
            <option value="smooth">Smooth (Hermite)</option>
            <option value="sharp">Sharp (Cubic)</option>
            <option value="linear">Linear</option>
            <option value="constant">Constant</option>
          </select>
        </label>
      </div>

      <div className="p7-row sculpt-flags">
        <span className="sym-label">
          <FlipHorizontal size={12} /> SYMMETRY:
        </span>
        {(['x', 'y', 'z'] as const).map((axis) => (
          <button
            key={axis}
            className={symmetry[axis] ? 'sym-on' : ''}
            onClick={() => onSymmetryChange({ ...symmetry, [axis]: !symmetry[axis] })}
          >
            {axis.toUpperCase()}
          </button>
        ))}
        <i className="vdiv" />
        <label className="wire-toggle">
          <input
            type="checkbox"
            checked={invert}
            onChange={(e) => onInvertChange(e.target.checked)}
          />
          Invert Brush
        </label>
        <label className="wire-toggle">
          <input
            type="checkbox"
            checked={pressureEnabled}
            onChange={(e) => onPressureChange(e.target.checked)}
          />
          Stylus Pressure
        </label>
        <i className="vdiv" />
        <button disabled={!canUndo} onClick={onUndo} title="Undo sculpt stroke">
          <Undo2 size={13} /> Undo
        </button>
        <button disabled={!canRedo} onClick={onRedo} title="Redo sculpt stroke">
          <Redo2 size={13} /> Redo
        </button>
        <button onClick={onSubdivideForSculpt} disabled={!selected}>
          + Add Density (Subdivide)
        </button>
      </div>

      {density && (
        <div className="density-bar">
          <Activity size={13} />
          <span>Vertices: <b>{density.vertices.toLocaleString()}</b></span>
          <span>Triangles: <b>{density.triangles.toLocaleString()}</b></span>
          <span>Surface Area: <b>{density.surfaceArea.toFixed(2)} m²</b></span>
          <span>Avg Edge: <b>{density.avgEdgeLength.toFixed(3)} m</b></span>
          <span>Density: <b>{density.trianglesPerUnitArea.toFixed(1)} tris/m²</b></span>
        </div>
      )}
    </div>
  );
}
