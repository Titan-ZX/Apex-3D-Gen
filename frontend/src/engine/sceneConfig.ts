/**
 * APEX Scene Editor — Phase 12 Configuration & Helpers
 *
 * Defines camera systems (with 35mm focal-length ↔ FOV conversion),
 * viewport presets, transform modes, lighting rigs, and collections.
 */

export type ViewportPreset =
  | 'perspective'
  | 'ortho'
  | 'front'
  | 'back'
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'camera';

export type TransformTool = 'translate' | 'rotate' | 'scale';
export type TransformSpace = 'world' | 'local';

export interface SceneCamera {
  id: string;
  name: string;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
  focalLengthMm: number;
}

export type LightType = 'directional' | 'point' | 'spot' | 'ambient' | 'environment';

export interface SceneLight {
  id: string;
  name: string;
  type: LightType;
  color: string;
  intensity: number;
  position: [number, number, number];
  enabled: boolean;
}

export interface SceneCollection {
  id: string;
  name: string;
  visible: boolean;
}

const SENSOR_HEIGHT_MM = 24;

export function fovFromFocalLength(focalMm: number): number {
  const f = Math.max(10, Math.min(250, focalMm));
  return Math.round(((2 * Math.atan(SENSOR_HEIGHT_MM / (2 * f)) * 180) / Math.PI) * 10) / 10;
}

export function focalLengthFromFov(fovDeg: number): number {
  const f = Math.max(10, Math.min(120, fovDeg));
  const rad = (f * Math.PI) / 180;
  return Math.round((SENSOR_HEIGHT_MM / (2 * Math.tan(rad / 2))) * 10) / 10;
}

export function createDefaultCameras(): SceneCamera[] {
  return [
    {
      id: 'cam-main',
      name: 'Main Camera',
      position: [7, 5.5, 9],
      target: [0, 0.7, 0],
      fov: 42,
      focalLengthMm: focalLengthFromFov(42),
    },
  ];
}

export function createDefaultLights(): SceneLight[] {
  return [
    { id: 'light-env', name: 'Environment Fill', type: 'environment', color: '#c6caff', intensity: 1.8, position: [0, 8, 0], enabled: true },
    { id: 'light-key', name: 'Key Directional', type: 'directional', color: '#ffffff', intensity: 2.8, position: [5, 9, 6], enabled: true },
    { id: 'light-rim', name: 'Rim Point Light', type: 'point', color: '#9b72ff', intensity: 1.4, position: [-5, 4, -4], enabled: true },
    { id: 'light-amb', name: 'Ambient Base', type: 'ambient', color: '#2b2042', intensity: 0.6, position: [0, 0, 0], enabled: true },
  ];
}

export function createDefaultCollections(): SceneCollection[] {
  return [{ id: 'col-default', name: 'Scene Collection', visible: true }];
}
