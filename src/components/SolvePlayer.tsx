import { useEffect, useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
  CheckCircle2,
  Repeat,
} from 'lucide-react';
import { describeMove, FACE_META, type Move } from '../core/cubeTypes';

export type PlaySpeed = 'slow' | 'normal' | 'fast';

interface SolvePlayerProps {
  moves: Move[];
  currentStep: number; // 0..moves.length (number of moves already applied)
  isPlaying: boolean;
  isAnimating: boolean;
  speed: PlaySpeed;
  solveTimeMs: number | null;
  onPrev: () => void;
  onNext: () => void;
  onTogglePlay: () => void;
  onReplayStep: () => void;
  onJumpToStep: (step: number) => void;
  onChangeSpeed: (speed: PlaySpeed) => void;
  onRestart: () => void;
}

export function SolvePlayer({
  moves,
  currentStep,
  isPlaying,
  isAnimating,
  speed,
  solveTimeMs,
  onPrev,
  onNext,
  onTogglePlay,
  onReplayStep,
  onJumpToStep,
  onChangeSpeed,
  onRestart,
}: SolvePlayerProps) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const total = moves.length;
  const isFinished = currentStep >= total;
  const upcomingMove = !isFinished ? moves[currentStep] : null;
  const guide = upcomingMove ? describeMove(upcomingMove) : null;

  // Auto-scroll active move chip into view
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const activeEl = strip.querySelector<HTMLElement>('.move-chip.current');
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [currentStep]);

  const progressPct = total === 0 ? 100 : Math.round((currentStep / total) * 100);

  return (
    <div className="solve-player">
      {/* Progress bar & stats */}
      <div className="solve-progress-row">
        <span className="solve-step-badge">
          {isFinished ? (
            <>
              <CheckCircle2 size={15} /> Đã hoàn thành ({total}/{total})
            </>
          ) : (
            <>
              Bước <strong>{currentStep + 1}</strong> / {total}
            </>
          )}
        </span>
        {solveTimeMs !== null && (
          <span className="solve-time-tag">Tìm ra trong {solveTimeMs}ms</span>
        )}
      </div>

      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${progressPct}%` }} />
      </div>

      {/* Main instruction banner */}
      {isFinished ? (
        <div className="done-banner">
          <div className="done-emoji">🎉</div>
          <div>
            <strong>Khối Rubik đã hoàn chỉnh!</strong>
            <p>Bạn có thể bấm Quay lại để xem lại bất kỳ bước nào hoặc quét khối mới.</p>
          </div>
        </div>
      ) : guide ? (
        <div className="move-instruction-card">
          <div
            className="move-notation-badge"
            style={{
              backgroundColor: FACE_META[guide.face].hex,
              color: FACE_META[guide.face].textHex,
            }}
          >
            {guide.move}
          </div>
          <div className="move-instruction-body">
            <div className="move-instruction-title">{guide.titleVi}</div>
            <div className="move-instruction-detail">{guide.detailVi}</div>
          </div>
          <button
            type="button"
            className="replay-icon-btn"
            title="Xem lại hiệu ứng bước này"
            disabled={isAnimating}
            onClick={onReplayStep}
          >
            <Repeat size={17} />
          </button>
        </div>
      ) : null}

      {/* Horizontal scrollable move sequence */}
      <div className="move-strip" ref={stripRef}>
        {moves.map((m, idx) => {
          const isDone = idx < currentStep;
          const isCurrent = idx === currentStep;
          return (
            <button
              key={`${m}-${idx}`}
              type="button"
              className={`move-chip ${isDone ? 'done' : ''} ${isCurrent ? 'current' : ''}`}
              onClick={() => onJumpToStep(idx)}
            >
              <span className="move-chip-num">{idx + 1}</span>
              <span>{m}</span>
            </button>
          );
        })}
      </div>

      {/* Primary playback controls (one-handed iPhone ergonomics) */}
      <div className="player-controls">
        <button
          type="button"
          className="ctrl-btn"
          disabled={currentStep === 0 || isAnimating}
          onClick={onPrev}
          aria-label="Bước trước"
        >
          <ChevronLeft size={22} />
          <span>Lùi</span>
        </button>

        <button
          type="button"
          className="ctrl-btn ctrl-play"
          disabled={total === 0}
          onClick={isFinished ? onRestart : onTogglePlay}
        >
          {isFinished ? (
            <>
              <RotateCcw size={20} />
              <span>Xem lại từ đầu</span>
            </>
          ) : isPlaying ? (
            <>
              <Pause size={20} />
              <span>Tạm dừng</span>
            </>
          ) : (
            <>
              <Play size={20} />
              <span>Tự chạy</span>
            </>
          )}
        </button>

        <button
          type="button"
          className="ctrl-btn ctrl-next"
          disabled={isFinished || isAnimating}
          onClick={onNext}
          aria-label="Bước tiếp theo"
        >
          <span>Tiếp</span>
          <ChevronRight size={22} />
        </button>
      </div>

      {/* Speed selector */}
      <div className="speed-row">
        <span className="speed-label">Tốc độ xoay 3D:</span>
        <div className="speed-pills">
          {([
            ['slow', 'Chậm'],
            ['normal', 'Vừa'],
            ['fast', 'Nhanh'],
          ] as [PlaySpeed, string][]).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`speed-pill ${speed === key ? 'active' : ''}`}
              onClick={() => onChangeSpeed(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
