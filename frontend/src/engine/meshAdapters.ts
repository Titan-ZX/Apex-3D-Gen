/**
 * APEX AI Generation — Phase 11 Extensible Mesh-Generation Adapter Interface
 *
 * Keeps APEX decoupled from any single external 3D generation provider.
 * Adapters translate prompts or images into structured scene plans or
 * raw custom mesh GeometryData for APEX Geometry Core to process.
 */

import type { MeshPart } from './geometry';

export interface AdapterGenerationInput {
  prompt?: string;
  imageBase64?: string;
  mimeType?: string;
  apiKey?: string;
  apiBase?: string;
}

export interface AdapterGenerationOutput {
  title: string;
  description: string;
  parts: MeshPart[];
  /** Explicit honesty flag: true only for genuine neural/photogrammetric mesh output */
  isDirectMeshReconstruction: boolean;
  providerNote: string;
}

export interface MeshGenerationAdapter {
  id: string;
  name: string;
  kind: 'scene-planner' | 'image-to-3d' | 'custom-mesh';
  supportsText: boolean;
  supportsImage: boolean;
  description: string;
  generate(input: AdapterGenerationInput): Promise<AdapterGenerationOutput>;
}

const registry = new Map<string, MeshGenerationAdapter>();

export function registerMeshAdapter(adapter: MeshGenerationAdapter): void {
  registry.set(adapter.id, adapter);
}

export function listMeshAdapters(): MeshGenerationAdapter[] {
  return Array.from(registry.values());
}

export function getMeshAdapter(id: string): MeshGenerationAdapter | undefined {
  return registry.get(id);
}

/**
 * Built-in default adapter note: Gemini only plans structured scenes;
 * APEX Geometry Core always constructs and processes the actual meshes.
 */
registerMeshAdapter({
  id: 'apex-gemini-planner',
  name: 'APEX + Gemini Scene Planner (BYOK)',
  kind: 'scene-planner',
  supportsText: true,
  supportsImage: true,
  description:
    'Uses Google Gemini for prompt/image understanding and structured scene planning. APEX Geometry Core constructs editable parametric meshes locally.',
  async generate() {
    throw new Error('Use the APEX Studio /api/generate or /api/image-to-3d workflow for BYOK requests.');
  },
});
