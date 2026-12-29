import { useRef, useState } from 'react';
import type { MeshPart } from '../engine/geometry';
import type { AnimationClip } from '../engine/animation';
import {
  exportScene,
  importModelFile,
  type ExportFormat,
} from '../engine/io';

interface ImportExportPanelProps {
  parts: MeshPart[];
  selected: MeshPart | null;
  sceneTitle: string;
  animClip: AnimationClip;
  onImportParts: (parts: MeshPart[], summary: string) => void;
  onStatus: (msg: string) => void;
}

export function ImportExportPanel({
  parts,
  selected,
  sceneTitle,
  animClip,
  onImportParts,
  onStatus,
}: ImportExportPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [format, setFormat] = useState<ExportFormat>('glb');
  const [filename, setFilename] = useState<string>(sceneTitle || 'apex-model');
  const [onlyVisible, setOnlyVisible] = useState(true);
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [includeAnimations, setIncludeAnimations] = useState(true);
  const [busy, setBusy] = useState(false);
  const [lastImport, setLastImport] = useState<string>('');

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const result = await importModelFile(file);
      if (result.parts.length === 0) {
        const msg = result.warnings.join(' ') || 'No importable meshes found.';
        setLastImport(msg);
        onStatus(msg);
      } else {
        const warnNote = result.warnings.length > 0 ? ` (${result.warnings.length} warning(s))` : '';
        const summary = `Imported ${result.parts.length} mesh(es) from ${result.format.toUpperCase()}${warnNote}.`;
        setLastImport(summary);
        onImportParts(result.parts, summary);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Import failed.';
      setLastImport(`Error: ${msg}`);
      onStatus(`Import failed: ${msg}`);
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleExport() {
    setBusy(true);
    try {
      const res = await exportScene(parts, animClip, {
        format,
        filename: filename.trim() || sceneTitle || 'apex-model',
        onlyVisible,
        selectedOnly,
        selectedId: selected?.id ?? null,
        includeAnimations,
      });
      const trackNote = res.trackCount > 0 ? `, ${res.trackCount} anim tracks` : '';
      onStatus(`Exported ${res.filename} (${res.meshCount} mesh(es)${trackNote}).`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export failed.';
      onStatus(`Export failed: ${msg}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel phase14-panel">
      <div className="panel-head">
        <span>IMPORT &amp; EXPORT</span>
        <span>PHASE 14 · ASSET I/O</span>
      </div>

      <div className="io-block">
        <div className="io-label">Import 3D Model</div>
        <div className="io-badges">
          <span>GLB</span>
          <span>glTF</span>
          <span>OBJ</span>
          <span>STL</span>
          <span>FBX*</span>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept=".glb,.gltf,.obj,.stl,.fbx"
          onChange={handleFileSelect}
          disabled={busy}
          className="io-file"
        />
        {lastImport && <div className="io-status">{lastImport}</div>}
      </div>

      <div className="io-block">
        <div className="io-label">Export Scene</div>
        <div className="io-row">
          <label className="io-field">
            <span>Format</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)}>
              <option value="glb">GLB (Binary glTF)</option>
              <option value="gltf">glTF (JSON)</option>
              <option value="obj">OBJ (Wavefront)</option>
              <option value="stl">STL (Binary Mesh)</option>
            </select>
          </label>
          <label className="io-field">
            <span>Filename</span>
            <input
              type="text"
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              placeholder="apex-model"
            />
          </label>
        </div>

        <div className="io-checks">
          <label>
            <input
              type="checkbox"
              checked={onlyVisible}
              onChange={(e) => setOnlyVisible(e.target.checked)}
            />
            Visible only
          </label>
          <label>
            <input
              type="checkbox"
              checked={selectedOnly}
              disabled={!selected}
              onChange={(e) => setSelectedOnly(e.target.checked)}
            />
            Selected only
          </label>
          {(format === 'glb' || format === 'gltf') && (
            <label>
              <input
                type="checkbox"
                checked={includeAnimations}
                onChange={(e) => setIncludeAnimations(e.target.checked)}
              />
              Include animation
            </label>
          )}
        </div>

        <button
          type="button"
          className="io-export-btn"
          onClick={handleExport}
          disabled={busy || parts.length === 0}
        >
          {busy ? 'Working…' : `Export ${format.toUpperCase()}`}
        </button>
      </div>

      <p className="io-note">
        *FBX import uses Three.js FBXLoader on a best-effort basis; proprietary rigs and
        materials may be omitted. Animation export applies to GLB/glTF only.
      </p>
    </section>
  );
}
