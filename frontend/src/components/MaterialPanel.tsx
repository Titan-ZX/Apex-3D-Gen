import React, { useState } from 'react';
import { Palette, Image, BookmarkPlus, Copy, Trash2, Brush, Plus } from 'lucide-react';
import {
  DEFAULT_PBR,
  TEXTURE_SLOTS,
  loadMaterialLibrary,
  saveMaterialLibrary,
  type MaterialPreset,
  type PBRMaterialConfig,
  type TextureConfig,
  type TextureSlot,
} from '../engine/materials';
import type { MeshPart } from '../engine/geometry';

type Tab = 'pbr' | 'textures' | 'library';

interface MaterialPanelProps {
  selected: MeshPart | null;
  onUpdatePart: (part: MeshPart) => void;
  onOpenPainter: () => void;
  onStatus: (msg: string) => void;
}

export function MaterialPanel({
  selected,
  onUpdatePart,
  onOpenPainter,
  onStatus,
}: MaterialPanelProps) {
  const [tab, setTab] = useState<Tab>('pbr');
  const [library, setLibrary] = useState<MaterialPreset[]>(() => loadMaterialLibrary());
  const [activeSlot, setActiveSlot] = useState<TextureSlot>('map');
  const [newMatName, setNewMatName] = useState('Custom Material');

  const pbr: PBRMaterialConfig = {
    ...DEFAULT_PBR,
    color: selected?.color ?? DEFAULT_PBR.color,
    roughness: selected?.roughness ?? DEFAULT_PBR.roughness,
    metalness: selected?.metalness ?? DEFAULT_PBR.metalness,
    opacity: selected?.opacity ?? DEFAULT_PBR.opacity,
    wireframe: selected?.wireframe ?? DEFAULT_PBR.wireframe,
    ...(selected?.pbr ?? {}),
  };

  const updatePBR = <K extends keyof PBRMaterialConfig>(key: K, value: PBRMaterialConfig[K]) => {
    if (!selected) return;
    const nextPbr = { ...pbr, [key]: value };
    onUpdatePart({
      ...selected,
      color: nextPbr.color,
      roughness: nextPbr.roughness,
      metalness: nextPbr.metalness,
      opacity: nextPbr.opacity,
      wireframe: nextPbr.wireframe,
      pbr: nextPbr,
    });
  };

  const textures = selected?.textures ?? {};
  const activeTex = textures[activeSlot];

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selected) return;
    const reader = new FileReader();
    reader.onload = () => {
      const cfg: TextureConfig = {
        dataUrl: String(reader.result),
        name: file.name,
        repeat: activeTex?.repeat ?? [1, 1],
        offset: activeTex?.offset ?? [0, 0],
        rotationDeg: activeTex?.rotationDeg ?? 0,
        filtering: activeTex?.filtering ?? 'linear',
      };
      onUpdatePart({ ...selected, textures: { ...textures, [activeSlot]: cfg } });
      onStatus(`Assigned texture '${file.name}' to ${activeSlot}.`);
    };
    reader.readAsDataURL(file);
  };

  const updateTexField = <K extends keyof TextureConfig>(key: K, value: TextureConfig[K]) => {
    if (!selected || !activeTex) return;
    onUpdatePart({
      ...selected,
      textures: { ...textures, [activeSlot]: { ...activeTex, [key]: value } },
    });
  };

  const removeTex = () => {
    if (!selected || !activeTex) return;
    const next = { ...textures };
    delete next[activeSlot];
    onUpdatePart({ ...selected, textures: next });
    onStatus(`Removed texture from ${activeSlot}.`);
  };

  const persistLib = (next: MaterialPreset[]) => {
    setLibrary(next);
    saveMaterialLibrary(next);
  };

  const saveCurrentToLib = () => {
    const preset: MaterialPreset = {
      id: crypto.randomUUID(),
      name: newMatName.trim() || 'Untitled Material',
      pbr: { ...pbr },
      textures: { ...textures },
    };
    persistLib([preset, ...library]);
    onStatus(`Saved '${preset.name}' to Material Library.`);
  };

  const applyPreset = (preset: MaterialPreset) => {
    if (!selected) { onStatus('Select an object first.'); return; }
    onUpdatePart({
      ...selected,
      color: preset.pbr.color,
      roughness: preset.pbr.roughness,
      metalness: preset.pbr.metalness,
      opacity: preset.pbr.opacity,
      wireframe: preset.pbr.wireframe,
      pbr: { ...preset.pbr },
      textures: { ...preset.textures },
    });
    onStatus(`Applied material '${preset.name}'.`);
  };

  const duplicatePreset = (preset: MaterialPreset) => {
    const copy: MaterialPreset = { ...preset, id: crypto.randomUUID(), name: `${preset.name} Copy` };
    persistLib([copy, ...library]);
  };

  const renamePreset = (id: string, name: string) => {
    persistLib(library.map((m) => (m.id === id ? { ...m, name } : m)));
  };

  const deletePreset = (id: string) => {
    persistLib(library.filter((m) => m.id !== id));
  };

  return (
    <div className="panel phase10-panel">
      <div className="subhead">
        <span className="sub-icon">
          <Palette size={14} /> MATERIAL &amp; TEXTURE STUDIO
        </span>
        <span>PHASE 10 · PBR · TEXTURES · PAINTING · LIBRARY</span>
      </div>

      <div className="p7-tabs">
        <button className={tab === 'pbr' ? 'on' : ''} onClick={() => setTab('pbr')}>
          <Palette size={13} /> PBR Properties
        </button>
        <button className={tab === 'textures' ? 'on' : ''} onClick={() => setTab('textures')}>
          <Image size={13} /> Textures &amp; Paint
        </button>
        <button className={tab === 'library' ? 'on' : ''} onClick={() => setTab('library')}>
          <BookmarkPlus size={13} /> Material Library ({library.length})
        </button>
      </div>

      {tab === 'pbr' && (
        <div className="p7-body">
          {!selected ? (
            <p className="empty">Select an object to edit its PBR material.</p>
          ) : (
            <>
              <div className="p7-row">
                <label className="color-row">
                  <span style={{ fontSize: 10, color: '#a39bad' }}>Base</span>
                  <input type="color" value={pbr.color} onChange={(e) => updatePBR('color', e.target.value)} />
                  <code>{pbr.color.toUpperCase()}</code>
                </label>
                <label className="color-row">
                  <span style={{ fontSize: 10, color: '#a39bad' }}>Emissive</span>
                  <input type="color" value={pbr.emissive} onChange={(e) => updatePBR('emissive', e.target.value)} />
                  <code>{pbr.emissive.toUpperCase()}</code>
                </label>
                <label className="wire-toggle">
                  <input type="checkbox" checked={pbr.wireframe} onChange={(e) => updatePBR('wireframe', e.target.checked)} />
                  Wireframe
                </label>
              </div>
              <div className="p7-sliders">
                <label>Metallic <b>{pbr.metalness.toFixed(2)}</b><input type="range" min="0" max="1" step="0.01" value={pbr.metalness} onChange={(e) => updatePBR('metalness', Number(e.target.value))} /></label>
                <label>Roughness <b>{pbr.roughness.toFixed(2)}</b><input type="range" min="0" max="1" step="0.01" value={pbr.roughness} onChange={(e) => updatePBR('roughness', Number(e.target.value))} /></label>
                <label>Opacity <b>{pbr.opacity.toFixed(2)}</b><input type="range" min="0.05" max="1" step="0.01" value={pbr.opacity} onChange={(e) => updatePBR('opacity', Number(e.target.value))} /></label>
                <label>Emissive Intensity <b>{pbr.emissiveIntensity.toFixed(2)}</b><input type="range" min="0" max="4" step="0.05" value={pbr.emissiveIntensity} onChange={(e) => updatePBR('emissiveIntensity', Number(e.target.value))} /></label>
                <label>Normal Scale <b>{pbr.normalScale.toFixed(2)}</b><input type="range" min="0" max="3" step="0.05" value={pbr.normalScale} onChange={(e) => updatePBR('normalScale', Number(e.target.value))} /></label>
                <label>AO Intensity <b>{pbr.aoMapIntensity.toFixed(2)}</b><input type="range" min="0" max="2" step="0.05" value={pbr.aoMapIntensity} onChange={(e) => updatePBR('aoMapIntensity', Number(e.target.value))} /></label>
                <label>Alpha Test <b>{pbr.alphaTest.toFixed(2)}</b><input type="range" min="0" max="0.95" step="0.05" value={pbr.alphaTest} onChange={(e) => updatePBR('alphaTest', Number(e.target.value))} /></label>
                <label>Transmission <b>{pbr.transmission.toFixed(2)}</b><input type="range" min="0" max="1" step="0.02" value={pbr.transmission} onChange={(e) => updatePBR('transmission', Number(e.target.value))} /></label>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'textures' && (
        <div className="p7-body">
          <div className="p7-row">
            <select className="sculpt-select" value={activeSlot} onChange={(e) => setActiveSlot(e.target.value as TextureSlot)}>
              {TEXTURE_SLOTS.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
            <label className="file-btn">
              <Image size={13} /> {activeTex ? 'Replace Texture' : 'Load Texture'}
              <input type="file" accept="image/*" hidden onChange={handleFileUpload} disabled={!selected} />
            </label>
            <button className="btn-accent" onClick={onOpenPainter} disabled={!selected}>
              <Brush size={13} /> Open Texture Painter
            </button>
            {activeTex && (
              <button onClick={removeTex}><Trash2 size={13} /> Remove</button>
            )}
          </div>
          {activeTex && (
            <div className="tex-preview-row">
              <img src={activeTex.dataUrl} alt={activeTex.name} className="tex-thumb" />
              <div className="p7-sliders" style={{ flex: 1 }}>
                <label>Scale X <b>{activeTex.repeat[0].toFixed(1)}</b><input type="range" min="0.2" max="8" step="0.1" value={activeTex.repeat[0]} onChange={(e) => updateTexField('repeat', [Number(e.target.value), activeTex.repeat[1]])} /></label>
                <label>Scale Y <b>{activeTex.repeat[1].toFixed(1)}</b><input type="range" min="0.2" max="8" step="0.1" value={activeTex.repeat[1]} onChange={(e) => updateTexField('repeat', [activeTex.repeat[0], Number(e.target.value)])} /></label>
                <label>Offset X <b>{activeTex.offset[0].toFixed(2)}</b><input type="range" min="-1" max="1" step="0.05" value={activeTex.offset[0]} onChange={(e) => updateTexField('offset', [Number(e.target.value), activeTex.offset[1]])} /></label>
                <label>Offset Y <b>{activeTex.offset[1].toFixed(2)}</b><input type="range" min="-1" max="1" step="0.05" value={activeTex.offset[1]} onChange={(e) => updateTexField('offset', [activeTex.offset[0], Number(e.target.value)])} /></label>
                <label>Rotation <b>{activeTex.rotationDeg}°</b><input type="range" min="0" max="360" step="5" value={activeTex.rotationDeg} onChange={(e) => updateTexField('rotationDeg', Number(e.target.value))} /></label>
                <label>
                  Filtering
                  <select className="sculpt-select" value={activeTex.filtering} onChange={(e) => updateTexField('filtering', e.target.value as 'linear' | 'nearest')}>
                    <option value="linear">Linear (Smooth)</option>
                    <option value="nearest">Nearest (Pixelated)</option>
                  </select>
                </label>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'library' && (
        <div className="p7-body">
          <div className="uv-row">
            <input className="name-input" value={newMatName} onChange={(e) => setNewMatName(e.target.value)} placeholder="New material name" />
            <button className="btn-accent" onClick={saveCurrentToLib}><Plus size={13} /> Save Current</button>
          </div>
          <div className="mat-lib-grid">
            {library.map((m) => (
              <div key={m.id} className="mat-card">
                <div className="mat-swatch" style={{ background: m.pbr.color, boxShadow: m.pbr.emissiveIntensity > 0 ? `0 0 12px ${m.pbr.emissive}` : undefined }} />
                <input className="mat-name-edit" value={m.name} onChange={(e) => renamePreset(m.id, e.target.value)} />
                <div className="mat-actions">
                  <button onClick={() => applyPreset(m)}>Apply</button>
                  <button className="vis-btn" title="Duplicate" onClick={() => duplicatePreset(m)}><Copy size={12} /></button>
                  <button className="vis-btn" title="Delete" onClick={() => deletePreset(m.id)}><Trash2 size={12} /></button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
