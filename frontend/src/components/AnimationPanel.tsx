import { useState } from 'react';
import type { MeshPart } from '../engine/geometry';
import {
  clearPartKeyframes,
  exportAnimationJSON,
  removeKeyframe,
  upsertKeyframe,
  type AnimationClip,
  type InterpolationType,
  type KeyframeProperty,
} from '../engine/animation';

interface AnimationPanelProps {
  clip: AnimationClip;
  currentFrame: number;
  isPlaying: boolean;
  selected: MeshPart | null;
  parts: MeshPart[];
  onClipChange: (clip: AnimationClip) => void;
  onFrameChange: (frame: number) => void;
  onTogglePlay: () => void;
  onStop: () => void;
  onExportAnimatedGLB: () => void;
  onStatus: (msg: string) => void;
}

const INTERPOLATIONS: { id: InterpolationType; label: string }[] = [
  { id: 'linear', label: 'Linear' },
  { id: 'easeIn', label: 'Ease In' },
  { id: 'easeOut', label: 'Ease Out' },
  { id: 'easeInOut', label: 'Ease In Out' },
];

const PROPERTIES: { id: KeyframeProperty; label: string }[] = [
  { id: 'position', label: 'Position' },
  { id: 'rotation', label: 'Rotation' },
  { id: 'scale', label: 'Scale' },
  { id: 'visibility', label: 'Visibility' },
];

function formatValue(val: [number, number, number] | boolean): string {
  if (typeof val === 'boolean') return val ? 'Visible' : 'Hidden';
  return `${val[0].toFixed(2)}, ${val[1].toFixed(2)}, ${val[2].toFixed(2)}`;
}

export function AnimationPanel({
  clip,
  currentFrame,
  isPlaying,
  selected,
  parts,
  onClipChange,
  onFrameChange,
  onTogglePlay,
  onStop,
  onExportAnimatedGLB,
  onStatus,
}: AnimationPanelProps) {
  const [property, setProperty] = useState<KeyframeProperty>('position');
  const [interpolation, setInterpolation] = useState<InterpolationType>('easeInOut');
  const [showAllParts, setShowAllParts] = useState(false);

  const selectedKeyframes = clip.keyframes.filter((k) =>
    showAllParts ? true : selected ? k.partId === selected.id : false,
  );
  const markerFrames = Array.from(
    new Set(
      clip.keyframes
        .filter((k) => (selected ? k.partId === selected.id : true))
        .map((k) => k.frame),
    ),
  ).sort((a, b) => a - b);

  function getPartValue(part: MeshPart, prop: KeyframeProperty): [number, number, number] | boolean {
    if (prop === 'visibility') return part.visible !== false;
    if (prop === 'position') return [part.position[0], part.position[1], part.position[2]];
    if (prop === 'rotation') return [part.rotation[0], part.rotation[1], part.rotation[2]];
    return [part.scale[0], part.scale[1], part.scale[2]];
  }

  function addKeyframe(prop: KeyframeProperty) {
    if (!selected) {
      onStatus('Select an object before setting a keyframe.');
      return;
    }
    const next = upsertKeyframe(
      clip,
      selected.id,
      prop,
      currentFrame,
      getPartValue(selected, prop),
      interpolation,
    );
    onClipChange(next);
    onStatus(`Keyframe set: ${selected.name} · ${prop} @ f${currentFrame} (${interpolation}).`);
  }

  function addAllKeyframes() {
    if (!selected) {
      onStatus('Select an object before setting keyframes.');
      return;
    }
    let next = clip;
    for (const p of PROPERTIES) {
      next = upsertKeyframe(next, selected.id, p.id, currentFrame, getPartValue(selected, p.id), interpolation);
    }
    onClipChange(next);
    onStatus(`Keyed position, rotation, scale, and visibility for ${selected.name} @ f${currentFrame}.`);
  }

  function downloadJSON() {
    const json = exportAnimationJSON(clip);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(clip.name || 'apex-animation').replace(/[^a-z0-9-_]/gi, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onStatus('Animation clip JSON exported.');
  }

  const timeSec = clip.fps > 0 ? currentFrame / clip.fps : 0;

  return (
    <section className="panel phase13-panel">
      <div className="panel-head">
        <span>ANIMATION WORKSPACE</span>
        <span>PHASE 13 · KEYFRAMES</span>
      </div>

      <div className="anim-row">
        <label className="anim-field">
          <span>Clip Name</span>
          <input
            type="text"
            value={clip.name}
            onChange={(e) => onClipChange({ ...clip, name: e.target.value })}
          />
        </label>
        <label className="anim-field small">
          <span>FPS</span>
          <select
            value={clip.fps}
            onChange={(e) => onClipChange({ ...clip, fps: Number(e.target.value) })}
          >
            {[12, 24, 30, 60].map((fps) => (
              <option key={fps} value={fps}>{fps}</option>
            ))}
          </select>
        </label>
        <label className="anim-field small">
          <span>Frames</span>
          <input
            type="number"
            min={10}
            max={600}
            value={clip.durationFrames}
            onChange={(e) => {
              const dur = Math.max(10, Math.min(600, Number(e.target.value) || 120));
              onClipChange({ ...clip, durationFrames: dur });
              if (currentFrame > dur) onFrameChange(dur);
            }}
          />
        </label>
      </div>

      <div className="anim-playback">
        <button className="anim-btn" onClick={onStop} title="Stop & Rewind">⏮</button>
        <button
          className="anim-btn"
          onClick={() => onFrameChange(Math.max(0, currentFrame - 1))}
          title="Previous Frame"
        >
          ◀
        </button>
        <button className="anim-btn primary" onClick={onTogglePlay} title={isPlaying ? 'Pause' : 'Play'}>
          {isPlaying ? '⏸ Pause' : '▶ Play'}
        </button>
        <button
          className="anim-btn"
          onClick={() => onFrameChange(Math.min(clip.durationFrames, currentFrame + 1))}
          title="Next Frame"
        >
          ▶
        </button>
        <button
          className={`anim-btn ${clip.loop ? 'active' : ''}`}
          onClick={() => onClipChange({ ...clip, loop: !clip.loop })}
          title="Toggle Loop"
        >
          Loop
        </button>
        <span className="anim-time">
          f{currentFrame}/{clip.durationFrames} · {timeSec.toFixed(2)}s
        </span>
      </div>

      <div className="anim-timeline">
        <input
          type="range"
          min={0}
          max={clip.durationFrames}
          step={1}
          value={currentFrame}
          onChange={(e) => onFrameChange(Number(e.target.value))}
          aria-label="Timeline scrubber"
        />
        <div className="anim-markers">
          {markerFrames.map((f) => {
            const pct = clip.durationFrames > 0 ? (f / clip.durationFrames) * 100 : 0;
            return (
              <button
                key={f}
                type="button"
                className={`anim-kf-marker ${f === currentFrame ? 'current' : ''}`}
                style={{ left: `${pct}%` }}
                onClick={() => onFrameChange(f)}
                title={`Jump to keyframe f${f}`}
              />
            );
          })}
        </div>
      </div>

      <div className="anim-row">
        <label className="anim-field">
          <span>Property</span>
          <select value={property} onChange={(e) => setProperty(e.target.value as KeyframeProperty)}>
            {PROPERTIES.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </label>
        <label className="anim-field">
          <span>Interpolation</span>
          <select
            value={interpolation}
            onChange={(e) => setInterpolation(e.target.value as InterpolationType)}
          >
            {INTERPOLATIONS.map((m) => (
              <option key={m.id} value={m.id}>{m.label}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="anim-actions">
        <button className="anim-btn accent" onClick={() => addKeyframe(property)} disabled={!selected}>
          ◆ Set {PROPERTIES.find((p) => p.id === property)?.label} Key
        </button>
        <button className="anim-btn" onClick={addAllKeyframes} disabled={!selected}>
          ◆ Key All
        </button>
        <button
          className="anim-btn danger"
          disabled={!selected || selectedKeyframes.length === 0}
          onClick={() => {
            if (!selected) return;
            onClipChange(clearPartKeyframes(clip, selected.id));
            onStatus(`Cleared keyframes for ${selected.name}.`);
          }}
        >
          Clear Object
        </button>
      </div>

      <div className="anim-kf-header">
        <span>Keyframes ({selectedKeyframes.length})</span>
        <label className="anim-check">
          <input
            type="checkbox"
            checked={showAllParts}
            onChange={(e) => setShowAllParts(e.target.checked)}
          />
          All objects
        </label>
      </div>

      <div className="anim-kf-list">
        {selectedKeyframes.length === 0 ? (
          <div className="anim-empty">
            {selected ? 'No keyframes on this object yet.' : 'Select an object to add or view keyframes.'}
          </div>
        ) : (
          selectedKeyframes.map((kf) => {
            const owner = parts.find((p) => p.id === kf.partId);
            return (
              <div key={kf.id} className="anim-kf-row">
                <button
                  type="button"
                  className="anim-kf-jump"
                  onClick={() => onFrameChange(kf.frame)}
                  title="Jump to frame"
                >
                  f{kf.frame}
                </button>
                <span className="anim-kf-meta">
                  <b>{owner?.name ?? kf.partId}</b> · {kf.property} · {formatValue(kf.value)} · <i>{kf.interpolation}</i>
                </span>
                <button
                  type="button"
                  className="anim-kf-del"
                  onClick={() => onClipChange(removeKeyframe(clip, kf.id))}
                  title="Delete keyframe"
                >
                  ✕
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="anim-actions">
        <button className="anim-btn" onClick={downloadJSON} disabled={clip.keyframes.length === 0}>
          Export Anim JSON
        </button>
        <button className="anim-btn primary" onClick={onExportAnimatedGLB} disabled={clip.keyframes.length === 0}>
          Export Animated GLB
        </button>
      </div>

      <p className="anim-note">
        GLB export embeds sampled Three.js Position, Quaternion, Scale, and Visibility tracks.
        Visibility track playback depends on the target glTF viewer.
      </p>
    </section>
  );
}
