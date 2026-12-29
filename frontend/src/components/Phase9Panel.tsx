import React, { useState } from 'react';
import { Boxes, Eye, GitBranch, Minimize2, Sparkles, Plus, Trash2 } from 'lucide-react';
import { extractGeometryData, type GeometryData, type MeshPart } from '../engine/geometry';
import { catmullClarkSubdivide, decimateMesh, voxelRemesh } from '../engine/remesh';
import {
  addRetopoEdge,
  addRetopoFace,
  addRetopoVertex,
  createEmptyRetopo,
  retopoToGeometryData,
  type RetopoMesh,
} from '../engine/retopology';

type Tab = 'voxel' | 'retopo' | 'decimate' | 'subdiv';

interface Phase9PanelProps {
  selected: MeshPart | null;
  onUpdatePart: (label: string, part: MeshPart) => void;
  onAddPart: (label: string, part: MeshPart) => void;
  onPreviewGeometry: (geom: GeometryData | null) => void;
  onStatus: (msg: string) => void;
}

export function Phase9Panel({
  selected,
  onUpdatePart,
  onAddPart,
  onPreviewGeometry,
  onStatus,
}: Phase9PanelProps) {
  const [tab, setTab] = useState<Tab>('voxel');

  // Voxel Remesh
  const [voxelSize, setVoxelSize] = useState(0.18);
  const [voxelSmooth, setVoxelSmooth] = useState(1);
  const [voxelPreview, setVoxelPreview] = useState(false);

  // Decimation
  const [decimateRatio, setDecimateRatio] = useState(0.5);
  const [targetTris, setTargetTris] = useState(120);
  const [useTargetCount, setUseTargetCount] = useState(false);

  // Catmull-Clark Subdivision
  const [ccLevel, setCcLevel] = useState(1);
  const [ccPreview, setCcPreview] = useState(false);

  // Retopology
  const [retopo, setRetopo] = useState<RetopoMesh>(() => createEmptyRetopo());
  const [snapSurface, setSnapSurface] = useState(true);
  const [retopoMirrorX, setRetopoMirrorX] = useState(true);
  const [vertInput, setVertInput] = useState('0, 0.5, 0.5');
  const [edgeInput, setEdgeInput] = useState('0, 1');
  const [faceInput, setFaceInput] = useState('0, 1, 2');

  const clearPreview = () => {
    setVoxelPreview(false);
    setCcPreview(false);
    onPreviewGeometry(null);
  };

  const toggleVoxelPreview = () => {
    if (!selected) { onStatus('Select an object first.'); return; }
    if (voxelPreview) { clearPreview(); onStatus('Voxel preview cleared.'); return; }
    try {
      const res = voxelRemesh(extractGeometryData(selected), voxelSize, voxelSmooth);
      setCcPreview(false);
      setVoxelPreview(true);
      onPreviewGeometry(res.geometry);
      onStatus(`Voxel preview: ${res.resultTriangles} tris (${res.voxelCount} voxels)${res.clamped ? ' [size clamped]' : ''}.`);
    } catch (e) {
      onStatus(e instanceof Error ? e.message : 'Voxel preview failed.');
    }
  };

  const applyVoxelRemesh = () => {
    if (!selected) return;
    try {
      const res = voxelRemesh(extractGeometryData(selected), voxelSize, voxelSmooth);
      clearPreview();
      onUpdatePart('Voxel Remesh', { ...selected, geometryData: res.geometry });
      onStatus(`Voxel remesh applied: ${res.originalTriangles} → ${res.resultTriangles} tris.`);
    } catch (e) {
      onStatus(e instanceof Error ? e.message : 'Voxel remesh failed.');
    }
  };

  const applyDecimation = () => {
    if (!selected) { onStatus('Select an object first.'); return; }
    try {
      const res = decimateMesh(
        extractGeometryData(selected),
        useTargetCount ? { targetTriangles: targetTris } : { ratio: decimateRatio },
      );
      clearPreview();
      onUpdatePart('Decimation', { ...selected, geometryData: res.geometry });
      onStatus(`Decimated: ${res.originalTriangles} → ${res.resultTriangles} tris.`);
    } catch (e) {
      onStatus(e instanceof Error ? e.message : 'Decimation failed.');
    }
  };

  const toggleCCPreview = () => {
    if (!selected) { onStatus('Select an object first.'); return; }
    if (ccPreview) { clearPreview(); onStatus('Subdivision preview cleared.'); return; }
    try {
      const res = catmullClarkSubdivide(extractGeometryData(selected), ccLevel);
      setVoxelPreview(false);
      setCcPreview(true);
      onPreviewGeometry(res.geometry);
      onStatus(`Catmull-Clark preview (L${ccLevel}): ${res.resultTriangles} tris${res.clamped ? ' [capped]' : ''}.`);
    } catch (e) {
      onStatus(e instanceof Error ? e.message : 'Subdivision preview failed.');
    }
  };

  const applyCCSubdiv = () => {
    if (!selected) return;
    try {
      const res = catmullClarkSubdivide(extractGeometryData(selected), ccLevel);
      clearPreview();
      onUpdatePart(`Catmull-Clark L${ccLevel}`, { ...selected, geometryData: res.geometry });
      onStatus(`Catmull-Clark applied: ${res.originalTriangles} → ${res.resultTriangles} tris.`);
    } catch (e) {
      onStatus(e instanceof Error ? e.message : 'Subdivision failed.');
    }
  };

  const parseNums = (str: string, len: number): number[] | null => {
    const nums = str.split(/[,\s]+/).map(Number).filter((n) => Number.isFinite(n));
    return nums.length >= len ? nums.slice(0, len) : null;
  };

  const addVert = () => {
    const p = parseNums(vertInput, 3);
    if (!p) { onStatus('Enter 3 numbers: x, y, z'); return; }
    const ref = selected ? extractGeometryData(selected) : null;
    const next = addRetopoVertex(retopo, [p[0], p[1], p[2]], ref, snapSurface, retopoMirrorX);
    setRetopo(next);
    onStatus(`Added retopo vertex (total: ${next.vertices.length}).`);
  };

  const addEdge = () => {
    const pair = parseNums(edgeInput, 2);
    if (!pair) { onStatus('Enter 2 vertex indices: a, b'); return; }
    try {
      const next = addRetopoEdge(retopo, Math.round(pair[0]), Math.round(pair[1]));
      setRetopo(next);
      onStatus(`Added retopo edge (total: ${next.edges.length}).`);
    } catch (e) {
      onStatus(e instanceof Error ? e.message : 'Invalid edge indices.');
    }
  };

  const addFace = () => {
    const tri = parseNums(faceInput, 3);
    if (!tri) { onStatus('Enter 3 vertex indices: a, b, c'); return; }
    try {
      const next = addRetopoFace(retopo, Math.round(tri[0]), Math.round(tri[1]), Math.round(tri[2]));
      setRetopo(next);
      onStatus(`Added retopo face (total: ${next.faces.length}).`);
    } catch (e) {
      onStatus(e instanceof Error ? e.message : 'Invalid face indices.');
    }
  };

  const convertRetopo = () => {
    try {
      const gd = retopoToGeometryData(retopo);
      const part: MeshPart = {
        id: crypto.randomUUID(),
        primitive: 'box',
        name: selected ? `${selected.name} Retopo` : 'Retopo Mesh',
        position: selected ? [...selected.position] : [0, 0.5, 0],
        rotation: selected?.rotation ? [...selected.rotation] : [0, 0, 0],
        scale: [1, 1, 1],
        color: '#38d9f5',
        wireframe: false,
        geometryData: gd,
      };
      onAddPart('Create Retopo Mesh', part);
      setRetopo(createEmptyRetopo());
    } catch (e) {
      onStatus(e instanceof Error ? e.message : 'Retopo conversion failed.');
    }
  };

  return (
    <div className="panel phase9-panel">
      <div className="subhead">
        <span className="sub-icon">
          <Boxes size={14} /> REMESHING &amp; RETOPOLOGY
        </span>
        <span>PHASE 9 · VOXEL · RETOPO · DECIMATE · CATMULL-CLARK</span>
      </div>

      <div className="p7-tabs">
        <button className={tab === 'voxel' ? 'on' : ''} onClick={() => setTab('voxel')}>
          <Boxes size={13} /> Voxel Remesh
        </button>
        <button className={tab === 'retopo' ? 'on' : ''} onClick={() => setTab('retopo')}>
          <GitBranch size={13} /> Retopology
        </button>
        <button className={tab === 'decimate' ? 'on' : ''} onClick={() => setTab('decimate')}>
          <Minimize2 size={13} /> Decimation
        </button>
        <button className={tab === 'subdiv' ? 'on' : ''} onClick={() => setTab('subdiv')}>
          <Sparkles size={13} /> Catmull-Clark
        </button>
      </div>

      {tab === 'voxel' && (
        <div className="p7-body">
          <div className="p7-sliders">
            <label>
              Voxel Size <b>{voxelSize.toFixed(2)}</b>
              <input type="range" min="0.06" max="0.6" step="0.02" value={voxelSize} onChange={(e) => setVoxelSize(Number(e.target.value))} />
            </label>
            <label>
              Smoothing Passes <b>{voxelSmooth}</b>
              <input type="range" min="0" max="3" step="1" value={voxelSmooth} onChange={(e) => setVoxelSmooth(Number(e.target.value))} />
            </label>
          </div>
          <div className="p7-row">
            <button onClick={toggleVoxelPreview}>
              <Eye size={13} /> {voxelPreview ? 'Clear Preview' : 'Preview Remesh'}
            </button>
            <button className="btn-accent" onClick={applyVoxelRemesh} disabled={!selected}>
              Apply Voxel Remesh
            </button>
          </div>
        </div>
      )}

      {tab === 'decimate' && (
        <div className="p7-body">
          <div className="p7-row">
            <label className="wire-toggle">
              <input type="checkbox" checked={useTargetCount} onChange={(e) => setUseTargetCount(e.target.checked)} />
              Use exact target triangle count
            </label>
          </div>
          <div className="p7-sliders">
            {!useTargetCount ? (
              <label>
                Keep Ratio <b>{Math.round(decimateRatio * 100)}%</b>
                <input type="range" min="0.1" max="0.95" step="0.05" value={decimateRatio} onChange={(e) => setDecimateRatio(Number(e.target.value))} />
              </label>
            ) : (
              <label>
                Target Triangles <b>{targetTris}</b>
                <input type="number" min="4" max="5000" value={targetTris} onChange={(e) => setTargetTris(Math.max(4, Number(e.target.value) || 4))} className="mini-num" style={{ width: 90 }} />
              </label>
            )}
          </div>
          <div className="p7-row">
            <button className="btn-accent" onClick={applyDecimation} disabled={!selected}>
              <Minimize2 size={13} /> Apply Decimation
            </button>
          </div>
        </div>
      )}

      {tab === 'subdiv' && (
        <div className="p7-body">
          <div className="p7-sliders">
            <label>
              Subdivision Level <b>{ccLevel}</b>
              <input type="range" min="1" max="3" step="1" value={ccLevel} onChange={(e) => setCcLevel(Number(e.target.value))} />
            </label>
          </div>
          <div className="p7-row">
            <button onClick={toggleCCPreview}>
              <Eye size={13} /> {ccPreview ? 'Clear Preview' : 'Preview Subdivision'}
            </button>
            <button className="btn-accent" onClick={applyCCSubdiv} disabled={!selected}>
              <Sparkles size={13} /> Apply Catmull-Clark
            </button>
          </div>
        </div>
      )}

      {tab === 'retopo' && (
        <div className="p7-body">
          <div className="p7-row">
            <label className="wire-toggle">
              <input type="checkbox" checked={snapSurface} onChange={(e) => setSnapSurface(e.target.checked)} />
              Surface snapping (reference mesh)
            </label>
            <label className="wire-toggle">
              <input type="checkbox" checked={retopoMirrorX} onChange={(e) => setRetopoMirrorX(e.target.checked)} />
              X-axis symmetry
            </label>
            <button onClick={() => setRetopo(createEmptyRetopo())}>
              <Trash2 size={13} /> Clear Retopo
            </button>
          </div>
          <div className="p7-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
            <div className="retopo-input">
              <small>Place Vertex (x, y, z)</small>
              <div className="uv-row">
                <input className="name-input" value={vertInput} onChange={(e) => setVertInput(e.target.value)} />
                <button onClick={addVert}><Plus size={12} /> Add</button>
              </div>
            </div>
            <div className="retopo-input">
              <small>Create Edge (v1, v2)</small>
              <div className="uv-row">
                <input className="name-input" value={edgeInput} onChange={(e) => setEdgeInput(e.target.value)} />
                <button onClick={addEdge}><Plus size={12} /> Edge</button>
              </div>
            </div>
            <div className="retopo-input">
              <small>Create Face (v1, v2, v3)</small>
              <div className="uv-row">
                <input className="name-input" value={faceInput} onChange={(e) => setFaceInput(e.target.value)} />
                <button onClick={addFace}><Plus size={12} /> Face</button>
              </div>
            </div>
          </div>
          <div className="p7-row">
            <small className="p7-hint">
              Active Retopo Mesh: <b>{retopo.vertices.length}</b> verts · <b>{retopo.edges.length}</b> edges · <b>{retopo.faces.length}</b> faces
            </small>
            <button className="btn-accent" onClick={convertRetopo} disabled={retopo.faces.length === 0}>
              Commit to Scene Mesh
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
