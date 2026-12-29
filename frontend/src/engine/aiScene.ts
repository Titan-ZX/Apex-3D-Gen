/**
 * APEX AI Scene & Refinement Interpreter — Phase 11
 *
 * Converts structured Gemini scene plans (supporting both `parts[]` and
 * `scene.objects[]`) into editable MeshPart instances, and validates/applies
 * structured AI refinement instructions locally in APEX.
 */

import type { MeshPart, Primitive } from './geometry';

const VALID_PRIMITIVES = new Set<Primitive>([
  'box',
  'sphere',
  'cylinder',
  'cone',
  'torus',
  'plane',
  'capsule',
  'icosphere',
  'rock',
  'pyramid',
]);

function clamp(v: number, lo: number, hi: number, fallback: number): number {
  return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback;
}

function normalizePrimitive(raw: unknown): Primitive {
  const s = String(raw ?? 'box').toLowerCase();
  if (VALID_PRIMITIVES.has(s as Primitive)) return s as Primitive;
  if (s === 'cube') return 'box';
  if (s === 'ball' || s === 'orb') return 'sphere';
  if (s === 'tube') return 'cylinder';
  return 'box';
}

export interface AIRefinementInstruction {
  action: 'scale' | 'move' | 'rotate' | 'material' | 'rename' | 'add_part' | 'remove_part';
  target?: string;
  values?: [number, number, number];
  material?: {
    color?: string;
    metalness?: number;
    roughness?: number;
    opacity?: number;
    emissive?: string;
    emissiveIntensity?: number;
  };
  newName?: string;
  part?: {
    name: string;
    primitive: string;
    position: [number, number, number];
    scale: [number, number, number];
    color: string;
  };
}

/** Parse either `{ parts: [...] }` or `{ scene: { name, objects: [...] } }` into MeshPart[]. */
export function buildPartsFromAIResponse(payload: Record<string, unknown>): {
  title: string;
  description: string;
  parts: MeshPart[];
} {
  const sceneObj = (payload.scene ?? payload) as Record<string, unknown>;
  const title = String(sceneObj.title ?? sceneObj.name ?? 'AI Generated Scene').slice(0, 64);
  const description = String(
    sceneObj.description ?? 'Structured scene plan built locally by APEX Geometry Core.',
  );

  const rawList = (sceneObj.parts ?? sceneObj.objects ?? []) as Record<string, unknown>[];
  const parts: MeshPart[] = rawList.slice(0, 24).map((item, idx) => {
    const mat = (item.material ?? {}) as Record<string, unknown>;
    const pos = Array.isArray(item.position) ? item.position : [0, 0.5, 0];
    const scl = Array.isArray(item.scale) ? item.scale : [1, 1, 1];
    const rot = Array.isArray(item.rotation) ? item.rotation : [0, 0, 0];
    const color = String(item.color ?? mat.color ?? '#9b72ff');
    const safeColor = /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#9b72ff';
    return {
      id: crypto.randomUUID(),
      primitive: normalizePrimitive(item.primitive ?? item.geometry ?? item.shape),
      name: String(item.name ?? `Part ${idx + 1}`).slice(0, 48),
      position: [
        clamp(Number(pos[0]), -8, 8, 0),
        clamp(Number(pos[1]), -8, 8, 0.5),
        clamp(Number(pos[2]), -8, 8, 0),
      ],
      rotation: [
        clamp(Number(rot[0]), -Math.PI * 2, Math.PI * 2, 0),
        clamp(Number(rot[1]), -Math.PI * 2, Math.PI * 2, 0),
        clamp(Number(rot[2]), -Math.PI * 2, Math.PI * 2, 0),
      ],
      scale: [
        clamp(Number(scl[0]), 0.05, 5, 1),
        clamp(Number(scl[1]), 0.05, 5, 1),
        clamp(Number(scl[2]), 0.05, 5, 1),
      ],
      color: safeColor,
      metalness: clamp(Number(mat.metalness ?? item.metalness), 0, 1, 0.15),
      roughness: clamp(Number(mat.roughness ?? item.roughness), 0, 1, 0.5),
      opacity: clamp(Number(mat.opacity ?? item.opacity), 0.1, 1, 1),
      visible: true,
    };
  });

  return { title, description, parts };
}

/** Validate and apply structured AI refinement instructions against current scene parts. */
export function applyAIRefinements(
  currentParts: MeshPart[],
  instructions: AIRefinementInstruction[],
): { parts: MeshPart[]; appliedCount: number; log: string[] } {
  let parts = currentParts.map((p) => ({ ...p }));
  let appliedCount = 0;
  const log: string[] = [];

  const matchesTarget = (part: MeshPart, target?: string): boolean => {
    if (!target || target.toLowerCase() === 'all' || target === '*') return true;
    const t = target.toLowerCase();
    return part.name.toLowerCase().includes(t) || part.id === target;
  };

  for (const inst of instructions) {
    if (inst.action === 'scale' && inst.values) {
      parts = parts.map((p) => {
        if (!matchesTarget(p, inst.target)) return p;
        appliedCount++;
        return {
          ...p,
          scale: [
            clamp(p.scale[0] * inst.values![0], 0.05, 8, p.scale[0]),
            clamp(p.scale[1] * inst.values![1], 0.05, 8, p.scale[1]),
            clamp(p.scale[2] * inst.values![2], 0.05, 8, p.scale[2]),
          ],
        };
      });
      log.push(`Scaled '${inst.target ?? 'all'}' by [${inst.values.join(', ')}].`);
    } else if (inst.action === 'move' && inst.values) {
      parts = parts.map((p) => {
        if (!matchesTarget(p, inst.target)) return p;
        appliedCount++;
        return {
          ...p,
          position: [
            clamp(p.position[0] + inst.values![0], -12, 12, p.position[0]),
            clamp(p.position[1] + inst.values![1], -12, 12, p.position[1]),
            clamp(p.position[2] + inst.values![2], -12, 12, p.position[2]),
          ],
        };
      });
      log.push(`Moved '${inst.target ?? 'all'}' by [${inst.values.join(', ')}].`);
    } else if (inst.action === 'rotate' && inst.values) {
      parts = parts.map((p) => {
        if (!matchesTarget(p, inst.target)) return p;
        appliedCount++;
        const r = p.rotation ?? [0, 0, 0];
        return {
          ...p,
          rotation: [r[0] + inst.values![0], r[1] + inst.values![1], r[2] + inst.values![2]],
        };
      });
      log.push(`Rotated '${inst.target ?? 'all'}'.`);
    } else if (inst.action === 'material' && inst.material) {
      parts = parts.map((p) => {
        if (!matchesTarget(p, inst.target)) return p;
        appliedCount++;
        const m = inst.material!;
        const safeColor = m.color && /^#[0-9a-fA-F]{6}$/.test(m.color) ? m.color : p.color;
        return {
          ...p,
          color: safeColor,
          metalness: m.metalness !== undefined ? clamp(m.metalness, 0, 1, p.metalness ?? 0.12) : p.metalness,
          roughness: m.roughness !== undefined ? clamp(m.roughness, 0, 1, p.roughness ?? 0.55) : p.roughness,
          opacity: m.opacity !== undefined ? clamp(m.opacity, 0.1, 1, p.opacity ?? 1) : p.opacity,
          pbr: {
            color: safeColor,
            metalness: m.metalness !== undefined ? clamp(m.metalness, 0, 1, p.metalness ?? 0.12) : (p.pbr?.metalness ?? p.metalness ?? 0.12),
            roughness: m.roughness !== undefined ? clamp(m.roughness, 0, 1, p.roughness ?? 0.55) : (p.pbr?.roughness ?? p.roughness ?? 0.55),
            opacity: m.opacity !== undefined ? clamp(m.opacity, 0.1, 1, p.opacity ?? 1) : (p.pbr?.opacity ?? p.opacity ?? 1),
            emissive: m.emissive && /^#[0-9a-fA-F]{6}$/.test(m.emissive) ? m.emissive : (p.pbr?.emissive ?? '#000000'),
            emissiveIntensity: m.emissiveIntensity !== undefined ? clamp(m.emissiveIntensity, 0, 4, 0) : (p.pbr?.emissiveIntensity ?? 0),
            normalScale: p.pbr?.normalScale ?? 1,
            aoMapIntensity: p.pbr?.aoMapIntensity ?? 1,
            alphaTest: p.pbr?.alphaTest ?? 0,
            transmission: p.pbr?.transmission ?? 0,
            wireframe: p.pbr?.wireframe ?? p.wireframe ?? false,
          },
        };
      });
      log.push(`Updated material on '${inst.target ?? 'all'}'.`);
    } else if (inst.action === 'rename' && inst.newName) {
      parts = parts.map((p) => {
        if (!matchesTarget(p, inst.target)) return p;
        appliedCount++;
        return { ...p, name: inst.newName!.slice(0, 48) };
      });
      log.push(`Renamed '${inst.target}' → '${inst.newName}'.`);
    } else if (inst.action === 'add_part' && inst.part) {
      const np = inst.part;
      const safeColor = /^#[0-9a-fA-F]{6}$/.test(np.color) ? np.color : '#ffdf55';
      parts.push({
        id: crypto.randomUUID(),
        primitive: normalizePrimitive(np.primitive),
        name: String(np.name).slice(0, 48),
        position: [clamp(np.position[0], -8, 8, 0), clamp(np.position[1], -8, 8, 0.5), clamp(np.position[2], -8, 8, 0)],
        rotation: [0, 0, 0],
        scale: [clamp(np.scale[0], 0.05, 5, 1), clamp(np.scale[1], 0.05, 5, 1), clamp(np.scale[2], 0.05, 5, 1)],
        color: safeColor,
        visible: true,
      });
      appliedCount++;
      log.push(`Added '${np.name}' (${np.primitive}).`);
    } else if (inst.action === 'remove_part' && inst.target) {
      const before = parts.length;
      parts = parts.filter((p) => !matchesTarget(p, inst.target));
      if (parts.length < before) {
        appliedCount++;
        log.push(`Removed '${inst.target}'.`);
      }
    }
  }

  return { parts, appliedCount, log };
}
