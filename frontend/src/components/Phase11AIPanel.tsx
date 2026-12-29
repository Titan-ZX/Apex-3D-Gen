import React, { useState } from 'react';
import { ImagePlus, Sparkles, WandSparkles, Cpu } from 'lucide-react';
import { listMeshAdapters } from '../engine/meshAdapters';
import {
  applyAIRefinements,
  buildPartsFromAIResponse,
  type AIRefinementInstruction,
} from '../engine/aiScene';
import type { MeshPart } from '../engine/geometry';

interface Phase11AIPanelProps {
  apiBase: string;
  apiKey: string;
  sceneParts: MeshPart[];
  onSceneBuilt: (title: string, description: string, parts: MeshPart[], note: string) => void;
  onPartsRefined: (parts: MeshPart[], note: string) => void;
  onNeedKey: () => void;
  onStatus: (msg: string) => void;
}

const REFINE_CHIPS = [
  'Make the main model taller',
  'Change material to electric metallic gold',
  'Add subtle glowing cyan accents',
  'Make the base wider and flatter',
];

export function Phase11AIPanel({
  apiBase,
  apiKey,
  sceneParts,
  onSceneBuilt,
  onPartsRefined,
  onNeedKey,
  onStatus,
}: Phase11AIPanelProps) {
  const [tab, setTab] = useState<'image' | 'refine' | 'adapters'>('image');
  const [imgDataUrl, setImgDataUrl] = useState<string | null>(null);
  const [imgMime, setImgMime] = useState('image/png');
  const [imgHint, setImgHint] = useState('');
  const [analysisNote, setAnalysisNote] = useState('');
  const [refinePrompt, setRefinePrompt] = useState('Make it taller and give it a dark metallic purple finish');
  const [busy, setBusy] = useState(false);

  const adapters = listMeshAdapters();

  const onFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImgMime(file.type || 'image/png');
    const reader = new FileReader();
    reader.onload = () => setImgDataUrl(String(reader.result));
    reader.readAsDataURL(file);
  };

  const runImageTo3D = async () => {
    if (!apiKey.trim()) { onNeedKey(); return; }
    if (!imgDataUrl) { onStatus('Upload a reference image first.'); return; }
    setBusy(true);
    setStatusLocal('Analyzing reference image with Gemini…');
    try {
      const b64 = imgDataUrl.split(',')[1] ?? '';
      const r = await fetch(`${apiBase}/api/image-to-3d`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image_base64: b64,
          mime_type: imgMime,
          hint: imgHint,
          api_key: apiKey,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || 'Image-to-3D analysis failed.');
      const built = buildPartsFromAIResponse(d);
      setAnalysisNote(d.note || 'Shape-estimated parametric blockout constructed by APEX.');
      onSceneBuilt(built.title, built.description, built.parts, d.note || 'Image analysis converted into editable blockout.');
    } catch (e) {
      onStatus(e instanceof Error ? e.message : 'Image-to-3D request failed.');
    } finally {
      setBusy(false);
    }
  };

  const setStatusLocal = (m: string) => onStatus(m);

  const runRefine = async () => {
    if (!apiKey.trim()) { onNeedKey(); return; }
    if (!refinePrompt.trim()) return;
    setBusy(true);
    onStatus('Planning structured model refinements…');
    try {
      const summary = sceneParts.map((p) => ({
        name: p.name,
        primitive: p.primitive,
        position: p.position,
        scale: p.scale,
        color: p.color,
      }));
      const r = await fetch(`${apiBase}/api/refine`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instruction: refinePrompt,
          parts: summary,
          api_key: apiKey,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || 'Refinement failed.');
      const res = applyAIRefinements(sceneParts, (d.instructions ?? []) as AIRefinementInstruction[]);
      if (res.appliedCount === 0) {
        onStatus('AI returned no applicable modifications.');
      } else {
        onPartsRefined(res.parts, `AI refinement applied (${res.appliedCount} change(s)): ${res.log.join(' ')}`);
      }
    } catch (e) {
      onStatus(e instanceof Error ? e.message : 'AI refinement request failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel phase11-panel">
      <div className="subhead">
        <span className="sub-icon">
          <WandSparkles size={14} /> AI 3D GENERATION &amp; REFINEMENT
        </span>
        <span>PHASE 11 · IMAGE-TO-3D · REFINE · ADAPTERS</span>
      </div>

      <div className="p7-tabs">
        <button className={tab === 'image' ? 'on' : ''} onClick={() => setTab('image')}>
          <ImagePlus size={13} /> Image-to-3D (Blockout)
        </button>
        <button className={tab === 'refine' ? 'on' : ''} onClick={() => setTab('refine')}>
          <Sparkles size={13} /> AI Model Refinement
        </button>
        <button className={tab === 'adapters' ? 'on' : ''} onClick={() => setTab('adapters')}>
          <Cpu size={13} /> Mesh Adapters ({adapters.length})
        </button>
      </div>

      {tab === 'image' && (
        <div className="p7-body">
          <div className="p7-row">
            <label className="file-btn">
              <ImagePlus size={13} /> {imgDataUrl ? 'Replace Image' : 'Upload Reference Image'}
              <input type="file" accept="image/*" hidden onChange={onFilePick} />
            </label>
            <input
              className="name-input"
              style={{ flex: 1, minWidth: 180 }}
              placeholder="Optional hint (e.g. 'low-poly sci-fi turret')"
              value={imgHint}
              onChange={(e) => setImgHint(e.target.value)}
            />
            <button className="btn-accent" disabled={busy || !imgDataUrl} onClick={runImageTo3D}>
              <Sparkles size={13} /> {busy ? 'Analyzing…' : 'Analyze & Build'}
            </button>
          </div>
          {imgDataUrl && (
            <div className="tex-preview-row">
              <img src={imgDataUrl} alt="Reference" className="tex-thumb" />
              <div style={{ flex: 1 }}>
                <small className="p7-hint">
                  <b>Transparency note:</b> Gemini identifies objects and estimates proportions. APEX Geometry Core constructs an approximate parametric blockout — this is not photogrammetric or neural 3D scan reconstruction.
                </small>
                {analysisNote && <p className="uv-status" style={{ marginTop: 8 }}>{analysisNote}</p>}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'refine' && (
        <div className="p7-body">
          <div className="p7-row">
            {REFINE_CHIPS.map((chip) => (
              <button key={chip} onClick={() => setRefinePrompt(chip)}>
                {chip}
              </button>
            ))}
          </div>
          <div className="p7-row">
            <input
              className="name-input"
              style={{ flex: 1 }}
              value={refinePrompt}
              onChange={(e) => setRefinePrompt(e.target.value)}
              placeholder="Describe modification (e.g. 'make it taller', 'add golden antenna')"
            />
            <button className="btn-accent" disabled={busy || sceneParts.length === 0} onClick={runRefine}>
              <WandSparkles size={13} /> {busy ? 'Refining…' : 'Apply AI Refinement'}
            </button>
          </div>
        </div>
      )}

      {tab === 'adapters' && (
        <div className="p7-body">
          {adapters.map((a) => (
            <div key={a.id} className="val-box">
              <div className="val-head">
                <b style={{ fontSize: 11, color: '#ffdf55' }}>{a.name}</b>
                <small style={{ color: '#9c92ad', fontSize: 10 }}>{a.kind.toUpperCase()}</small>
              </div>
              <small className="p7-hint">{a.description}</small>
            </div>
          ))}
          <small className="p7-hint">
            Plug additional providers in via <code>registerMeshAdapter()</code> in <code>frontend/src/engine/meshAdapters.ts</code> without modifying studio UI or Geometry Core.
          </small>
        </div>
      )}
    </div>
  );
}
