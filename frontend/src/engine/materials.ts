/**
 * APEX Material & Texture System — Phase 10
 *
 * Defines PBR material settings (including emissive, alpha, AO, normal scale,
 * and transmission), texture slot metadata/transforms, and a reusable
 * localStorage-backed material library.
 */

export type TextureSlot =
  | 'map'
  | 'normalMap'
  | 'roughnessMap'
  | 'metalnessMap'
  | 'aoMap'
  | 'emissiveMap'
  | 'alphaMap';

export interface TextureConfig {
  dataUrl: string;
  name: string;
  repeat: [number, number];
  offset: [number, number];
  rotationDeg: number;
  filtering: 'linear' | 'nearest';
}

export interface PBRMaterialConfig {
  color: string;
  metalness: number;
  roughness: number;
  opacity: number;
  emissive: string;
  emissiveIntensity: number;
  normalScale: number;
  aoMapIntensity: number;
  alphaTest: number;
  transmission: number;
  wireframe: boolean;
}

export interface MaterialPreset {
  id: string;
  name: string;
  pbr: PBRMaterialConfig;
  textures: Partial<Record<TextureSlot, TextureConfig>>;
}

export const DEFAULT_PBR: PBRMaterialConfig = {
  color: '#9b72ff',
  metalness: 0.12,
  roughness: 0.55,
  opacity: 1,
  emissive: '#000000',
  emissiveIntensity: 0,
  normalScale: 1,
  aoMapIntensity: 1,
  alphaTest: 0,
  transmission: 0,
  wireframe: false,
};

export const TEXTURE_SLOTS: { id: TextureSlot; label: string }[] = [
  { id: 'map', label: 'Base Color (Albedo)' },
  { id: 'normalMap', label: 'Normal Map' },
  { id: 'roughnessMap', label: 'Roughness Map' },
  { id: 'metalnessMap', label: 'Metalness Map' },
  { id: 'aoMap', label: 'Ambient Occlusion' },
  { id: 'emissiveMap', label: 'Emissive Map' },
  { id: 'alphaMap', label: 'Alpha Map' },
];

export const BUILTIN_MATERIALS: MaterialPreset[] = [
  {
    id: 'apex-violet-metal',
    name: 'APEX Violet Metal',
    pbr: { ...DEFAULT_PBR, color: '#8b5cf6', metalness: 0.85, roughness: 0.28 },
    textures: {},
  },
  {
    id: 'apex-matte-ceramic',
    name: 'Matte Ceramic',
    pbr: { ...DEFAULT_PBR, color: '#e9e4f5', metalness: 0.0, roughness: 0.82 },
    textures: {},
  },
  {
    id: 'apex-electric-gold',
    name: 'Electric Gold',
    pbr: { ...DEFAULT_PBR, color: '#ffdf55', metalness: 0.92, roughness: 0.22 },
    textures: {},
  },
  {
    id: 'apex-frosted-glass',
    name: 'Frosted Glass',
    pbr: { ...DEFAULT_PBR, color: '#c4e8ff', metalness: 0.05, roughness: 0.18, opacity: 0.55, transmission: 0.85 },
    textures: {},
  },
  {
    id: 'apex-emissive-cyan',
    name: 'Emissive Cyan',
    pbr: { ...DEFAULT_PBR, color: '#38d9f5', metalness: 0.1, roughness: 0.35, emissive: '#38d9f5', emissiveIntensity: 1.4 },
    textures: {},
  },
  {
    id: 'apex-dark-carbon',
    name: 'Dark Carbon',
    pbr: { ...DEFAULT_PBR, color: '#1e1b29', metalness: 0.35, roughness: 0.42 },
    textures: {},
  },
];

const STORAGE_KEY = 'apex_3d_material_library_v1';

export function loadMaterialLibrary(): MaterialPreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [...BUILTIN_MATERIALS];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return [...BUILTIN_MATERIALS];
    return parsed as MaterialPreset[];
  } catch {
    return [...BUILTIN_MATERIALS];
  }
}

export function saveMaterialLibrary(items: MaterialPreset[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore quota errors cleanly
  }
}
