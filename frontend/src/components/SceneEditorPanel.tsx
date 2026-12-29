import React, { useState } from 'react';
import { Camera, Sun, Move, FolderTree, Plus, Trash2, Lock, Unlock, Eye, EyeOff } from 'lucide-react';
import {
  focalLengthFromFov,
  fovFromFocalLength,
  type LightType,
  type SceneCamera,
  type SceneCollection,
  type SceneLight,
  type TransformSpace,
  type TransformTool,
  type ViewportPreset,
} from '../engine/sceneConfig';
import type { MeshPart } from '../engine/geometry';

type Tab = 'viewport' | 'cameras' | 'lighting' | 'collections';

interface SceneEditorPanelProps {
  viewportPreset: ViewportPreset;
  onViewportPreset: (p: ViewportPreset) => void;
  transformTool: TransformTool;
  onTransformTool: (t: TransformTool) => void;
  transformSpace: TransformSpace;
  onTransformSpace: (s: TransformSpace) => void;
  cameras: SceneCamera[];
  activeCameraId: string;
  onActiveCameraChange: (id: string) => void;
  onCamerasChange: (cams: SceneCamera[]) => void;
  lights: SceneLight[];
  onLightsChange: (lights: SceneLight[]) => void;
  collections: SceneCollection[];
  onCollectionsChange: (cols: SceneCollection[]) => void;
  parts: MeshPart[];
  selected: MeshPart | null;
  onUpdatePart: (p: MeshPart) => void;
  onStatus: (msg: string) => void;
}

const VIEW_PRESETS: { id: ViewportPreset; label: string }[] = [
  { id: 'perspective', label: 'Persp' },
  { id: 'ortho', label: 'Ortho' },
  { id: 'front', label: 'Front' },
  { id: 'back', label: 'Back' },
  { id: 'left', label: 'Left' },
  { id: 'right', label: 'Right' },
  { id: 'top', label: 'Top' },
  { id: 'bottom', label: 'Bottom' },
  { id: 'camera', label: 'Camera' },
];

export function SceneEditorPanel(props: SceneEditorPanelProps) {
  const [tab, setTab] = useState<Tab>('viewport');
  const [newColName, setNewColName] = useState('Props');
  const [newLightType, setNewLightType] = useState<LightType>('spot');

  const activeCam = props.cameras.find((c) => c.id === props.activeCameraId) ?? props.cameras[0];

  const addCamera = () => {
    const cam: SceneCamera = {
      id: crypto.randomUUID(),
      name: `Camera ${props.cameras.length + 1}`,
      position: [6, 4, 6],
      target: [0, 0.5, 0],
      fov: 50,
      focalLengthMm: focalLengthFromFov(50),
    };
    props.onCamerasChange([...props.cameras, cam]);
    props.onActiveCameraChange(cam.id);
    props.onStatus(`Created '${cam.name}'.`);
  };

  const updateCam = (id: string, patch: Partial<SceneCamera>) => {
    props.onCamerasChange(props.cameras.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const addLight = () => {
    const l: SceneLight = {
      id: crypto.randomUUID(),
      name: `${newLightType[0].toUpperCase() + newLightType.slice(1)} ${props.lights.length + 1}`,
      type: newLightType,
      color: '#ffdf55',
      intensity: 2.0,
      position: [3, 6, 3],
      enabled: true,
    };
    props.onLightsChange([...props.lights, l]);
    props.onStatus(`Added ${l.name}.`);
  };

  const addCollection = () => {
    const c: SceneCollection = {
      id: crypto.randomUUID(),
      name: newColName.trim() || `Collection ${props.collections.length + 1}`,
      visible: true,
    };
    props.onCollectionsChange([...props.collections, c]);
    setNewColName('');
    props.onStatus(`Created collection '${c.name}'.`);
  };

  return (
    <div className="panel phase12-panel">
      <div className="subhead">
        <span className="sub-icon">
          <Camera size={14} /> SCENE EDITOR
        </span>
        <span>PHASE 12 · VIEWS · GIZMOS · CAMERAS · LIGHTS · COLLECTIONS</span>
      </div>

      <div className="p7-tabs">
        <button className={tab === 'viewport' ? 'on' : ''} onClick={() => setTab('viewport')}><Move size={13} /> Views &amp; Transform</button>
        <button className={tab === 'cameras' ? 'on' : ''} onClick={() => setTab('cameras')}><Camera size={13} /> Cameras ({props.cameras.length})</button>
        <button className={tab === 'lighting' ? 'on' : ''} onClick={() => setTab('lighting')}><Sun size={13} /> Lighting ({props.lights.length})</button>
        <button className={tab === 'collections' ? 'on' : ''} onClick={() => setTab('collections')}><FolderTree size={13} /> Collections &amp; Parent</button>
      </div>

      {tab === 'viewport' && (
        <div className="p7-body">
          <div className="p7-row">
            <span className="sym-label">VIEW:</span>
            {VIEW_PRESETS.map((v) => (
              <button
                key={v.id}
                className={props.viewportPreset === v.id ? 'tool-active' : ''}
                onClick={() => props.onViewportPreset(v.id)}
              >
                {v.label}
              </button>
            ))}
          </div>
          <div className="p7-row">
            <span className="sym-label">TRANSFORM:</span>
            {(['translate', 'rotate', 'scale'] as TransformTool[]).map((t) => (
              <button
                key={t}
                className={props.transformTool === t ? 'tool-active' : ''}
                onClick={() => props.onTransformTool(t)}
              >
                {t === 'translate' ? 'Move' : t === 'rotate' ? 'Rotate' : 'Scale'}
              </button>
            ))}
            <i className="vdiv" />
            <span className="sym-label">SPACE:</span>
            <button
              className={props.transformSpace === 'world' ? 'sym-on' : ''}
              onClick={() => props.onTransformSpace('world')}
            >
              Global
            </button>
            <button
              className={props.transformSpace === 'local' ? 'sym-on' : ''}
              onClick={() => props.onTransformSpace('local')}
            >
              Local
            </button>
          </div>
        </div>
      )}

      {tab === 'cameras' && (
        <div className="p7-body">
          <div className="p7-row">
            <select className="sculpt-select" value={props.activeCameraId} onChange={(e) => props.onActiveCameraChange(e.target.value)}>
              {props.cameras.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <button className="btn-accent" onClick={addCamera}><Plus size={13} /> New Camera</button>
            <button onClick={() => props.onViewportPreset('camera')}>Preview Camera View</button>
            {props.cameras.length > 1 && activeCam && (
              <button onClick={() => {
                const rest = props.cameras.filter((c) => c.id !== activeCam.id);
                props.onCamerasChange(rest);
                props.onActiveCameraChange(rest[0].id);
              }}><Trash2 size={13} /></button>
            )}
          </div>
          {activeCam && (
            <div className="p7-sliders">
              <label>
                FOV <b>{activeCam.fov}°</b>
                <input type="range" min="15" max="100" step="1" value={activeCam.fov} onChange={(e) => {
                  const fov = Number(e.target.value);
                  updateCam(activeCam.id, { fov, focalLengthMm: focalLengthFromFov(fov) });
                }} />
              </label>
              <label>
                Focal Length <b>{activeCam.focalLengthMm}mm</b>
                <input type="range" min="14" max="135" step="1" value={activeCam.focalLengthMm} onChange={(e) => {
                  const fl = Number(e.target.value);
                  updateCam(activeCam.id, { focalLengthMm: fl, fov: fovFromFocalLength(fl) });
                }} />
              </label>
              <label>
                Cam Pos (X, Y, Z)
                <div className="uv-grid3">
                  {([0, 1, 2] as const).map((i) => (
                    <input key={i} type="number" step="0.5" value={activeCam.position[i]} onChange={(e) => {
                      const pos = [...activeCam.position] as [number, number, number];
                      pos[i] = Number(e.target.value) || 0;
                      updateCam(activeCam.id, { position: pos });
                    }} />
                  ))}
                </div>
              </label>
            </div>
          )}
        </div>
      )}

      {tab === 'lighting' && (
        <div className="p7-body">
          <div className="p7-row">
            <select className="sculpt-select" value={newLightType} onChange={(e) => setNewLightType(e.target.value as LightType)}>
              <option value="directional">Directional Light</option>
              <option value="point">Point Light</option>
              <option value="spot">Spot Light</option>
              <option value="ambient">Ambient Light</option>
              <option value="environment">Environment Light</option>
            </select>
            <button className="btn-accent" onClick={addLight}><Plus size={13} /> Add Light</button>
          </div>
          <div className="light-list">
            {props.lights.map((l) => (
              <div key={l.id} className="light-row">
                <button className="vis-btn" onClick={() => props.onLightsChange(props.lights.map((x) => (x.id === l.id ? { ...x, enabled: !x.enabled } : x)))}>
                  {l.enabled ? <Eye size={13} /> : <EyeOff size={13} />}
                </button>
                <span className="light-name">{l.name} <small>({l.type})</small></span>
                <input type="color" value={l.color} onChange={(e) => props.onLightsChange(props.lights.map((x) => (x.id === l.id ? { ...x, color: e.target.value } : x)))} style={{ width: 28, height: 22, padding: 1 }} />
                <input type="range" min="0" max="6" step="0.1" value={l.intensity} onChange={(e) => props.onLightsChange(props.lights.map((x) => (x.id === l.id ? { ...x, intensity: Number(e.target.value) } : x)))} style={{ width: 80 }} />
                <b style={{ fontSize: 10, color: '#ffdf55', width: 28 }}>{l.intensity.toFixed(1)}</b>
                <button className="vis-btn" onClick={() => props.onLightsChange(props.lights.filter((x) => x.id !== l.id))}><Trash2 size={12} /></button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'collections' && (
        <div className="p7-body">
          <div className="uv-row">
            <input className="name-input" placeholder="New collection name" value={newColName} onChange={(e) => setNewColName(e.target.value)} />
            <button className="btn-accent" onClick={addCollection}><Plus size={13} /> Add Collection</button>
          </div>
          <div className="p7-row">
            {props.collections.map((c) => (
              <button
                key={c.id}
                className={c.visible ? 'tool-active' : ''}
                onClick={() => props.onCollectionsChange(props.collections.map((x) => (x.id === c.id ? { ...x, visible: !x.visible } : x)))}
              >
                {c.visible ? <Eye size={12} /> : <EyeOff size={12} />} {c.name}
              </button>
            ))}
          </div>
          {props.selected && (
            <div className="p7-row">
              <span className="sym-label">SELECTED ({props.selected.name}):</span>
              <select
                className="sculpt-select"
                value={props.selected.collectionId ?? 'col-default'}
                onChange={(e) => props.onUpdatePart({ ...props.selected!, collectionId: e.target.value })}
              >
                {props.collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <select
                className="sculpt-select"
                value={props.selected.parentId ?? ''}
                onChange={(e) => props.onUpdatePart({ ...props.selected!, parentId: e.target.value || undefined })}
              >
                <option value="">No Parent (Root)</option>
                {props.parts.filter((p) => p.id !== props.selected!.id).map((p) => (
                  <option key={p.id} value={p.id}>Parent: {p.name}</option>
                ))}
              </select>
              <button
                className={props.selected.locked ? 'sym-on' : ''}
                onClick={() => props.onUpdatePart({ ...props.selected!, locked: !props.selected!.locked })}
              >
                {props.selected.locked ? <Lock size={12} /> : <Unlock size={12} />} {props.selected.locked ? 'Locked' : 'Unlocked'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
