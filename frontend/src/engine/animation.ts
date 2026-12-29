import * as THREE from 'three';
import type { MeshPart } from './geometry';

export type InterpolationType = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut';
export type KeyframeProperty = 'position' | 'rotation' | 'scale' | 'visibility';

export interface Keyframe {
  id: string;
  partId: string;
  property: KeyframeProperty;
  frame: number;
  value: [number, number, number] | boolean;
  interpolation: InterpolationType;
}

export interface AnimationClip {
  id: string;
  name: string;
  fps: number;
  durationFrames: number;
  loop: boolean;
  keyframes: Keyframe[];
}

export function createDefaultClip(): AnimationClip {
  return {
    id: 'clip_main',
    name: 'Main Timeline',
    fps: 24,
    durationFrames: 120,
    loop: true,
    keyframes: [],
  };
}

export function applyEasing(t: number, mode: InterpolationType): number {
  const u = Math.max(0, Math.min(1, t));
  switch (mode) {
    case 'easeIn':
      return u * u * u;
    case 'easeOut': {
      const inv = 1 - u;
      return 1 - inv * inv * inv;
    }
    case 'easeInOut':
      return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    case 'linear':
    default:
      return u;
  }
}

function getFallbackValue(part: MeshPart, property: KeyframeProperty): [number, number, number] | boolean {
  if (property === 'visibility') return part.visible !== false;
  if (property === 'position') return [part.position[0], part.position[1], part.position[2]];
  if (property === 'rotation') return [part.rotation[0], part.rotation[1], part.rotation[2]];
  return [part.scale[0], part.scale[1], part.scale[2]];
}

export function sampleProperty(
  keyframes: Keyframe[],
  partId: string,
  property: KeyframeProperty,
  frame: number,
  fallback: [number, number, number] | boolean,
): [number, number, number] | boolean {
  const track = keyframes
    .filter((k) => k.partId === partId && k.property === property)
    .sort((a, b) => a.frame - b.frame);

  if (track.length === 0) return fallback;
  if (frame <= track[0].frame) return track[0].value;
  if (frame >= track[track.length - 1].frame) return track[track.length - 1].value;

  for (let i = 0; i < track.length - 1; i++) {
    const a = track[i];
    const b = track[i + 1];
    if (frame >= a.frame && frame <= b.frame) {
      if (property === 'visibility') {
        // Visibility is stepped (holds previous keyframe value until the next keyframe).
        return frame >= b.frame ? b.value : a.value;
      }
      const span = b.frame - a.frame;
      const rawT = span > 0 ? (frame - a.frame) / span : 0;
      const t = applyEasing(rawT, a.interpolation);
      const va = a.value as [number, number, number];
      const vb = b.value as [number, number, number];
      return [
        va[0] + (vb[0] - va[0]) * t,
        va[1] + (vb[1] - va[1]) * t,
        va[2] + (vb[2] - va[2]) * t,
      ];
    }
  }
  return fallback;
}

export function evaluateClipAtFrame(parts: MeshPart[], clip: AnimationClip, frame: number): MeshPart[] {
  if (clip.keyframes.length === 0) return parts;
  return parts.map((part) => {
    const hasAny = clip.keyframes.some((k) => k.partId === part.id);
    if (!hasAny) return part;

    const pos = sampleProperty(clip.keyframes, part.id, 'position', frame, getFallbackValue(part, 'position')) as [number, number, number];
    const rot = sampleProperty(clip.keyframes, part.id, 'rotation', frame, getFallbackValue(part, 'rotation')) as [number, number, number];
    const scl = sampleProperty(clip.keyframes, part.id, 'scale', frame, getFallbackValue(part, 'scale')) as [number, number, number];
    const vis = sampleProperty(clip.keyframes, part.id, 'visibility', frame, getFallbackValue(part, 'visibility')) as boolean;

    return {
      ...part,
      position: pos,
      rotation: rot,
      scale: scl,
      visible: vis,
    };
  });
}

export function upsertKeyframe(
  clip: AnimationClip,
  partId: string,
  property: KeyframeProperty,
  frame: number,
  value: [number, number, number] | boolean,
  interpolation: InterpolationType,
): AnimationClip {
  const clampedFrame = Math.max(0, Math.min(clip.durationFrames, Math.round(frame)));
  const existingIdx = clip.keyframes.findIndex(
    (k) => k.partId === partId && k.property === property && k.frame === clampedFrame,
  );
  const next = [...clip.keyframes];
  if (existingIdx >= 0) {
    next[existingIdx] = {
      ...next[existingIdx],
      value,
      interpolation,
    };
  } else {
    next.push({
      id: `kf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      partId,
      property,
      frame: clampedFrame,
      value,
      interpolation,
    });
  }
  next.sort((a, b) => a.frame - b.frame || a.property.localeCompare(b.property));
  return { ...clip, keyframes: next };
}

export function removeKeyframe(clip: AnimationClip, keyframeId: string): AnimationClip {
  return {
    ...clip,
    keyframes: clip.keyframes.filter((k) => k.id !== keyframeId),
  };
}

export function clearPartKeyframes(clip: AnimationClip, partId: string): AnimationClip {
  return {
    ...clip,
    keyframes: clip.keyframes.filter((k) => k.partId !== partId),
  };
}

/**
 * Converts an APEX AnimationClip into a real THREE.AnimationClip with
 * sampled VectorKeyframeTrack (position/scale), QuaternionKeyframeTrack (rotation),
 * and BooleanKeyframeTrack (visibility) for GLB/glTF export.
 * Note: glTF viewers vary in support for Boolean visibility tracks.
 */
export function buildThreeAnimationClip(parts: MeshPart[], clip: AnimationClip): THREE.AnimationClip | null {
  if (clip.keyframes.length === 0) return null;
  const fps = Math.max(1, clip.fps);
  const totalFrames = Math.max(1, clip.durationFrames);
  const tracks: THREE.KeyframeTrack[] = [];

  for (const part of parts) {
    const partKfs = clip.keyframes.filter((k) => k.partId === part.id);
    if (partKfs.length === 0) continue;

    // Gather sorted unique sample frames so easing curves bake cleanly into GLB.
    const frameSet = new Set<number>([0, totalFrames]);
    const hasPos = partKfs.some((k) => k.property === 'position');
    const hasRot = partKfs.some((k) => k.property === 'rotation');
    const hasScl = partKfs.some((k) => k.property === 'scale');
    const hasVis = partKfs.some((k) => k.property === 'visibility');

    const step = Math.max(1, Math.floor(totalFrames / 60));
    for (let f = 0; f <= totalFrames; f += step) frameSet.add(f);
    for (const k of partKfs) frameSet.add(k.frame);

    const sampleFrames = Array.from(frameSet).sort((a, b) => a - b);
    const times = sampleFrames.map((f) => f / fps);
    const nodeName = part.name || part.id;

    if (hasPos) {
      const vals: number[] = [];
      for (const f of sampleFrames) {
        const v = sampleProperty(partKfs, part.id, 'position', f, getFallbackValue(part, 'position')) as [number, number, number];
        vals.push(v[0], v[1], v[2]);
      }
      tracks.push(new THREE.VectorKeyframeTrack(`${nodeName}.position`, times, vals));
    }

    if (hasRot) {
      const vals: number[] = [];
      const euler = new THREE.Euler();
      const quat = new THREE.Quaternion();
      for (const f of sampleFrames) {
        const r = sampleProperty(partKfs, part.id, 'rotation', f, getFallbackValue(part, 'rotation')) as [number, number, number];
        euler.set(r[0], r[1], r[2], 'XYZ');
        quat.setFromEuler(euler);
        vals.push(quat.x, quat.y, quat.z, quat.w);
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${nodeName}.quaternion`, times, vals));
    }

    if (hasScl) {
      const vals: number[] = [];
      for (const f of sampleFrames) {
        const s = sampleProperty(partKfs, part.id, 'scale', f, getFallbackValue(part, 'scale')) as [number, number, number];
        vals.push(s[0], s[1], s[2]);
      }
      tracks.push(new THREE.VectorKeyframeTrack(`${nodeName}.scale`, times, vals));
    }

    if (hasVis) {
      const vals: boolean[] = [];
      for (const f of sampleFrames) {
        const vis = sampleProperty(partKfs, part.id, 'visibility', f, getFallbackValue(part, 'visibility')) as boolean;
        vals.push(vis);
      }
      tracks.push(new THREE.BooleanKeyframeTrack(`${nodeName}.visible`, times, vals));
    }
  }

  if (tracks.length === 0) return null;
  return new THREE.AnimationClip(clip.name || 'APEX_Animation', totalFrames / fps, tracks);
}

export function exportAnimationJSON(clip: AnimationClip): string {
  return JSON.stringify(
    {
      format: 'apex-animation-clip',
      version: '0.13.0',
      clip,
    },
    null,
    2,
  );
}
