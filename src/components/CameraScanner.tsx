import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronRight,
  FlipHorizontal2,
  RefreshCw,
  Sparkles,
  AlertCircle,
} from 'lucide-react';
import {
  classifyAllWithCenterCalibration,
  classifyColorLive,
} from '../core/colorClassifier';
import { FACE_META, FACE_ORDER, SCAN_ORDER, type Face, type RGB } from '../core/cubeTypes';

interface CameraScannerProps {
  onComplete: (cubeState: Face[]) => void;
  onSwitchToManual: () => void;
}

/** Compute glare-trimmed mean RGB inside a sampling rectangle */
function sampleCellRgb(
  data: Uint8ClampedArray,
  imgWidth: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
): RGB {
  const pixels: { r: number; g: number; b: number; lum: number }[] = [];
  const step = Math.max(1, Math.floor(Math.min(w, h) / 10));

  for (let y = y0; y < y0 + h; y += step) {
    for (let x = x0; x < x0 + w; x += step) {
      const idx = (y * imgWidth + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      pixels.push({ r, g, b, lum });
    }
  }

  if (pixels.length === 0) return { r: 128, g: 128, b: 128 };

  // Sort by luminance and trim darkest 20% (bezel shadows) and brightest 20% (specular glare)
  pixels.sort((a, b) => a.lum - b.lum);
  const start = Math.floor(pixels.length * 0.2);
  const end = Math.max(start + 1, Math.ceil(pixels.length * 0.8));

  let sr = 0;
  let sg = 0;
  let sb = 0;
  const count = end - start;
  for (let i = start; i < end; i++) {
    sr += pixels[i].r;
    sg += pixels[i].g;
    sb += pixels[i].b;
  }

  return {
    r: Math.round(sr / count),
    g: Math.round(sg / count),
    b: Math.round(sb / count),
  };
}

export function CameraScanner({ onComplete, onSwitchToManual }: CameraScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [stepIdx, setStepIdx] = useState(0);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);

  // Live 9 detected colors & raw RGB from camera feed
  const [liveColors, setLiveColors] = useState<Face[]>(() => Array(9).fill('F'));
  const liveRgbRef = useRef<RGB[]>(Array.from({ length: 9 }, () => ({ r: 128, g: 128, b: 128 })));

  // Captured raw RGB samples per face + classified preview per face
  const [capturedRaw, setCapturedRaw] = useState<Partial<Record<Face, RGB[]>>>({});
  const [capturedFaces, setCapturedFaces] = useState<Partial<Record<Face, Face[]>>>({});
  const [manualOverrides, setManualOverrides] = useState<Partial<Record<number, Face>>>({});
  const [editingCell, setEditingCell] = useState<number | null>(null);
  const [flashActive, setFlashActive] = useState(false);

  const currentFace = SCAN_ORDER[stepIdx];
  const meta = FACE_META[currentFace];
  const topMeta = FACE_META[meta.topRefFace];
  const bottomMeta = FACE_META[meta.bottomRefFace];
  const capturedCount = Object.keys(capturedFaces).length;
  const isCurrentCaptured = Boolean(capturedFaces[currentFace]);

  // Build calibrated centers from already-captured faces
  const calibratedCentersRef = useRef<Partial<Record<Face, RGB>>>({});
  useEffect(() => {
    const centers: Partial<Record<Face, RGB>> = {};
    for (const f of FACE_ORDER) {
      if (capturedRaw[f]) {
        centers[f] = capturedRaw[f]![4];
      }
    }
    calibratedCentersRef.current = centers;
  }, [capturedRaw]);

  // Start / restart camera
  useEffect(() => {
    let cancelled = false;
    setCameraReady(false);
    setCameraError(null);

    async function startCamera() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Trình duyệt không hỗ trợ mở camera (trên iPhone cần truy cập qua HTTPS). Bạn vẫn có thể dùng chế độ Tô màu thủ công ngay bên dưới.',
        );
        return;
      }
      try {
        // Stop any existing stream first
        streamRef.current?.getTracks().forEach((t) => t.stop());

        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1080 },
            height: { ideal: 1080 },
          },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play();
          setCameraReady(true);
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('NotAllowedError') || msg.includes('Permission')) {
          setCameraError(
            'Bạn chưa cấp quyền Camera. Hãy vào Cài đặt Safari → Camera → Cho phép, rồi tải lại trang.',
          );
        } else {
          setCameraError(
            'Không mở được camera trên thiết bị này. Hãy thử đổi camera hoặc dùng chế độ Tô màu thủ công.',
          );
        }
      }
    }

    startCamera();

    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [facingMode]);

  // Periodic color sampling from video frames
  useEffect(() => {
    if (!cameraReady) return;

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.videoWidth === 0 || video.videoHeight === 0) return;

      const size = 240;
      if (canvas.width !== size || canvas.height !== size) {
        canvas.width = size;
        canvas.height = size;
      }

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      // Center-crop square matching CSS object-fit: cover
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const minDim = Math.min(vw, vh);
      const sx = Math.floor((vw - minDim) / 2);
      const sy = Math.floor((vh - minDim) / 2);

      ctx.save();
      if (facingMode === 'user') {
        ctx.translate(size, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, sx, sy, minDim, minDim, 0, 0, size, size);
      ctx.restore();

      const img = ctx.getImageData(0, 0, size, size);

      // The 3x3 viewfinder sits in the central 68% of the square preview
      const gridMargin = Math.floor(size * 0.16);
      const gridSize = size - gridMargin * 2;
      const cellSize = gridSize / 3;
      const innerPad = cellSize * 0.3;
      const sampleW = Math.max(4, Math.floor(cellSize - innerPad * 2));

      const rgbs: RGB[] = [];
      const detected: Face[] = [];

      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          const cx = Math.floor(gridMargin + c * cellSize + innerPad);
          const cy = Math.floor(gridMargin + r * cellSize + innerPad);
          const rgb = sampleCellRgb(img.data, size, cx, cy, sampleW, sampleW);
          rgbs.push(rgb);
          if (r === 1 && c === 1) {
            detected.push(currentFace); // Center sticker is fixed
          } else {
            detected.push(classifyColorLive(rgb, calibratedCentersRef.current));
          }
        }
      }

      liveRgbRef.current = rgbs;
      setLiveColors(detected);
    }, 140);

    return () => window.clearInterval(timer);
  }, [cameraReady, currentFace, facingMode]);

  const handleCapture = useCallback(() => {
    const raw = liveRgbRef.current.map((p) => ({ ...p }));
    const nextRaw: Partial<Record<Face, RGB[]>> = { ...capturedRaw, [currentFace]: raw };
    const nextFaces: Partial<Record<Face, Face[]>> = {
      ...capturedFaces,
      [currentFace]: liveColors.map((c, idx) => (idx === 4 ? currentFace : c)),
    };

    // Subtle capture flash feedback
    setFlashActive(true);
    window.setTimeout(() => setFlashActive(false), 180);

    // Clear manual overrides for this re-captured face
    const faceOffset = FACE_ORDER.indexOf(currentFace) * 9;
    const cleanedOverrides = { ...manualOverrides };
    for (let i = 0; i < 9; i++) {
      delete cleanedOverrides[faceOffset + i];
    }

    setCapturedRaw(nextRaw);
    setCapturedFaces(nextFaces);
    setManualOverrides(cleanedOverrides);
    setEditingCell(null);

    // If all 6 faces are now captured, run adaptive 6-center LAB calibration automatically!
    const allDone = FACE_ORDER.every((f) => Boolean(nextRaw[f]));
    if (allDone) {
      const calibrated = classifyAllWithCenterCalibration(
        nextRaw as Record<Face, RGB[]>,
        cleanedOverrides,
      );
      const updatedMap: Partial<Record<Face, Face[]>> = {};
      FACE_ORDER.forEach((f, fi) => {
        updatedMap[f] = calibrated.slice(fi * 9, fi * 9 + 9);
      });
      setCapturedFaces(updatedMap);
    } else if (stepIdx < SCAN_ORDER.length - 1) {
      // Automatically advance to the next unscanned face
      const nextUnscanned = SCAN_ORDER.findIndex((f, i) => i > stepIdx && !nextFaces[f]);
      if (nextUnscanned !== -1) {
        setStepIdx(nextUnscanned);
      } else {
        const anyUnscanned = SCAN_ORDER.findIndex((f) => !nextFaces[f]);
        if (anyUnscanned !== -1) setStepIdx(anyUnscanned);
      }
    }
  }, [capturedFaces, capturedRaw, currentFace, liveColors, manualOverrides, stepIdx]);

  const handleCorrectCell = (cellIndex: number, newColor: Face) => {
    if (cellIndex === 4) return;
    const faceArr = capturedFaces[currentFace];
    if (!faceArr) return;
    const updated = [...faceArr];
    updated[cellIndex] = newColor;
    setCapturedFaces({ ...capturedFaces, [currentFace]: updated });
    const globalIdx = FACE_ORDER.indexOf(currentFace) * 9 + cellIndex;
    setManualOverrides({ ...manualOverrides, [globalIdx]: newColor });
    setEditingCell(null);
  };

  const handleFinishAll = () => {
    if (capturedCount < 6) return;
    // Build final 54-sticker array in URFDLB order
    const finalState: Face[] = [];
    for (const f of FACE_ORDER) {
      const arr = capturedFaces[f]!;
      finalState.push(...arr);
    }
    onComplete(finalState);
  };

  const activePreview = capturedFaces[currentFace];

  return (
    <div className="scanner-wrap">
      {/* 6-face progress tabs */}
      <div className="face-progress-bar">
        {SCAN_ORDER.map((f, idx) => {
          const done = Boolean(capturedFaces[f]);
          const active = idx === stepIdx;
          return (
            <button
              key={f}
              type="button"
              className={`face-pill ${active ? 'active' : ''} ${done ? 'done' : ''}`}
              onClick={() => {
                setStepIdx(idx);
                setEditingCell(null);
              }}
            >
              <span
                className="face-pill-dot"
                style={{ backgroundColor: FACE_META[f].hex }}
              />
              <span>{f}</span>
              {done && <Check size={12} strokeWidth={3} />}
            </button>
          );
        })}
      </div>

      {/* Prominent Orientation Guide Card */}
      <div className="scan-guide-card">
        <div className="scan-guide-hero">
          <span
            className="scan-target-chip"
            style={{ backgroundColor: meta.hex, color: meta.textHex }}
          >
            {stepIdx + 1}/6 · Mặt {meta.colorNameVi.toUpperCase()}
          </span>
          <span className="scan-guide-sub">Đưa ô tâm {meta.colorNameVi} vào chính giữa</span>
        </div>

        <div className="scan-orient-grid">
          <div className="orient-pill">
            <span className="orient-dir">⬆ HƯỚNG LÊN TRÊN</span>
            <span
              className="orient-color-tag"
              style={{ backgroundColor: topMeta.hex, color: topMeta.textHex }}
            >
              {topMeta.colorNameVi}
            </span>
          </div>
          <div className="orient-pill">
            <span className="orient-dir">⬇ HƯỚNG XUỐNG DƯỚI</span>
            <span
              className="orient-color-tag"
              style={{ backgroundColor: bottomMeta.hex, color: bottomMeta.textHex }}
            >
              {bottomMeta.colorNameVi}
            </span>
          </div>
        </div>
      </div>

      {/* Camera viewfinder */}
      {cameraError ? (
        <div className="camera-error-box">
          <AlertCircle size={28} />
          <p>{cameraError}</p>
          <div className="camera-error-actions">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
            >
              <FlipHorizontal2 size={16} /> Đổi camera
            </button>
            <button type="button" className="btn-primary" onClick={onSwitchToManual}>
              Tô màu thủ công
            </button>
          </div>
        </div>
      ) : (
        <div className="viewfinder-box">
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className={`viewfinder-video ${facingMode === 'user' ? 'mirrored' : ''}`}
          />
          <canvas ref={canvasRef} style={{ display: 'none' }} />

          {flashActive && <div className="shutter-flash" />}

          {/* Unmistakable TOP orientation banner directly above 3x3 grid */}
          <div
            className="vf-edge-banner vf-top-banner"
            style={{ backgroundColor: topMeta.hex, color: topMeta.textHex }}
          >
            ⬆ TRÊN: {topMeta.colorNameVi.toUpperCase()}
          </div>

          {/* Unmistakable BOTTOM orientation banner directly below 3x3 grid */}
          <div
            className="vf-edge-banner vf-bottom-banner"
            style={{ backgroundColor: bottomMeta.hex, color: bottomMeta.textHex }}
          >
            ⬇ DƯỚI: {bottomMeta.colorNameVi.toUpperCase()}
          </div>

          {/* Flip camera button */}
          <button
            type="button"
            className="vf-flip-btn"
            aria-label="Đổi camera trước/sau"
            onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
          >
            <FlipHorizontal2 size={18} />
          </button>

          {/* 3x3 alignment grid */}
          <div className="vf-grid">
            {liveColors.map((col, idx) => (
              <div
                key={idx}
                className={`vf-cell ${idx === 4 ? 'vf-center' : ''}`}
              >
                {idx === 4 ? (
                  <span
                    className="vf-center-label"
                    style={{
                      backgroundColor: meta.hex,
                      color: meta.textHex,
                    }}
                  >
                    TÂM {meta.colorNameVi.toUpperCase()}
                  </span>
                ) : (
                  <span
                    className="vf-sample-dot"
                    style={{
                      backgroundColor: FACE_META[col].hex,
                    }}
                  />
                )}
              </div>
            ))}
          </div>

          {!cameraReady && (
            <div className="vf-loading">Đang mở camera...</div>
          )}
        </div>
      )}

      {/* Captured preview for quick 1-tap fix on this face */}
      {activePreview && (
        <div className="captured-review-card">
          <div className="captured-review-left">
            <div className="mini-grid-edit">
              {activePreview.map((col, idx) => (
                <button
                  key={idx}
                  type="button"
                  disabled={idx === 4}
                  className={`mini-edit-cell ${editingCell === idx ? 'selected' : ''} ${idx === 4 ? 'locked' : ''}`}
                  style={{ backgroundColor: FACE_META[col].hex }}
                  onClick={() => setEditingCell(editingCell === idx ? null : idx)}
                  aria-label={`Ô ${idx + 1}: ${FACE_META[col].colorNameVi}`}
                />
              ))}
            </div>
            <div className="captured-review-info">
              <strong>Đã quét mặt {meta.colorNameVi}</strong>
              <span>Chạm vào ô bên trái nếu muốn sửa màu lệch</span>
            </div>
          </div>

          {editingCell !== null && (
            <div className="inline-palette">
              {FACE_ORDER.map((cf) => (
                <button
                  key={cf}
                  type="button"
                  className="palette-dot"
                  style={{ backgroundColor: FACE_META[cf].hex }}
                  onClick={() => handleCorrectCell(editingCell, cf)}
                  title={FACE_META[cf].colorNameVi}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Primary scanner action bar */}
      <div className="scanner-actions">
        <button
          type="button"
          className="btn-capture"
          disabled={!cameraReady}
          onClick={handleCapture}
        >
          {isCurrentCaptured ? (
            <>
              <RefreshCw size={18} /> Quét lại mặt {meta.colorNameVi}
            </>
          ) : (
            <>
              <Camera size={20} /> Chụp mặt {meta.colorNameVi}
            </>
          )}
        </button>

        {capturedCount === 6 && (
          <button
            type="button"
            className="btn-primary btn-solve-cta"
            onClick={handleFinishAll}
          >
            <Sparkles size={18} /> Xác nhận 6 mặt & Giải ngay <ChevronRight size={18} />
          </button>
        )}
      </div>
    </div>
  );
}
