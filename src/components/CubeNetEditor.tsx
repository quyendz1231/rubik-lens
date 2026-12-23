import { useState } from 'react';
import { Lock } from 'lucide-react';
import { FACE_META, FACE_ORDER, SCAN_ORDER, type Face } from '../core/cubeTypes';

interface CubeNetEditorProps {
  state: Face[];
  selectedFace: Face;
  onSelectFace: (face: Face) => void;
  onChangeSticker: (globalIndex: number, color: Face) => void;
}

export function CubeNetEditor({
  state,
  selectedFace,
  onSelectFace,
  onChangeSticker,
}: CubeNetEditorProps) {
  const [brushColor, setBrushColor] = useState<Face>('F');

  // Count how many stickers of each color are currently on the cube
  const counts: Record<Face, number> = { U: 0, R: 0, F: 0, D: 0, L: 0, B: 0 };
  for (const c of state) counts[c]++;

  const faceOffset = FACE_ORDER.indexOf(selectedFace) * 9;
  const faceStickers = state.slice(faceOffset, faceOffset + 9);
  const meta = FACE_META[selectedFace];
  const topMeta = FACE_META[meta.topRefFace];
  const bottomMeta = FACE_META[meta.bottomRefFace];

  return (
    <div className="editor-wrap">
      {/* 6 face selector tabs with mini 3x3 thumbnails */}
      <div className="editor-face-tabs">
        {SCAN_ORDER.map((f) => {
          const offset = FACE_ORDER.indexOf(f) * 9;
          const active = f === selectedFace;
          return (
            <button
              key={f}
              type="button"
              className={`editor-face-tab ${active ? 'active' : ''}`}
              onClick={() => onSelectFace(f)}
            >
              <div className="thumb-3x3">
                {state.slice(offset, offset + 9).map((c, idx) => (
                  <span
                    key={idx}
                    className="thumb-cell"
                    style={{ backgroundColor: FACE_META[c].hex }}
                  />
                ))}
              </div>
              <span className="editor-tab-label">{FACE_META[f].colorNameVi}</span>
            </button>
          );
        })}
      </div>

      {/* Selected face large editable 3x3 grid */}
      <div className="editor-main-card">
        <div className="editor-face-header">
          <div className="editor-face-title">
            <span className="swatch-sm" style={{ backgroundColor: meta.hex }} />
            <strong>{meta.nameVi}</strong>
          </div>
          <div className="editor-dir-badges">
            <span className="top-ref-badge">
              ⬆ <span className="swatch-xs" style={{ backgroundColor: topMeta.hex }} />
              {topMeta.colorNameVi}
            </span>
            <span className="top-ref-badge">
              ⬇ <span className="swatch-xs" style={{ backgroundColor: bottomMeta.hex }} />
              {bottomMeta.colorNameVi}
            </span>
          </div>
        </div>

        <div className="big-3x3-grid">
          {faceStickers.map((col, idx) => {
            const isCenter = idx === 4;
            return (
              <button
                key={idx}
                type="button"
                disabled={isCenter}
                className={`big-sticker-btn ${isCenter ? 'center-locked' : ''}`}
                style={{
                  backgroundColor: FACE_META[col].hex,
                  color: FACE_META[col].textHex,
                }}
                onClick={() => onChangeSticker(faceOffset + idx, brushColor)}
                aria-label={`Ô ${idx + 1}: ${FACE_META[col].colorNameVi}`}
              >
                {isCenter && <Lock size={16} opacity={0.65} />}
              </button>
            );
          })}
        </div>

        {/* 6-color brush palette with live count badges (target: 9/9) */}
        <div className="palette-section">
          <div className="palette-label">Chọn màu bút rồi chạm vào ô cần tô:</div>
          <div className="brush-palette">
            {FACE_ORDER.map((f) => {
              const cnt = counts[f];
              const isOk = cnt === 9;
              const isSelected = brushColor === f;
              return (
                <button
                  key={f}
                  type="button"
                  className={`brush-btn ${isSelected ? 'selected' : ''}`}
                  onClick={() => setBrushColor(f)}
                >
                  <span
                    className="brush-circle"
                    style={{ backgroundColor: FACE_META[f].hex }}
                  />
                  <span className={`brush-count ${isOk ? 'ok' : 'warn'}`}>
                    {cnt}/9
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
