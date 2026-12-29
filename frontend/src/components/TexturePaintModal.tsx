import React, { useEffect, useRef, useState } from 'react';
import { Brush, Eraser, Eye, EyeOff, Layers, Plus, Redo2, Trash2, Undo2, X } from 'lucide-react';

interface PaintLayer {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
  canvas: HTMLCanvasElement;
}

interface TexturePaintModalProps {
  objectName: string;
  initialDataUrl?: string;
  onApply: (dataUrl: string) => void;
  onClose: () => void;
}

const SIZE = 512;

function createBlankLayer(name: string, fill?: string): PaintLayer {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  if (fill) {
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, SIZE, SIZE);
    }
  }
  return { id: crypto.randomUUID(), name, visible: true, opacity: 1, canvas };
}

export function TexturePaintModal({
  objectName,
  initialDataUrl,
  onApply,
  onClose,
}: TexturePaintModalProps) {
  const displayRef = useRef<HTMLCanvasElement>(null);
  const [layers, setLayers] = useState<PaintLayer[]>(() => [createBlankLayer('Base Layer', '#9b72ff')]);
  const [activeLayerId, setActiveLayerId] = useState<string>('');
  const [tool, setTool] = useState<'brush' | 'eraser'>('brush');
  const [color, setColor] = useState('#ffdf55');
  const [brushSize, setBrushSize] = useState(18);
  const [brushStrength, setBrushStrength] = useState(0.85);
  const [undoStack, setUndoStack] = useState<ImageData[][]>([]);
  const [redoStack, setRedoStack] = useState<ImageData[][]>([]);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<[number, number] | null>(null);

  useEffect(() => {
    if (!activeLayerId && layers[0]) setActiveLayerId(layers[0].id);
  }, [activeLayerId, layers]);

  // Load initial texture onto base layer if present
  useEffect(() => {
    if (!initialDataUrl || !layers[0]) return;
    const img = new Image();
    img.onload = () => {
      const ctx = layers[0].canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, SIZE, SIZE);
        ctx.drawImage(img, 0, 0, SIZE, SIZE);
        composite();
      }
    };
    img.src = initialDataUrl;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const composite = (currentLayers: PaintLayer[] = layers) => {
    const out = displayRef.current;
    if (!out) return;
    const ctx = out.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, SIZE, SIZE);
    // Subtle checkerboard for transparency
    ctx.fillStyle = '#181424';
    ctx.fillRect(0, 0, SIZE, SIZE);
    for (const l of currentLayers) {
      if (!l.visible) continue;
      ctx.globalAlpha = l.opacity;
      ctx.drawImage(l.canvas, 0, 0);
    }
    ctx.globalAlpha = 1;
  };

  useEffect(() => {
    composite();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layers]);

  const snapshot = (): ImageData[] =>
    layers.map((l) => l.canvas.getContext('2d')!.getImageData(0, 0, SIZE, SIZE));

  const restore = (snap: ImageData[]) => {
    layers.forEach((l, i) => {
      if (snap[i]) l.canvas.getContext('2d')!.putImageData(snap[i], 0, 0);
    });
    composite();
  };

  const paintAt = (x: number, y: number, prev: [number, number] | null) => {
    const layer = layers.find((l) => l.id === activeLayerId);
    if (!layer) return;
    const ctx = layer.canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = brushSize;
    ctx.globalAlpha = brushStrength;
    if (tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = color;
    }
    ctx.beginPath();
    if (prev) {
      ctx.moveTo(prev[0], prev[1]);
      ctx.lineTo(x, y);
    } else {
      ctx.moveTo(x, y);
      ctx.lineTo(x + 0.1, y + 0.1);
    }
    ctx.stroke();
    ctx.restore();
    composite();
  };

  const toCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = displayRef.current!.getBoundingClientRect();
    return [
      ((e.clientX - rect.left) / rect.width) * SIZE,
      ((e.clientY - rect.top) / rect.height) * SIZE,
    ];
  };

  const handleDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    setUndoStack((st) => [...st.slice(-19), snapshot()]);
    setRedoStack([]);
    drawingRef.current = true;
    const pt = toCanvasCoords(e);
    lastPtRef.current = pt;
    paintAt(pt[0], pt[1], null);
  };

  const handleMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const pt = toCanvasCoords(e);
    paintAt(pt[0], pt[1], lastPtRef.current);
    lastPtRef.current = pt;
  };

  const handleUp = () => {
    drawingRef.current = false;
    lastPtRef.current = null;
  };

  const undo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [snapshot(), ...r]);
    setUndoStack((u) => u.slice(0, -1));
    restore(prev);
  };

  const redo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[0];
    setUndoStack((u) => [...u, snapshot()]);
    setRedoStack((r) => r.slice(1));
    restore(next);
  };

  const addLayer = () => {
    const nl = createBlankLayer(`Layer ${layers.length + 1}`);
    setLayers((ls) => [...ls, nl]);
    setActiveLayerId(nl.id);
  };

  const deleteLayer = (id: string) => {
    if (layers.length <= 1) return;
    const next = layers.filter((l) => l.id !== id);
    setLayers(next);
    if (activeLayerId === id) setActiveLayerId(next[next.length - 1].id);
  };

  const applyTexture = () => {
    const off = document.createElement('canvas');
    off.width = SIZE;
    off.height = SIZE;
    const ctx = off.getContext('2d')!;
    for (const l of layers) {
      if (!l.visible) continue;
      ctx.globalAlpha = l.opacity;
      ctx.drawImage(l.canvas, 0, 0);
    }
    onApply(off.toDataURL('image/png'));
    onClose();
  };

  return (
    <div className="overlay" onClick={onClose}>
      <section className="modal uv-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <small>APEX TEXTURE PAINTER · PHASE 10</small>
            <h2>Paint Texture — {objectName}</h2>
          </div>
          <button className="icon" onClick={onClose}><X size={18} /></button>
        </div>

        <div className="uv-layout">
          <canvas
            ref={displayRef}
            width={SIZE}
            height={SIZE}
            className="uv-canvas"
            onPointerDown={handleDown}
            onPointerMove={handleMove}
            onPointerUp={handleUp}
            onPointerLeave={handleUp}
          />

          <div className="uv-controls">
            <label>TOOLS</label>
            <div className="uv-row">
              <button className={tool === 'brush' ? 'uv-accent' : ''} onClick={() => setTool('brush')}>
                <Brush size={13} /> Brush
              </button>
              <button className={tool === 'eraser' ? 'uv-accent' : ''} onClick={() => setTool('eraser')}>
                <Eraser size={13} /> Eraser
              </button>
              <input type="color" value={color} onChange={(e) => setColor(e.target.value)} style={{ width: 42, height: 34, padding: 2 }} />
            </div>

            <div className="p7-sliders" style={{ gridTemplateColumns: '1fr' }}>
              <label>
                Brush Size <b>{brushSize}px</b>
                <input type="range" min="2" max="96" value={brushSize} onChange={(e) => setBrushSize(Number(e.target.value))} />
              </label>
              <label>
                Strength <b>{Math.round(brushStrength * 100)}%</b>
                <input type="range" min="0.05" max="1" step="0.05" value={brushStrength} onChange={(e) => setBrushStrength(Number(e.target.value))} />
              </label>
            </div>

            <div className="uv-row">
              <button disabled={undoStack.length === 0} onClick={undo}><Undo2 size={13} /> Undo</button>
              <button disabled={redoStack.length === 0} onClick={redo}><Redo2 size={13} /> Redo</button>
            </div>

            <label><Layers size={12} /> LAYERS ({layers.length})</label>
            <button className="uv-btn-wide" onClick={addLayer}><Plus size={13} /> Add Layer</button>
            <div className="paint-layers">
              {[...layers].reverse().map((l) => (
                <div key={l.id} className={l.id === activeLayerId ? 'paint-layer active' : 'paint-layer'} onClick={() => setActiveLayerId(l.id)}>
                  <button className="vis-btn" onClick={(e) => {
                    e.stopPropagation();
                    setLayers((ls) => ls.map((x) => (x.id === l.id ? { ...x, visible: !x.visible } : x)));
                  }}>
                    {l.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                  </button>
                  <span>{l.name}</span>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={l.opacity}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setLayers((ls) => ls.map((x) => (x.id === l.id ? { ...x, opacity: Number(e.target.value) } : x)))}
                    style={{ width: 64 }}
                  />
                  <button className="vis-btn" disabled={layers.length <= 1} onClick={(e) => { e.stopPropagation(); deleteLayer(l.id); }}>
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>

            <button className="generate" onClick={applyTexture}>Apply Texture to Object</button>
          </div>
        </div>
      </section>
    </div>
  );
}
