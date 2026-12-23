import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  RotateCcw,
  ExternalLink,
  ArrowLeft,
  ArrowDown,
  ArrowUp,
  Pause,
  Play,
  Copy,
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
const CAPTURE_COOLDOWN_MS = 950;

interface FlipInstruction {
  arrow: 'left' | 'down' | 'up';
  headline: string;
  detail: string;
}

const FLIP_TO_FACE: Record<Face, FlipInstruction> = {
  F: {
    arrow: 'left',
    headline: 'Đưa mặt XANH LÁ vào khung',
    detail: 'Giữ Trắng ở mép trên, Vàng ở mép dưới.',
  },
  R: {
    arrow: 'left',
    headline: 'Xoay cả khối sang TRÁI 1 mặt',
    detail: 'Đưa mặt ĐỎ vào giữa khung · vẫn giữ Trắng ở trên.',
  },
  B: {
    arrow: 'left',
    headline: 'Xoay tiếp sang TRÁI 1 mặt',
    detail: 'Đưa mặt XANH DƯƠNG vào giữa khung · vẫn giữ Trắng ở trên.',
  },
  L: {
    arrow: 'left',
    headline: 'Xoay tiếp sang TRÁI 1 mặt',
    detail: 'Đưa mặt CAM vào giữa khung · vẫn giữ Trắng ở trên.',
  },
  U: {
    arrow: 'down',
    headline: 'Về Xanh lá → Cúi mặt TRẮNG vào camera',
    detail: 'Xanh dương ở mép TRÊN · Xanh lá ở mép DƯỚI.',
  },
  D: {
    arrow: 'up',
    headline: 'Lật từ dưới lên → Đưa mặt VÀNG vào camera',
    detail: 'Xanh lá ở mép TRÊN · Xanh dương ở mép DƯỚI.',
  },
};

function detectIosInAppBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isInApp = /Zalo|FBAN|FBAV|Messenger|Instagram|Line|MicroMessenger/i.test(ua);
  return isIos && isInApp;
}

function playCaptureBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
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
    // Ignore audio errors
  }
}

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

  const isIosInApp = useMemo(() => detectIosInAppBrowser(), []);

  const [scanStarted, setScanStarted] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [fullscreenBlocked, setFullscreenBlocked] = useState(false);
  const [videoPausedBySystem, setVideoPausedBySystem] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [cameraRetryKey, setCameraRetryKey] = useState(0);

  // Explicit auto-capture & pause controls (user can pause/stop anytime!)
  const [autoCapture, setAutoCapture] = useState(true);
  const [isScanPaused, setIsScanPaused] = useState(false);
  const [autoProgress, setAutoProgress] = useState(0);
  const [centerMatched, setCenterMatched] = useState(false);
  const [flipPrompt, setFlipPrompt] = useState<{ prevName: string; targetFace: Face } | null>(null);

  // Live 9 detected colors & raw RGB from camera feed
  const [liveColors, setLiveColors] = useState<Face[]>(() => Array(9).fill('F'));
  const liveRgbRef = useRef<RGB[]>(Array.from({ length: 9 }, () => ({ r: 128, g: 128, b: 128 })));

  // Stability tracking refs
  const prevRgbRef = useRef<RGB[] | null>(null);
  const prevColorsRef = useRef<Face[] | null>(null);
  const stableFramesRef = useRef<RGB[][]>([]);
  const cooldownUntilRef = useRef(0);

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

  // Set inline playback attributes immediately when the <video> element mounts
  const attachVideoRef = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (el) {
      el.setAttribute('playsinline', '');
      el.setAttribute('webkit-playsinline', '');
      el.setAttribute('x5-playsinline', 'true');
      el.setAttribute('x5-video-player-type', 'h5');
      el.muted = true;
      el.controls = false;
    }
  }, []);

  const calibratedCentersRef = useRef<Partial<Record<Face, RGB>>>({});
  useEffect(() => {
    const centers: Partial<Record<Face, RGB>> = {};
    for (const f of FACE_ORDER) {
      if (capturedRaw[f]) centers[f] = capturedRaw[f]![4];
    }
    calibratedCentersRef.current = centers;
  }, [capturedRaw]);

  const commitCapture = useCallback(
    (rawToSave: RGB[], detectedColors: Face[], isAuto: boolean) => {
      const nextRaw: Partial<Record<Face, RGB[]>> = { ...capturedRaw, [currentFace]: rawToSave };
      const nextFaces: Partial<Record<Face, Face[]>> = {
        ...capturedFaces,
        [currentFace]: detectedColors.map((c, idx) => (idx === 4 ? currentFace : c)),
      };

      setFlashActive(true);
      window.setTimeout(() => setFlashActive(false), 200);
      if (isAuto) {
        playCaptureBeep();
        navigator.vibrate?.(45);
      }

      stableFramesRef.current = [];
      prevRgbRef.current = null;
      prevColorsRef.current = null;
      setAutoProgress(0);
      cooldownUntilRef.current = performance.now() + CAPTURE_COOLDOWN_MS;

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
        setFlipPrompt(null);
      } else {
        const nextUnscanned = SCAN_ORDER.findIndex((f, i) => i > stepIdx && !nextFaces[f]);
        const targetIdx =
          nextUnscanned !== -1
            ? nextUnscanned
            : SCAN_ORDER.findIndex((f) => !nextFaces[f]);
        if (targetIdx !== -1) {
          const nextFace = SCAN_ORDER[targetIdx];
          setStepIdx(targetIdx);
          setFlipPrompt({ prevName: meta.colorNameVi, targetFace: nextFace });
        }
      }
    },
    [capturedFaces, capturedRaw, currentFace, manualOverrides, meta.colorNameVi, stepIdx],
  );

  const commitCaptureRef = useRef(commitCapture);
  commitCaptureRef.current = commitCapture;

  const isCurrentCapturedRef = useRef(isCurrentCaptured);
  isCurrentCapturedRef.current = isCurrentCaptured;

  const autoCaptureRef = useRef(autoCapture);
  autoCaptureRef.current = autoCapture;

  const isScanPausedRef = useRef(isScanPaused);
  isScanPausedRef.current = isScanPaused;

  const flipPromptRef = useRef(flipPrompt);
  flipPromptRef.current = flipPrompt;

  // Immediately clear stability counters whenever paused, toggled off, or switching faces
  useEffect(() => {
    stableFramesRef.current = [];
    prevRgbRef.current = null;
    prevColorsRef.current = null;
    setAutoProgress(0);
    setCenterMatched(false);
  }, [stepIdx, isScanPaused, autoCapture]);

  // Start / restart camera ONLY after scanStarted is true
  useEffect(() => {
    if (!scanStarted) return;

    let cancelled = false;
    setCameraReady(false);
    setCameraError(null);
    setFullscreenBlocked(false);
    setVideoPausedBySystem(false);

    const videoEl = videoRef.current;

    // Catch iOS WKWebView (Zalo/Messenger) forcing native fullscreen player and stop it cleanly!
    const handleBeginFullscreen = () => {
      const v = videoRef.current as (HTMLVideoElement & { webkitExitFullscreen?: () => void }) | null;
      try {
        v?.webkitExitFullscreen?.();
        v?.pause();
      } catch {
        // Ignore
      }
      setIsScanPaused(true);
      setFullscreenBlocked(true);
    };

    const handleVideoPause = () => {
      if (!cancelled) {
        setVideoPausedBySystem(true);
      }
    };

    const handleVideoPlay = () => {
      if (!cancelled) {
        setVideoPausedBySystem(false);
      }
    };

    if (videoEl) {
      videoEl.addEventListener('webkitbeginfullscreen', handleBeginFullscreen);
      videoEl.addEventListener('pause', handleVideoPause);
      videoEl.addEventListener('play', handleVideoPlay);
    }

    async function startCamera() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Trình duyệt không hỗ trợ mở camera (trên iPhone cần mở bằng Safari qua HTTPS). Bạn vẫn có thể dùng chế độ Tô màu thủ công.',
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
          video.setAttribute('playsinline', '');
          video.setAttribute('webkit-playsinline', '');
          video.setAttribute('x5-playsinline', 'true');
          video.muted = true;
          video.controls = false;
          video.srcObject = stream;
          await video.play();
          setCameraReady(true);
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('NotAllowedError') || msg.includes('Permission')) {
          setCameraError(
            'Bạn chưa cấp quyền Camera. Hãy vào Cài đặt Safari → Camera → Cho phép, rồi thử lại.',
          );
        } else {
          setCameraError(
            'Không mở được camera trên thiết bị này. Hãy thử mở bằng Safari hoặc dùng chế độ Tô màu thủ công.',
          );
        }
      }
    }

    startCamera();

    return () => {
      cancelled = true;
      if (videoEl) {
        videoEl.removeEventListener('webkitbeginfullscreen', handleBeginFullscreen);
        videoEl.removeEventListener('pause', handleVideoPause);
        videoEl.removeEventListener('play', handleVideoPlay);
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [scanStarted, facingMode, cameraRetryKey]);

  // Periodic color sampling + hands-free auto-capture (NEVER forces video.play() automatically!)
  useEffect(() => {
    if (!scanStarted || !cameraReady) return;

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.videoWidth === 0 || video.videoHeight === 0) return;

      // If video is paused or user paused scan, do NOTHING — never hijack playback!
      if (video.paused || video.ended || isScanPausedRef.current) {
        stableFramesRef.current = [];
        setAutoProgress(0);
        return;
      }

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

      // Center color match check (with Red/Orange assist)
      const centerRgb = rgbs[4];
      const calR = calibratedCentersRef.current.R;
      const orangeAssist =
        currentFace === 'L' &&
        rawCenterDetected === 'R' &&
        Boolean(calR) &&
        centerRgb.g > calR!.g + 16;
      const isCenterValid = rawCenterDetected === currentFace || orangeAssist;
      setCenterMatched(isCenterValid);

      // Auto-dismiss flip guide when user rotates to the new face
      if (
        flipPromptRef.current &&
        isCenterValid &&
        performance.now() >= cooldownUntilRef.current
      ) {
        setFlipPrompt(null);
      }

      const canAutoRun =
        autoCaptureRef.current &&
        !isScanPausedRef.current &&
        !isCurrentCapturedRef.current &&
        !flipPromptRef.current &&
        performance.now() >= cooldownUntilRef.current;

      if (!canAutoRun || !isCenterValid) {
        stableFramesRef.current = [];
        prevRgbRef.current = rgbs;
        prevColorsRef.current = detected;
        setAutoProgress(0);
        return;
      }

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
  }, [scanStarted, cameraReady, currentFace, facingMode]);

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Fallback
    }
  };

  const handleTogglePause = () => {
    setIsScanPaused((prev) => {
      const next = !prev;
      if (next) {
        stableFramesRef.current = [];
        setAutoProgress(0);
      } else {
        cooldownUntilRef.current = performance.now() + 500;
        if (videoRef.current?.paused) {
          videoRef.current.play().catch(() => {});
        }
      }
      return next;
    });
  };

  const handleManualCapture = () => {
    setFlipPrompt(null);
    const raw = liveRgbRef.current.map((p) => ({ ...p }));
    commitCapture(raw, liveColors, false);
  };

  const handleRescanCurrentFace = () => {
    const nextRaw = { ...capturedRaw };
    const nextFaces = { ...capturedFaces };
    delete nextRaw[currentFace];
    delete nextFaces[currentFace];
    setCapturedRaw(nextRaw);
    setCapturedFaces(nextFaces);
    setEditingCell(null);
    setFlipPrompt(null);
    setIsScanPaused(false);
    stableFramesRef.current = [];
    setAutoProgress(0);
    cooldownUntilRef.current = performance.now() + 450;
  };

  const handleResetAllFaces = () => {
    setCapturedRaw({});
    setCapturedFaces({});
    setManualOverrides({});
    setEditingCell(null);
    setFlipPrompt(null);
    setStepIdx(0);
    setIsScanPaused(false);
    stableFramesRef.current = [];
    setAutoProgress(0);
    cooldownUntilRef.current = performance.now() + 500;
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
  const autoArmed = autoCapture && !isScanPaused && !isCurrentCaptured && !flipPrompt;
  const flipInfo = flipPrompt ? FLIP_TO_FACE[flipPrompt.targetFace] : null;
  const flipTargetMeta = flipPrompt ? FACE_META[flipPrompt.targetFace] : null;

  // Step 0: Preparation screen before opening camera
  if (!scanStarted) {
    return (
      <div className="scanner-wrap">
        {isIosInApp && (
          <div className="inapp-warning-card">
            <ExternalLink size={20} />
            <div style={{ flex: 1 }}>
              <strong>Đang mở trong Zalo / Messenger!</strong>
              <p>
                Trình duyệt trong Zalo trên iPhone <strong>tự ép camera mở toàn màn hình</strong>.
                Hãy bấm <strong>⋯ → Mở bằng Safari</strong> (hoặc sao chép link dán vào Safari) để
                camera nằm gọn trong khung vuông 3x3!
              </p>
              <button type="button" className="copy-link-btn" onClick={handleCopyUrl}>
                <Copy size={14} /> {copiedLink ? 'Đã chép link! Dán vào Safari nhé' : 'Sao chép link để mở Safari'}
              </button>
            </div>
          </div>
        )}

        <div className="scan-intro-card">
          <div className="scan-intro-badge">QUÉT 6 MẶT TỰ ĐỘNG</div>
          <h2>Cách cầm Rubik để quét cực nhanh</h2>

          <div className="scan-intro-steps">
            <div className="intro-step">
              <span className="intro-step-num">1</span>
              <div>
                <strong>Bắt đầu từ mặt XANH LÁ</strong>
                <p>
                  Đưa mặt tâm <strong style={{ color: '#4ade80' }}>Xanh lá</strong> vào khung, mặt{' '}
                  <strong style={{ color: '#f8fafc' }}>Trắng</strong> hướng lên trên.
                </p>
              </div>
            </div>
            <div className="intro-step">
              <span className="intro-step-num">2</span>
              <div>
                <strong>Giữ yên ~1 giây — máy tự chụp</strong>
                <p>Có thể bấm nút <strong>Tạm dừng</strong> hoặc chuyển sang <strong>Thủ công</strong> bất cứ lúc nào.</p>
              </div>
            </div>
            <div className="intro-step">
              <span className="intro-step-num">3</span>
              <div>
                <strong>Lật theo chỉ dẫn từng mặt</strong>
                <p>Chụp xong mỗi mặt, màn hình sẽ báo rõ hướng lật sang mặt tiếp theo.</p>
              </div>
            </div>
          </div>

          <button
            type="button"
            className="btn-primary btn-solve-cta"
            onClick={() => setScanStarted(true)}
          >
            <Camera size={20} /> Bắt đầu mở Camera quét
          </button>

          <button
            type="button"
            className="btn-secondary"
            style={{ width: '100%' }}
            onClick={onSwitchToManual}
          >
            Hoặc chuyển sang Tô màu thủ công
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="scanner-wrap">
      {isIosInApp && (
        <div className="inapp-warning-card">
          <ExternalLink size={18} />
          <div style={{ flex: 1 }}>
            <strong>Zalo ép camera toàn màn hình — hãy mở bằng Safari!</strong>
            <p>Bấm <strong>⋯</strong> góc trên phải → <strong>Mở bằng Safari</strong>.</p>
          </div>
        </div>
      )}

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
                setFlipPrompt(null);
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

      {/* Prominent Orientation Guide Card + Auto / Pause / Reset controls */}
      <div className="scan-guide-card">
        <div className="scan-guide-hero">
          <span
            className="scan-target-chip"
            style={{ backgroundColor: meta.hex, color: meta.textHex }}
          >
            {stepIdx + 1}/6 · Mặt {meta.colorNameVi.toUpperCase()}
          </span>

          <div className="scan-hero-controls">
            {autoCapture && (
              <button
                type="button"
                className={`pause-scan-pill ${isScanPaused ? 'paused' : ''}`}
                onClick={handleTogglePause}
              >
                {isScanPaused ? <Play size={13} /> : <Pause size={13} />}
                <span>{isScanPaused ? 'Tiếp tục' : 'Tạm dừng'}</span>
              </button>
            )}
            <button
              type="button"
              className={`auto-toggle-pill ${autoCapture ? 'on' : ''}`}
              onClick={() => {
                setAutoCapture((v) => !v);
                setIsScanPaused(false);
              }}
            >
              {autoCapture ? <Zap size={13} /> : <ZapOff size={13} />}
              <span>{autoCapture ? 'Tự chụp' : 'Thủ công'}</span>
            </button>
            {capturedCount > 0 && (
              <button
                type="button"
                className="reset-scan-btn"
                onClick={handleResetAllFaces}
                title="Quét lại từ đầu cả 6 mặt"
              >
                <RotateCcw size={14} />
              </button>
            )}
          </div>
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
              onClick={() => setCameraRetryKey((k) => k + 1)}
            >
              <RefreshCw size={16} /> Thử lại
            </button>
            <button type="button" className="btn-primary" onClick={onSwitchToManual}>
              Tô màu thủ công
            </button>
          </div>
        </div>
      ) : (
        <div className="viewfinder-box">
          <video
            ref={attachVideoRef}
            playsInline
            muted
            controls={false}
            disablePictureInPicture
            className={`viewfinder-video ${facingMode === 'user' ? 'mirrored' : ''}`}
          />
          <canvas ref={canvasRef} style={{ display: 'none' }} />

          {flashActive && <div className="shutter-flash" />}

          {/* Fullscreen hijack caught (Zalo / Messenger WKWebView on iOS) */}
          {fullscreenBlocked && (
            <div className="vf-frozen-overlay">
              <ExternalLink size={28} color="#fde047" />
              <strong>Trình duyệt này đang ép camera toàn màn hình</strong>
              <p>
                Trên iPhone, ứng dụng Zalo/Messenger không cho hiển thị camera trong khung nhỏ.
                Hãy mở link bằng <strong>Safari</strong> để camera nằm đúng trong khung 3x3!
              </p>
              <button type="button" className="btn-primary" onClick={handleCopyUrl}>
                <Copy size={16} /> {copiedLink ? 'Đã sao chép link!' : 'Sao chép link để mở Safari'}
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={onSwitchToManual}
              >
                Hoặc dùng Tô màu thủ công
              </button>
            </div>
          )}

          {/* System paused video recovery (never auto-hijacks fullscreen!) */}
          {!fullscreenBlocked && videoPausedBySystem && cameraReady && (
            <div className="vf-frozen-overlay">
              <Pause size={28} color="#7dd3fc" />
              <strong>Camera đang tạm dừng</strong>
              <p>Bấm nút bên dưới khi bạn sẵn sàng tiếp tục quét trong khung.</p>
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  setIsScanPaused(false);
                  videoRef.current?.play().catch(() => setCameraRetryKey((k) => k + 1));
                }}
              >
                <Play size={16} /> Tiếp tục chạy Camera
              </button>
            </div>
          )}

          {/* Direct Flip-Next Guide Overlay after capturing a face */}
          {!fullscreenBlocked && !videoPausedBySystem && flipPrompt && flipInfo && flipTargetMeta && (
            <div className="vf-flip-guide-overlay">
              <div className="flip-done-pill">
                <Check size={14} strokeWidth={3} /> Đã chụp xong mặt {flipPrompt.prevName}!
              </div>

              <div className="flip-arrow-circle">
                {flipInfo.arrow === 'left' && <ArrowLeft size={34} strokeWidth={2.8} />}
                {flipInfo.arrow === 'down' && <ArrowDown size={34} strokeWidth={2.8} />}
                {flipInfo.arrow === 'up' && <ArrowUp size={34} strokeWidth={2.8} />}
              </div>

              <div className="flip-headline">{flipInfo.headline}</div>
              <div className="flip-detail">{flipInfo.detail}</div>

              <div
                className="flip-target-pill"
                style={{ backgroundColor: flipTargetMeta.hex, color: flipTargetMeta.textHex }}
              >
                Đưa tâm {flipTargetMeta.colorNameVi.toUpperCase()} vào khung để tự quét tiếp
              </div>

              <button
                type="button"
                className="flip-ready-btn"
                onClick={() => setFlipPrompt(null)}
              >
                Đã lật xong · Mở khung quét ngay
              </button>
            </div>
          )}

          {/* Unmistakable TOP orientation banner */}
          <div
            className="vf-edge-banner vf-top-banner"
            style={{ backgroundColor: topMeta.hex, color: topMeta.textHex }}
          >
            ⬆ TRÊN: {topMeta.colorNameVi.toUpperCase()}
          </div>

          {/* Unmistakable BOTTOM orientation banner */}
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

          {!cameraReady && !fullscreenBlocked && (
            <div className="vf-loading">Đang mở camera...</div>
          )}
        </div>
      )}

      {/* Paused banner or Live Auto-Capture status bar */}
      {cameraReady && !fullscreenBlocked && !videoPausedBySystem && isScanPaused && autoCapture && (
        <div className="auto-status-bar paused-bar">
          <div className="auto-status-row">
            <span>⏸ Đang tạm dừng tự động chụp</span>
            <button type="button" className="resume-mini-btn" onClick={handleTogglePause}>
              <Play size={12} /> Tiếp tục
            </button>
          </div>
        </div>
      )}

      {cameraReady && !fullscreenBlocked && !videoPausedBySystem && autoArmed && (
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

      {/* Captured preview for quick 1-tap fix or instant re-scan */}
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
              <span>Chạm ô bên trái để sửa màu, hoặc bấm Chụp lại bên dưới</span>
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
          disabled={!cameraReady || fullscreenBlocked || videoPausedBySystem}
          onClick={isCurrentCaptured ? handleRescanCurrentFace : handleManualCapture}
        >
          {isCurrentCaptured ? (
            <>
              <RefreshCw size={18} /> Chụp lại mặt {meta.colorNameVi}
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
