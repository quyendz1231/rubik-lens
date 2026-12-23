import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Palette,
  PlayCircle,
  Shuffle,
  RotateCcw,
  Sparkles,
  AlertTriangle,
  Compass,
  Loader2,
  CheckCircle2,
  Lock,
  Unlock,
} from 'lucide-react';
import { Cube3D, type ActiveAnimation } from './components/Cube3D';
import { CameraScanner } from './components/CameraScanner';
import { CubeNetEditor } from './components/CubeNetEditor';
import { SolvePlayer, type PlaySpeed } from './components/SolvePlayer';
import { SplashScreen } from './components/SplashScreen';
import {
  applyMove,
  applyMoves,
  autoFixScannedCube,
  generateScramble,
  isSolvedState,
  SOLVED_STATE,
  stateToString,
  validateCubeState,
} from './core/cubeState';
import { invertMove, type Face, type Move } from './core/cubeTypes';
import { solverClient } from './core/solverClient';

type AppTab = 'scan' | 'edit' | 'solve';

const SPEED_CONFIG: Record<PlaySpeed, { animMs: number; pauseMs: number }> = {
  slow: { animMs: 850, pauseMs: 900 },
  normal: { animMs: 560, pauseMs: 580 },
  fast: { animMs: 280, pauseMs: 220 },
};

export function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [tab, setTab] = useState<AppTab>('edit');
  const [solverReady, setSolverReady] = useState(false);

  // Base scrambled/scanned state that we want to solve
  const [initialState, setInitialState] = useState<Face[]>(() => {
    // Start with a friendly light scramble so 3D looks immediately alive
    const demoScramble = generateScramble(10);
    return applyMoves(SOLVED_STATE, demoScramble);
  });

  // Editor & view state
  const [selectedFace, setSelectedFace] = useState<Face>('F');
  const [resetCamSignal, setResetCamSignal] = useState(0);
  const [lockFrontView, setLockFrontView] = useState(true);

  // Solver & playback state
  const [solving, setSolving] = useState(false);
  const [solveError, setSolveError] = useState<string | null>(null);
  const [autoFixNote, setAutoFixNote] = useState<string | null>(null);
  const [solutionMoves, setSolutionMoves] = useState<Move[]>([]);
  const [solveTimeMs, setSolveTimeMs] = useState<number | null>(null);
  const [currentStep, setCurrentStep] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaySpeed>('normal');

  // 3D Animation tracking
  const animCounterRef = useRef(1);
  const [activeAnim, setActiveAnim] = useState<ActiveAnimation | null>(null);
  const pendingActionRef = useRef<
    | { kind: 'next' }
    | { kind: 'prev' }
    | { kind: 'replay' }
    | null
  >(null);

  // Pre-warm Kociemba solver in Web Worker immediately on load
  useEffect(() => {
    solverClient.prewarm();
    return solverClient.onReady(() => setSolverReady(true));
  }, []);

  // Validate current editable cube state
  const validation = useMemo(() => validateCubeState(initialState), [initialState]);
  const alreadySolved = useMemo(() => isSolvedState(initialState), [initialState]);

  // Compute the displayed 3D cube state at `currentStep` when in solve mode
  const solveDisplayState = useMemo(() => {
    if (solutionMoves.length === 0 || currentStep === 0) return initialState;
    return applyMoves(initialState, solutionMoves.slice(0, currentStep));
  }, [initialState, solutionMoves, currentStep]);

  const startSolveForState = useCallback(async (targetState: Face[]) => {
    setSolveError(null);
    const check = validateCubeState(targetState);
    if (!check.valid) {
      setSolveError(check.errorVi || 'Trạng thái Rubik chưa hợp lệ.');
      setTab('edit');
      return;
    }

    if (isSolvedState(targetState)) {
      setSolutionMoves([]);
      setCurrentStep(0);
      setSolveTimeMs(0);
      setIsPlaying(false);
      setActiveAnim(null);
      setTab('solve');
      return;
    }

    setSolving(true);
    setIsPlaying(false);
    setActiveAnim(null);
    try {
      const { moves, elapsedMs } = await solverClient.solve(stateToString(targetState));
      setSolutionMoves(moves);
      setSolveTimeMs(elapsedMs);
      setCurrentStep(0);
      setResetCamSignal((n) => n + 1);
      setTab('solve');
    } catch (err) {
      setSolveError(
        err instanceof Error
          ? `Không giải được khối này: ${err.message}`
          : 'Không thể giải trạng thái Rubik hiện tại.',
      );
      setTab('edit');
    } finally {
      setSolving(false);
    }
  }, []);

  const handleStickerChange = (globalIndex: number, color: Face) => {
    setInitialState((prev) => {
      const next = [...prev];
      next[globalIndex] = color;
      return next;
    });
    setSolutionMoves([]);
    setCurrentStep(0);
    setSolveError(null);
  };

  const handleScrambleDemo = () => {
    const scramble = generateScramble(16);
    const scrambled = applyMoves(SOLVED_STATE, scramble);
    setInitialState(scrambled);
    setSolutionMoves([]);
    setCurrentStep(0);
    setIsPlaying(false);
    setActiveAnim(null);
    setSolveError(null);
    setResetCamSignal((n) => n + 1);
    if (tab === 'solve') setTab('edit');
  };

  const handleResetSolved = () => {
    setInitialState([...SOLVED_STATE]);
    setSolutionMoves([]);
    setCurrentStep(0);
    setIsPlaying(false);
    setActiveAnim(null);
    setSolveError(null);
    setResetCamSignal((n) => n + 1);
  };

  const handleScanComplete = (scannedState: Face[]) => {
    setSolutionMoves([]);
    setCurrentStep(0);
    setSolveError(null);
    setAutoFixNote(null);

    // Automatically repair common scan mistakes (rotated U/D face, 1 misread sticker, or Red/Orange swap)!
    const repaired = autoFixScannedCube(scannedState);
    const finalState = repaired.state;
    setInitialState(finalState);

    const check = validateCubeState(finalState);
    if (check.valid) {
      if (repaired.fixed && repaired.noteVi) {
        setAutoFixNote(repaired.noteVi);
      }
      startSolveForState(finalState);
    } else {
      if (check.focusFace) {
        setSelectedFace(check.focusFace);
      }
      setSolveError(
        `Chưa giải được do ảnh quét bị lệch màu: ${check.errorVi ?? ''} ${check.hintVi ?? ''}`.trim(),
      );
      setTab('edit');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // Trigger animated forward step
  const triggerNextStep = useCallback(() => {
    if (activeAnim || currentStep >= solutionMoves.length) return;
    const move = solutionMoves[currentStep];
    const id = animCounterRef.current++;
    pendingActionRef.current = { kind: 'next' };
    setActiveAnim({
      id,
      move,
      durationMs: SPEED_CONFIG[speed].animMs,
    });
  }, [activeAnim, currentStep, solutionMoves, speed]);

  // Trigger animated backward step
  const triggerPrevStep = useCallback(() => {
    if (activeAnim || currentStep <= 0) return;
    setIsPlaying(false);
    const inv = invertMove(solutionMoves[currentStep - 1]);
    const id = animCounterRef.current++;
    pendingActionRef.current = { kind: 'prev' };
    setActiveAnim({
      id,
      move: inv,
      durationMs: SPEED_CONFIG[speed].animMs,
    });
  }, [activeAnim, currentStep, solutionMoves, speed]);

  // Visually replay upcoming move without advancing step
  const triggerReplayStep = useCallback(() => {
    if (activeAnim || currentStep >= solutionMoves.length) return;
    setIsPlaying(false);
    const move = solutionMoves[currentStep];
    const id = animCounterRef.current++;
    pendingActionRef.current = { kind: 'replay' };
    setActiveAnim({
      id,
      move,
      durationMs: SPEED_CONFIG[speed].animMs,
    });
  }, [activeAnim, currentStep, solutionMoves, speed]);

  const handleAnimationEnd = useCallback((finishedId: number) => {
    setActiveAnim((curr) => (curr && curr.id === finishedId ? null : curr));
    const pending = pendingActionRef.current;
    pendingActionRef.current = null;
    if (!pending) return;

    if (pending.kind === 'next') {
      setCurrentStep((s) => s + 1);
    } else if (pending.kind === 'prev') {
      setCurrentStep((s) => Math.max(0, s - 1));
    }
    // For 'replay', stay on currentStep so user can inspect again
  }, []);

  // Auto-play loop
  useEffect(() => {
    if (!isPlaying || tab !== 'solve') return;
    if (currentStep >= solutionMoves.length) {
      setIsPlaying(false);
      return;
    }
    if (activeAnim) return;

    const timer = window.setTimeout(() => {
      triggerNextStep();
    }, SPEED_CONFIG[speed].pauseMs);

    return () => window.clearTimeout(timer);
  }, [isPlaying, tab, currentStep, solutionMoves.length, activeAnim, speed, triggerNextStep]);

  const handleJumpToStep = (step: number) => {
    setIsPlaying(false);
    setActiveAnim(null);
    pendingActionRef.current = null;
    setCurrentStep(Math.max(0, Math.min(solutionMoves.length, step)));
  };

  // Determine the upcoming hint move for 3D arrow in solve mode
  const upcomingMove: Move | null =
    tab === 'solve' && !activeAnim && currentStep < solutionMoves.length
      ? solutionMoves[currentStep]
      : null;

  // Guard against stray animation if state changes via quick manual move
  const cube3dState = tab === 'solve' ? solveDisplayState : initialState;

  return (
    <>
      {showSplash && <SplashScreen onDone={() => setShowSplash(false)} />}
      <div className="app-shell">
      {/* Header */}
      <header className="app-header">
        <div className="brand">
          <img src="/icon.svg" alt="RubikLens" className="brand-icon" />
          <div>
            <h1>RubikLens</h1>
            <span className={`solver-status ${solverReady ? 'ready' : ''}`}>
              {solverReady ? (
                <>
                  <CheckCircle2 size={11} /> Bộ giải Kociemba sẵn sàng
                </>
              ) : (
                <>
                  <Loader2 size={11} className="spin" /> Đang nạp bảng giải...
                </>
              )}
            </span>
          </div>
        </div>

        <div className="header-actions">
          <button
            type="button"
            className="icon-pill-btn"
            title="Xáo trộn mẫu để thử nghiệm"
            onClick={handleScrambleDemo}
          >
            <Shuffle size={16} />
            <span>Trộn thử</span>
          </button>
          <button
            type="button"
            className="icon-pill-btn"
            title="Đưa khối về trạng thái đã giải"
            onClick={handleResetSolved}
          >
            <RotateCcw size={16} />
          </button>
        </div>
      </header>

      {/* Segmented Navigation */}
      <nav className="segmented-nav" aria-label="Chế độ">
        <button
          type="button"
          className={`seg-btn ${tab === 'scan' ? 'active' : ''}`}
          onClick={() => {
            setIsPlaying(false);
            setTab('scan');
          }}
        >
          <Camera size={16} />
          <span>Quét 6 mặt</span>
        </button>
        <button
          type="button"
          className={`seg-btn ${tab === 'edit' ? 'active' : ''}`}
          onClick={() => {
            setIsPlaying(false);
            setTab('edit');
          }}
        >
          <Palette size={16} />
          <span>Tô màu</span>
        </button>
        <button
          type="button"
          className={`seg-btn ${tab === 'solve' ? 'active' : ''}`}
          onClick={() => {
            if (solutionMoves.length > 0 || alreadySolved) {
              setTab('solve');
            } else {
              startSolveForState(initialState);
            }
          }}
        >
          <PlayCircle size={16} />
          <span>Hướng dẫn 3D</span>
        </button>
      </nav>

      {/* Main Content */}
      <main className="app-main">
        {tab === 'scan' && (
          <CameraScanner
            onComplete={handleScanComplete}
            onSwitchToManual={() => setTab('edit')}
          />
        )}

        {tab !== 'scan' && (
          <>
            {/* Top-most error or auto-fix notification so the user NEVER misses why it switched tabs */}
            {tab === 'edit' && (solveError || !validation.valid) && (
              <div className="alert-card alert-prominent">
                <AlertTriangle size={20} />
                <div style={{ flex: 1 }}>
                  <strong>{solveError ? 'Cần sửa lại ô màu bị quét lệch' : validation.errorVi}</strong>
                  <p>
                    {solveError
                      ? solveError
                      : validation.hintVi}
                  </p>
                </div>
              </div>
            )}

            {tab === 'solve' && autoFixNote && (
              <div className="autofix-banner">
                <Sparkles size={16} />
                <span>{autoFixNote}</span>
              </div>
            )}

            {/* Interactive 3D Cube Stage */}
            <section className={`stage-card ${tab === 'solve' ? 'stage-large' : ''}`}>
              <div className="stage-overlay-top">
                <span className="orientation-chip">
                  Giữ cố định: <strong>Trắng trên</strong> · <strong>Xanh lá trước</strong>
                </span>
                {tab === 'solve' ? (
                  <button
                    type="button"
                    className={`stage-reset-btn ${lockFrontView ? 'locked-pill' : ''}`}
                    onClick={() => setLockFrontView((v) => !v)}
                    title={lockFrontView ? 'Đang khóa cố định 1 mặt — bấm để xoay 360°' : 'Bấm để khóa cố định 1 mặt'}
                  >
                    {lockFrontView ? (
                      <>
                        <Lock size={14} /> Khóa 1 mặt
                      </>
                    ) : (
                      <>
                        <Unlock size={14} /> Xoay tự do
                      </>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="stage-reset-btn"
                    onClick={() => setResetCamSignal((n) => n + 1)}
                    title="Đặt lại góc nhìn 3D"
                  >
                    <Compass size={15} /> Góc chuẩn
                  </button>
                )}
              </div>

              <Cube3D
                state={cube3dState}
                activeAnimation={tab === 'solve' ? activeAnim : null}
                onAnimationEnd={handleAnimationEnd}
                hintMove={upcomingMove}
                focusFace={tab === 'edit' ? selectedFace : null}
                lockedFrontView={tab === 'solve' && lockFrontView}
                resetCameraSignal={resetCamSignal}
                height={tab === 'solve' ? 260 : 205}
              />

              <div className="stage-hint">
                {tab === 'solve' && lockFrontView
                  ? 'Đứng yên 1 mặt cố định · Chỉ cần gạt theo mũi tên'
                  : 'Kéo ngón tay để xoay xem khối 3D'}
              </div>
            </section>

            {/* Edit Mode Panel */}
            {tab === 'edit' && (
              <section className="edit-panel">
                <CubeNetEditor
                  state={initialState}
                  selectedFace={selectedFace}
                  badIndices={validation.badIndices}
                  onSelectFace={setSelectedFace}
                  onChangeSticker={handleStickerChange}
                />

                <button
                  type="button"
                  className="btn-primary btn-solve-cta"
                  disabled={!validation.valid || solving}
                  onClick={() => startSolveForState(initialState)}
                >
                  {solving ? (
                    <>
                      <Loader2 size={18} className="spin" /> Đang tìm lời giải tối ưu...
                    </>
                  ) : alreadySolved ? (
                    <>
                      <CheckCircle2 size={18} /> Khối Rubik đã giải sẵn!
                    </>
                  ) : (
                    <>
                      <Sparkles size={18} /> Giải Rubik & Xem hướng dẫn 3D
                    </>
                  )}
                </button>
              </section>
            )}

            {/* Solve Step-by-Step Panel */}
            {tab === 'solve' && (
              <section className="solve-panel">
                {solutionMoves.length === 0 && !alreadySolved ? (
                  <div className="empty-solve-card">
                    <p>Chưa có lời giải cho trạng thái hiện tại.</p>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={solving}
                      onClick={() => startSolveForState(initialState)}
                    >
                      <Sparkles size={18} /> Tìm lời giải ngay
                    </button>
                  </div>
                ) : (
                  <SolvePlayer
                    moves={solutionMoves}
                    currentStep={currentStep}
                    isPlaying={isPlaying}
                    isAnimating={Boolean(activeAnim)}
                    speed={speed}
                    solveTimeMs={solveTimeMs}
                    onPrev={triggerPrevStep}
                    onNext={triggerNextStep}
                    onTogglePlay={() => setIsPlaying((p) => !p)}
                    onReplayStep={triggerReplayStep}
                    onJumpToStep={handleJumpToStep}
                    onChangeSpeed={setSpeed}
                    onRestart={() => {
                      handleJumpToStep(0);
                      setResetCamSignal((n) => n + 1);
                    }}
                  />
                )}
              </section>
            )}
          </>
        )}
      </main>

      <footer className="app-footer">
        © 2026 <strong>quyendz123</strong> · RubikLens
      </footer>
    </div>
    </>
  );
}

// Keep applyMove referenced for future direct move testing if needed
export { applyMove };
