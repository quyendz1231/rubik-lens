import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronRight,
  FlipHorizontal2,
  RefreshCw,
  Sparkles,
  AlertCircle,
  Zap,
  ZapOff,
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

const STABLE_FRAMES_NEEDED = 6; // ~0.75s steady hold
const SAMPLE_INTERVAL_MS = 125;
const CAPTURE_COOLDOWN_MS = 1150;

/** Subtle pleasant shutter chime via Web Audio API (no external asset needed) */
function playCaptureBeep() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.09);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
    window.setTimeout(() => ctx.close().catch(() => {}), 250);
  } catch {
    // Ignore audio errors on muted/restricted devices
  }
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

function rgbDiff(a: RGB, b: RGB): number {
  return Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
}

function averageRgbFrames(frames: RGB[][]): RGB[] {
  if (frames.length === 0) return Array.from({ length: 9 }, () => ({ r: 128, g: 128, b: 128 }));
  return Array.from({ length: 9 }, (_, cell) => {
    let r = 0;
    let g = 0;
    let b = 0;
    for (const f of frames) {
      r += f[cell].r;
      g += f[cell].g;
      b += f[cell].b;
    }
    const n = frames.length;
    return { r: Math.round(r / n), g: Math.round(g / n), b: Math.round(b / n) };
  });
}

export function CameraScanner({ onComplete, onSwitchToManual }: CameraScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [stepIdx, setStepIdx] = useState(0);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);

  // Hands-free auto-capture toggle (ON by default)
  const [autoCapture, setAutoCapture] = useState(true);
  const [autoProgress, setAutoProgress] = useState(0); // 0..100
  const [centerMatched, setCenterMatched] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Live 9 detected colors & raw RGB from camera feed
  const [liveColors, setLiveColors] = useState<Face[]>(() => Array(9).fill('F'));
  const liveRgbRef = useRef<RGB[]>(Array.from({ length: 9 }, () => ({ r: 128, g: 128, b: 128 })));

  // Stability tracking refs for auto-capture
  const prevRgbRef = useRef<RGB[] | null>(null);
  const prevColorsRef = useRef<Face[] | null>(null);
  const stableFramesRef = useRef<RGB[][]>([]);
  const cooldownUntilRef = useRef(0);
  const armedRescanFaceRef = useRef<Face | null>(null);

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

  // Keep refs synced for interval callback so we never restart the interval unnecessarily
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

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 1800);
  }, []);

  const commitCapture = useCallback(
    (rawToSave: RGB[], detectedColors: Face[], isAuto: boolean) => {
      const nextRaw: Partial<Record<Face, RGB[]>> = { ...capturedRaw, [currentFace]: rawToSave };
      const nextFaces: Partial<Record<Face, Face[]>> = {
        ...capturedFaces,
        [currentFace]: detectedColors.map((c, idx) => (idx === 4 ? currentFace : c)),
      };

      // Visual & tactile feedback
      setFlashActive(true);
      window.setTimeout(() => setFlashActive(false), 200);
      if (isAuto) {
        playCaptureBeep();
        navigator.vibrate?.(45);
      }

      // Reset stability counters & set cooldown before next face can auto-capture
      stableFramesRef.current = [];
      prevRgbRef.current = null;
      prevColorsRef.current = null;
      setAutoProgress(0);
      cooldownUntilRef.current = performance.now() + CAPTURE_COOLDOWN_MS;
      armedRescanFaceRef.current = null;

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
        showToast('✓ Đã quét đủ 6 mặt! Bấm Xác nhận & Giải ngay');
      } else {
        const nextUnscanned = SCAN_ORDER.findIndex((f, i) => i > stepIdx && !nextFaces[f]);
        const targetIdx =
          nextUnscanned !== -1
            ? nextUnscanned
            : SCAN_ORDER.findIndex((f) => !nextFaces[f]);
        if (targetIdx !== -1) {
          const nextFaceName = FACE_META[SCAN_ORDER[targetIdx]].colorNameVi;
          showToast(`✓ Đã chụp ${meta.colorNameVi}! Xoay sang mặt ${nextFaceName}`);
          setStepIdx(targetIdx);
        }
      }
    },
    [capturedFaces, capturedRaw, currentFace, manualOverrides, meta.colorNameVi, showToast, stepIdx],
  );

  const commitCaptureRef = useRef(commitCapture);
  commitCaptureRef.current = commitCapture;

  const isCurrentCapturedRef = useRef(isCurrentCaptured);
  isCurrentCapturedRef.current = isCurrentCaptured;

  const autoCaptureRef = useRef(autoCapture);
  autoCaptureRef.current = autoCapture;

  // Reset stability buffer whenever switching faces
  useEffect(() => {
    stableFramesRef.current = [];
    prevRgbRef.current = null;
    prevColorsRef.current = null;
    setAutoProgress(0);
    setCenterMatched(false);
  }, [stepIdx]);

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

  // Periodic color sampling & hands-free auto-capture engine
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

      const gridMargin = Math.floor(size * 0.16);
      const gridSize = size - gridMargin * 2;
      const cellSize = gridSize / 3;
      const innerPad = cellSize * 0.3;
      const sampleW = Math.max(4, Math.floor(cellSize - innerPad * 2));

      const rgbs: RGB[] = [];
      const detected: Face[] = [];
      let rawCenterDetected: Face = 'U';

      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          const cx = Math.floor(gridMargin + c * cellSize + innerPad);
          const cy = Math.floor(gridMargin + r * cellSize + innerPad);
          const rgb = sampleCellRgb(img.data, size, cx, cy, sampleW, sampleW);
          rgbs.push(rgb);
          const classified = classifyColorLive(rgb, calibratedCentersRef.current);
          if (r === 1 && c === 1) {
            rawCenterDetected = classified;
            detected.push(currentFace);
          } else {
            detected.push(classified);
          }
        }
      }

      liveRgbRef.current = rgbs;
      setLiveColors(detected);

      // Check if center matches the expected face (with forgiving Red/Orange assist)
      const centerRgb = rgbs[4];
      const calR = calibratedCentersRef.current.R;
      const orangeAssist =
        currentFace === 'L' &&
        rawCenterDetected === 'R' &&
        Boolean(calR) &&
        centerRgb.g > calR!.g + 16;
      const isCenterValid = rawCenterDetected === currentFace || orangeAssist;
      setCenterMatched(isCenterValid);

      // Auto-capture logic: only active for unscanned faces (or explicitly armed re-scan)
      const canAutoRun =
        autoCaptureRef.current &&
        (!isCurrentCapturedRef.current || armedRescanFaceRef.current === currentFace) &&
        performance.now() >= cooldownUntilRef.current;

      if (!canAutoRun || !isCenterValid) {
        stableFramesRef.current = [];
        prevRgbRef.current = rgbs;
        prevColorsRef.current = detected;
        setAutoProgress(0);
        return;
      }

      // Guard against lens covered / pitch dark
      const centerLum = 0.299 * centerRgb.r + 0.587 * centerRgb.g + 0.114 * centerRgb.b;
      if (centerLum < 25) {
        stableFramesRef.current = [];
        setAutoProgress(0);
        return;
      }

      const prevRgb = prevRgbRef.current;
      const prevCols = prevColorsRef.current;
      const isSteady =
        prevRgb !== null &&
        prevCols !== null &&
        detected.every((col, i) => col === prevCols[i]) &&
        rgbs.every((rgb, i) => rgbDiff(rgb, prevRgb[i]) < 46);

      prevRgbRef.current = rgbs;
      prevColorsRef.current = detected;

      if (isSteady) {
        stableFramesRef.current.push(rgbs);
        const count = stableFramesRef.current.length;
        const pct = Math.min(100, Math.round((count / STABLE_FRAMES_NEEDED) * 100));
        setAutoProgress(pct);

        if (count >= STABLE_FRAMES_NEEDED) {
          // Average the last 3 steady frames to suppress camera noise
          const averaged = averageRgbFrames(stableFramesRef.current.slice(-3));
          const finalDetected = averaged.map((rgb, idx) =>
            idx === 4 ? currentFace : classifyColorLive(rgb, calibratedCentersRef.current),
          );
          commitCaptureRef.current(averaged, finalDetected, true);
        }
      } else {
        stableFramesRef.current = [];
        setAutoProgress(0);
      }
    }, SAMPLE_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [cameraReady, currentFace, facingMode]);

  const handleManualCapture = () => {
    const raw = liveRgbRef.current.map((p) => ({ ...p }));
    commitCapture(raw, liveColors, false);
  };

  const handleArmRescan = () => {
    if (autoCapture) {
      // Clear this face so auto-capture immediately re-arms for it
      const nextRaw = { ...capturedRaw };
      const nextFaces = { ...capturedFaces };
      delete nextRaw[currentFace];
      delete nextFaces[currentFace];
      setCapturedRaw(nextRaw);
      setCapturedFaces(nextFaces);
      setEditingCell(null);
      armedRescanFaceRef.current = currentFace;
      cooldownUntilRef.current = performance.now() + 450;
      showToast(`Đưa lại mặt ${meta.colorNameVi} vào khung để tự chụp`);
    } else {
      handleManualCapture();
    }
  };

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
    const finalState: Face[] = [];
    for (const f of FACE_ORDER) {
      finalState.push(...capturedFaces[f]!);
    }
    onComplete(finalState);
  };

  const activePreview = capturedFaces[currentFace];
  const autoArmed = autoCapture && !isCurrentCaptured;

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

      {/* Prominent Orientation Guide Card + Auto-capture toggle */}
      <div className="scan-guide-card">
        <div className="scan-guide-hero">
          <span
            className="scan-target-chip"
            style={{ backgroundColor: meta.hex, color: meta.textHex }}
          >
            {stepIdx + 1}/6 · Mặt {meta.colorNameVi.toUpperCase()}
          </span>

          <button
            type="button"
            className={`auto-toggle-pill ${autoCapture ? 'on' : ''}`}
            onClick={() => setAutoCapture((v) => !v)}
          >
            {autoCapture ? <Zap size={14} /> : <ZapOff size={14} />}
            <span>{autoCapture ? 'Tự chụp: BẬT' : 'Tự chụp: TẮT'}</span>
          </button>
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

          {/* Toast confirmation after auto-capture */}
          {toastMsg && <div className="vf-toast">{toastMsg}</div>}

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

          {/* 3x3 alignment grid (turns bright green while locking on for auto-capture) */}
          <div className={`vf-grid ${autoArmed && centerMatched ? 'locking' : ''}`}>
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

      {/* Live Auto-Capture status & progress bar */}
      {cameraReady && autoArmed && (
        <div className={`auto-status-bar ${centerMatched ? 'matched' : ''}`}>
          <div className="auto-status-row">
            <span>
              {autoProgress > 0
                ? '🎯 Đang khóa mặt... Giữ yên tay nhé!'
                : centerMatched
                  ? '✨ Đúng tâm rồi! Giữ yên 1 giây để tự chụp...'
                  : `Đưa mặt tâm ${meta.colorNameVi.toUpperCase()} vào chính giữa khung`}
            </span>
            {autoProgress > 0 && <strong>{autoProgress}%</strong>}
          </div>
          <div className="auto-progress-track">
            <div
              className="auto-progress-fill"
              style={{ width: `${autoProgress}%` }}
            />
          </div>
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

      {/* Primary scanner action bar (manual fallback always available) */}
      <div className="scanner-actions">
        {capturedCount === 6 && (
          <button
            type="button"
            className="btn-primary btn-solve-cta"
            onClick={handleFinishAll}
          >
            <Sparkles size={18} /> Xác nhận 6 mặt &amp; Giải ngay <ChevronRight size={18} />
          </button>
        )}

        <button
          type="button"
          className="btn-capture"
          disabled={!cameraReady}
          onClick={isCurrentCaptured ? handleArmRescan : handleManualCapture}
        >
          {isCurrentCaptured ? (
            <>
              <RefreshCw size={18} /> Quét lại mặt {meta.colorNameVi}
            </>
          ) : autoCapture ? (
            <>
              <Camera size={18} /> Hoặc bấm chụp thủ công ngay
            </>
          ) : (
            <>
              <Camera size={20} /> Chụp mặt {meta.colorNameVi}
            </>
          )}
        </button>
      </div>
    </div>
  );
}
