import React, { useMemo, useState } from 'react';
import {
  Scissors,
  ShieldCheck,
  Sparkles,
  Wrench,
  Layers,
  Eye,
  AlertTriangle,
  CheckCircle2,
  GitMerge,
} from 'lucide-react';
import { extractGeometryData, type GeometryData, type MeshPart } from '../engine/geometry';
import { bevelEdges, bevelVertices } from '../engine/bevel';
import {
  computeFlatNormals,
  computeSmoothNormals,
  computeWeightedNormals,
  flipNormalsData,
  recalculateNormals,
} from '../engine/normals';
import {
  autoRepairMesh,
  repairRemoveDegenerates,
  repairWeldDuplicates,
  validateMeshFull,
} from '../engine/validation';
import {
  bridgeEdgeLoops,
  connectVertices,
  dissolveEdges,
  dissolveFaces,
  dissolveVertices,
  extrudeEdges,
  extrudeFaceRegion,
  extrudeFacesIndividual,
  fillHoles,
  insetOutsetFaces,
  joinMeshGeometries,
  knifeCutFace,
  separateMeshByFaces,
  weldSelectedVertices,
  type OpsEdgePair,
} from '../engine/meshOps';

type Tab = 'topology' | 'bevel' | 'extrusion' | 'normals';

interface Phase7PanelProps {
  selected: MeshPart | null;
  secondary: MeshPart | null;
  selectedFaces: number[];
  selectedVertices: number[];
  selectedEdges: OpsEdgePair[];
  showNormals: boolean;
  onToggleNormals: (val: boolean) => void;
  onUpdatePart: (label: string, part: MeshPart) => void;
  onReplaceWithTwo: (label: string, remaining: MeshPart, separated: MeshPart) => void;
  onJoinSelected: (label: string, merged: MeshPart, removeId: string) => void;
  onPreviewGeometry: (geom: GeometryData | null) => void;
  onStatus: (msg: string) => void;
}

export function Phase7Panel({
  selected,
  secondary,
  selectedFaces,
  selectedVertices,
  selectedEdges,
  showNormals,
  onToggleNormals,
  onUpdatePart,
  onReplaceWithTwo,
  onJoinSelected,
  onPreviewGeometry,
  onStatus,
}: Phase7PanelProps) {
  const [tab, setTab] = useState<Tab>('bevel');
  const [bevelTarget, setBevelTarget] = useState<'edge' | 'vertex'>('edge');
  const [bevelWidth, setBevelWidth] = useState(0.08);
  const [bevelSegments, setBevelSegments] = useState(2);
  const [bevelProfile, setBevelProfile] = useState(0.6);
  const [clampOverlap, setClampOverlap] = useState(true);
  const [previewActive, setPreviewActive] = useState(false);

  const [extrudeDist, setExtrudeDist] = useState(0.35);
  const [insetAmount, setInsetAmount] = useState(0.2);
  const [knifeT, setKnifeT] = useState(0.5);
  const [savedLoopA, setSavedLoopA] = useState<OpsEdgePair[] | null>(null);

  const baseGeom = useMemo(() => (selected ? extractGeometryData(selected) : null), [selected]);
  const validation = useMemo(() => (baseGeom ? validateMeshFull(baseGeom) : null), [baseGeom]);

  const computeBevelPreview = () => {
    if (!baseGeom || !selected) {
      onStatus('Select an object first.');
      return null;
    }
    try {
      const opts = { width: bevelWidth, segments: bevelSegments, profile: bevelProfile, clampOverlap };
      if (bevelTarget === 'edge') {
        if (selectedEdges.length === 0) throw new Error('Select an edge (or loop) in Edge mode first.');
        return bevelEdges(baseGeom, selectedEdges, opts);
      } else {
        if (selectedVertices.length === 0) throw new Error('Select at least one vertex in Vertex mode first.');
        return bevelVertices(baseGeom, selectedVertices, opts);
      }
    } catch (e) {
      onStatus(e instanceof Error ? e.message : 'Bevel failed.');
      return null;
    }
  };

  const toggleBevelPreview = () => {
    if (previewActive) {
      onPreviewGeometry(null);
      setPreviewActive(false);
      onStatus('Bevel preview cleared.');
      return;
    }
    const res = computeBevelPreview();
    if (!res) return;
    onPreviewGeometry(res.geometry);
    setPreviewActive(true);
    onStatus(
      `Bevel preview active: +${res.addedVertices} verts, +${res.addedTriangles} tris${res.clamped ? ' (overlap clamped)' : ''}.`,
    );
  };

  const applyBevel = () => {
    if (!selected) return;
    const res = computeBevelPreview();
    if (!res) return;
    onPreviewGeometry(null);
    setPreviewActive(false);
    onUpdatePart(
      bevelTarget === 'edge' ? 'Edge Bevel' : 'Vertex Bevel',
      { ...selected, geometryData: { ...res.geometry, normals: undefined } },
    );
    onStatus(
      `${bevelTarget === 'edge' ? 'Edge' : 'Vertex'} bevel applied (w=${res.effectiveWidth.toFixed(3)}, segs=${bevelSegments}${res.clamped ? ', clamped' : ''}).`,
    );
  };

  const runOp = (label: string, fn: (g: GeometryData) => GeometryData, extraNote?: string) => {
    if (!selected || !baseGeom) {
      onStatus('Select an object first.');
      return;
    }
    try {
      const next = fn(baseGeom);
      onPreviewGeometry(null);
      setPreviewActive(false);
      onUpdatePart(label, { ...selected, geometryData: next });
      onStatus(extraNote ?? `${label} applied.`);
    } catch (e) {
      onStatus(e instanceof Error ? e.message : `${label} failed.`);
    }
  };

  const runSeparate = () => {
    if (!selected || !baseGeom) return;
    try {
      const { remaining, separated } = separateMeshByFaces(baseGeom, selectedFaces);
      const sepPart: MeshPart = {
        ...selected,
        id: crypto.randomUUID(),
        name: `${selected.name} (Separated)`,
        geometryData: separated,
      };
      onReplaceWithTwo('Separate Mesh', { ...selected, geometryData: remaining }, sepPart);
    } catch (e) {
      onStatus(e instanceof Error ? e.message : 'Separate mesh failed.');
    }
  };

  const runJoin = () => {
    if (!selected || !secondary || selected.id === secondary.id) {
      onStatus('Select distinct primary and secondary objects in the Boolean panel to Join.');
      return;
    }
    const pGeom = extractGeometryData(selected);
    const sGeom = extractGeometryData(secondary);
    const offset: [number, number, number] = [
      secondary.position[0] - selected.position[0],
      secondary.position[1] - selected.position[1],
      secondary.position[2] - selected.position[2],
    ];
    const joined = joinMeshGeometries(pGeom, sGeom, offset);
    onJoinSelected(
      'Join Meshes',
      { ...selected, name: `${selected.name} + ${secondary.name}`, geometryData: joined },
      secondary.id,
    );
  };

  return (
    <div className="panel phase7-panel">
      <div className="subhead">
        <span className="sub-icon">
          <Wrench size={14} /> ADVANCED MESH MODELLING
        </span>
        <span>PHASE 7 · BEVEL · EXTRUDE · NORMALS · VALIDATION</span>
      </div>

      <div className="p7-tabs">
        <button className={tab === 'bevel' ? 'on' : ''} onClick={() => setTab('bevel')}>
          <Scissors size={13} /> Bevel System
        </button>
        <button className={tab === 'topology' ? 'on' : ''} onClick={() => setTab('topology')}>
          <GitMerge size={13} /> Topology Tools
        </button>
        <button className={tab === 'extrusion' ? 'on' : ''} onClick={() => setTab('extrusion')}>
          <Layers size={13} /> Extrusion
        </button>
        <button className={tab === 'normals' ? 'on' : ''} onClick={() => setTab('normals')}>
          <ShieldCheck size={13} /> Normals &amp; Validation
        </button>
      </div>

      {tab === 'bevel' && (
        <div className="p7-body">
          <div className="p7-row">
            <button
              className={bevelTarget === 'edge' ? 'tool-active' : ''}
              onClick={() => setBevelTarget('edge')}
            >
              Edge Bevel ({selectedEdges.length} sel)
            </button>
            <button
              className={bevelTarget === 'vertex' ? 'tool-active' : ''}
              onClick={() => setBevelTarget('vertex')}
            >
              Vertex Bevel ({selectedVertices.length} sel)
            </button>
            <label className="wire-toggle">
              <input
                type="checkbox"
                checked={clampOverlap}
                onChange={(e) => setClampOverlap(e.target.checked)}
              />
              Clamp overlap
            </label>
          </div>
          <div className="p7-sliders">
            <label>
              Width <b>{bevelWidth.toFixed(3)}</b>
              <input
                type="range"
                min="0.01"
                max="0.5"
                step="0.01"
                value={bevelWidth}
                onChange={(e) => setBevelWidth(Number(e.target.value))}
              />
            </label>
            <label>
              Segments <b>{bevelSegments}</b>
              <input
                type="range"
                min="1"
                max="6"
                step="1"
                value={bevelSegments}
                onChange={(e) => setBevelSegments(Number(e.target.value))}
              />
            </label>
            <label>
              Profile <b>{bevelProfile.toFixed(2)}</b>
              <input
                type="range"
                min="0.1"
                max="0.9"
                step="0.05"
                value={bevelProfile}
                onChange={(e) => setBevelProfile(Number(e.target.value))}
              />
            </label>
          </div>
          <div className="p7-row">
            <button onClick={toggleBevelPreview}>
              <Eye size={13} /> {previewActive ? 'Clear Preview' : 'Preview Bevel'}
            </button>
            <button className="btn-accent" onClick={applyBevel} disabled={!selected}>
              <Sparkles size={13} /> Apply {bevelTarget === 'edge' ? 'Edge' : 'Vertex'} Bevel
            </button>
          </div>
          <small className="p7-hint">
            Geometry-based bevel modifies actual mesh vertices and faces (not a bounding-box rounded cube). Tip: Shift+Click to multi-select vertices or use Edge Loop/Ring before beveling.
          </small>
        </div>
      )}

      {tab === 'topology' && (
        <div className="p7-body">
          <div className="p7-grid">
            <label className="p7-inline-slider">
              Knife t={knifeT.toFixed(2)}
              <input type="range" min="0.15" max="0.85" step="0.05" value={knifeT} onChange={(e) => setKnifeT(Number(e.target.value))} />
            </label>
            <button onClick={() => runOp('Knife Cut', (g) => knifeCutFace(g, selectedFaces[0] ?? -1, knifeT).geometry)}>
              Knife Cut Face
            </button>
            <button onClick={() => runOp('Weld to Center', (g) => weldSelectedVertices(g, selectedVertices, 'center'))}>
              Weld Center ({selectedVertices.length})
            </button>
            <button onClick={() => runOp('Weld to First', (g) => weldSelectedVertices(g, selectedVertices, 'first'))}>
              Merge First
            </button>
            <button onClick={() => runOp('Dissolve Vertices', (g) => dissolveVertices(g, selectedVertices))}>
              Dissolve Verts
            </button>
            <button onClick={() => runOp('Dissolve Edges', (g) => dissolveEdges(g, selectedEdges))}>
              Dissolve Edges
            </button>
            <button onClick={() => runOp('Dissolve Faces', (g) => dissolveFaces(g, selectedFaces))}>
              Dissolve Faces
            </button>
            <button onClick={() => {
              if (!baseGeom || !selected) return;
              const res = fillHoles(baseGeom);
              onUpdatePart('Fill Holes', { ...selected, geometryData: res.geometry });
              onStatus(`Filled ${res.holesFilled} open hole loop(s).`);
            }}>
              Fill Holes
            </button>
            <button onClick={() => {
              if (selectedEdges.length === 0) { onStatus('Select edges first, then store Loop A.'); return; }
              setSavedLoopA(selectedEdges);
              onStatus(`Stored Bridge Loop A (${selectedEdges.length} edges). Select Loop B and click Bridge.`);
            }}>
              Set Bridge Loop A {savedLoopA ? `(${savedLoopA.length})` : ''}
            </button>
            <button onClick={() => {
              if (!savedLoopA) { onStatus('Store Bridge Loop A first.'); return; }
              runOp('Bridge Edge Loops', (g) => bridgeEdgeLoops(g, savedLoopA, selectedEdges));
              setSavedLoopA(null);
            }}>
              Bridge Loops
            </button>
            <button onClick={() => {
              if (selectedVertices.length < 2) { onStatus('Shift+Click 2 vertices to connect.'); return; }
              runOp('Connect Vertices', (g) => connectVertices(g, selectedVertices[0], selectedVertices[1]));
            }}>
              Connect Vertices
            </button>
            <button onClick={runSeparate} disabled={selectedFaces.length === 0}>
              Separate Faces
            </button>
            <button onClick={runJoin} disabled={!secondary || secondary?.id === selected?.id}>
              Join w/ Secondary
            </button>
          </div>
          <small className="p7-hint">
            Multi-select vertices or faces using <b>Shift+Click</b> in the 3D viewport. Active: {selectedVertices.length} vert(s), {selectedEdges.length} edge(s), {selectedFaces.length} face(s).
          </small>
        </div>
      )}

      {tab === 'extrusion' && (
        <div className="p7-body">
          <div className="p7-sliders">
            <label>
              Extrude Distance <b>{extrudeDist.toFixed(2)}</b>
              <input type="range" min="-1" max="2" step="0.05" value={extrudeDist} onChange={(e) => setExtrudeDist(Number(e.target.value))} />
            </label>
            <label>
              Inset / Outset Amount <b>{insetAmount.toFixed(2)}</b>
              <input type="range" min="0.05" max="0.7" step="0.05" value={insetAmount} onChange={(e) => setInsetAmount(Number(e.target.value))} />
            </label>
          </div>
          <div className="p7-row">
            <button className="btn-accent" onClick={() => runOp('Region Extrude', (g) => extrudeFaceRegion(g, selectedFaces, extrudeDist))}>
              Region Extrude ({selectedFaces.length})
            </button>
            <button onClick={() => runOp('Individual Extrude', (g) => extrudeFacesIndividual(g, selectedFaces, extrudeDist))}>
              Individual Faces
            </button>
            <button onClick={() => runOp('Edge Extrude', (g) => extrudeEdges(g, selectedEdges, [0, 1, 0], extrudeDist))}>
              Extrude Edge ({selectedEdges.length})
            </button>
            <button onClick={() => runOp('Inset Faces', (g) => insetOutsetFaces(g, selectedFaces, insetAmount, 'inset'))}>
              Inset
            </button>
            <button onClick={() => runOp('Outset Faces', (g) => insetOutsetFaces(g, selectedFaces, insetAmount, 'outset'))}>
              Outset
            </button>
          </div>
        </div>
      )}

      {tab === 'normals' && (
        <div className="p7-body">
          <div className="p7-row">
            <button onClick={() => {
              if (!baseGeom || !selected) return;
              const r = recalculateNormals(baseGeom);
              onUpdatePart('Recalculate Normals', { ...selected, geometryData: r.geometry });
              onStatus(`Normals recalculated${r.flipped ? ' (winding flipped outward)' : ''}.`);
            }}>
              Recalculate Normals
            </button>
            <button onClick={() => runOp('Flip Normals', flipNormalsData)}>
              Flip Normals
            </button>
            <button onClick={() => runOp('Smooth Shading', computeSmoothNormals)}>
              Smooth Shading
            </button>
            <button onClick={() => runOp('Flat Shading', computeFlatNormals)}>
              Flat Shading
            </button>
            <button onClick={() => runOp('Weighted Normals', computeWeightedNormals)}>
              Weighted Normals
            </button>
            <label className="wire-toggle">
              <input
                type="checkbox"
                checked={showNormals}
                onChange={(e) => onToggleNormals(e.target.checked)}
              />
              Visualize normals
            </label>
          </div>

          {validation && (
            <div className="val-box">
              <div className="val-head">
                {validation.isClean ? (
                  <span className="val-ok"><CheckCircle2 size={14} /> Mesh validation passed</span>
                ) : (
                  <span className="val-warn"><AlertTriangle size={14} /> Issues / advisories detected</span>
                )}
                <div className="val-repairs">
                  <button onClick={() => runOp('Remove Degenerates', (g) => repairRemoveDegenerates(g).geometry)}>
                    Remove Degenerates
                  </button>
                  <button onClick={() => runOp('Weld Duplicates', (g) => repairWeldDuplicates(g).geometry)}>
                    Weld Duplicates
                  </button>
                  <button className="btn-accent" onClick={() => {
                    if (!baseGeom || !selected) return;
                    const res = autoRepairMesh(baseGeom);
                    onUpdatePart('Auto-Repair Mesh', { ...selected, geometryData: res.geometry });
                    onStatus(res.summary);
                  }}>
                    Auto-Repair
                  </button>
                </div>
              </div>
              <div className="val-stats">
                <span>Non-Manifold: <b className={validation.nonManifoldEdges ? 'warn-text' : ''}>{validation.nonManifoldEdges}</b></span>
                <span>Duplicates: <b>{validation.duplicateVertices}</b></span>
                <span>Degenerate: <b className={validation.degenerateFaces ? 'warn-text' : ''}>{validation.degenerateFaces}</b></span>
                <span>Zero-Area: <b className={validation.zeroAreaTriangles ? 'warn-text' : ''}>{validation.zeroAreaTriangles}</b></span>
                <span>Open Boundaries: <b className={validation.openBoundaries ? 'warn-text' : ''}>{validation.openBoundaries} ({validation.boundaryLoops} loops)</b></span>
                <span>Self-Intersections: <b className={validation.selfIntersections ? 'warn-text' : ''}>{validation.selfIntersections}</b></span>
                <span>Invalid Normals: <b className={validation.invalidNormals ? 'warn-text' : ''}>{validation.invalidNormals}</b></span>
              </div>
              {validation.suggestions.length > 0 && (
                <ul className="val-suggestions">
                  {validation.suggestions.map((s, i) => <li key={i}>{s}</li>)}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
