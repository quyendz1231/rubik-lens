import type { Face, Move } from '../core/cubeTypes';

interface FrontMoveDiagramProps {
  move: Move;
}

/**
 * Ultra-clear 2D Front-View diagram of the Rubik's cube held steady (White up, Green front).
 * Highlights the exact row/column/layer and draws a bold directional arrow from the viewer's perspective.
 */
export function FrontMoveDiagram({ move }: FrontMoveDiagramProps) {
  const face = move[0] as Face;
  const suffix = move.slice(1);
  const isPrime = suffix === "'";
  const isDouble = suffix === '2';

  const isCellActive = (r: number, c: number) => {
    if (face === 'U') return r === 0;
    if (face === 'D') return r === 2;
    if (face === 'L') return c === 0;
    if (face === 'R') return c === 2;
    if (face === 'F') return true;
    return false; // B is behind the front layer
  };

  // Straight arrows on the 64x64 grid
  const renderArrow = () => {
    const stroke = '#38bdf8';
    const glow = '#fde047';
    const color = isDouble ? glow : stroke;

    if (face === 'U') {
      // U = left (<-), U' = right (->)
      const goLeft = !isPrime;
      return goLeft ? (
        <g stroke={color} strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <line x1="50" y1="15" x2="15" y2="15" />
          <polyline points="23,9 14,15 23,21" />
        </g>
      ) : (
        <g stroke={color} strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <line x1="14" y1="15" x2="49" y2="15" />
          <polyline points="41,9 50,15 41,21" />
        </g>
      );
    }

    if (face === 'D') {
      // D = right (->), D' = left (<-)
      const goRight = !isPrime;
      return goRight ? (
        <g stroke={color} strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <line x1="14" y1="49" x2="49" y2="49" />
          <polyline points="41,43 50,49 41,55" />
        </g>
      ) : (
        <g stroke={color} strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <line x1="50" y1="49" x2="15" y2="49" />
          <polyline points="23,43 14,49 23,55" />
        </g>
      );
    }

    if (face === 'R') {
      // R = up (^), R' = down (v)
      const goUp = !isPrime;
      return goUp ? (
        <g stroke={color} strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <line x1="49" y1="50" x2="49" y2="15" />
          <polyline points="43,23 49,14 55,23" />
        </g>
      ) : (
        <g stroke={color} strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <line x1="49" y1="14" x2="49" y2="49" />
          <polyline points="43,41 49,50 55,41" />
        </g>
      );
    }

    if (face === 'L') {
      // L = down (v), L' = up (^)
      const goDown = !isPrime;
      return goDown ? (
        <g stroke={color} strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <line x1="15" y1="14" x2="15" y2="49" />
          <polyline points="9,41 15,50 21,41" />
        </g>
      ) : (
        <g stroke={color} strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <line x1="15" y1="50" x2="15" y2="15" />
          <polyline points="9,23 15,14 21,23" />
        </g>
      );
    }

    if (face === 'F') {
      // F = clockwise (right), F' = counter-clockwise (left)
      return !isPrime ? (
        <g stroke={color} strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M 18 24 A 16 16 0 1 1 22 44" />
          <polyline points="17,36 22,45 31,42" />
        </g>
      ) : (
        <g stroke={color} strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M 46 24 A 16 16 0 1 0 42 44" />
          <polyline points="47,36 42,45 33,42" />
        </g>
      );
    }

    // B: Back slice behind front face -> top edge goes left for B, right for B'
    const goLeft = !isPrime;
    return (
      <g stroke={color} strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" fill="none">
        {goLeft ? (
          <>
            <path d="M 52 10 Q 32 2 14 10" />
            <polyline points="22,5 13,10 21,16" />
          </>
        ) : (
          <>
            <path d="M 12 10 Q 32 2 50 10" />
            <polyline points="42,5 51,10 43,16" />
          </>
        )}
      </g>
    );
  };

  return (
    <div className="front-diagram-box" aria-hidden="true">
      <svg viewBox="0 0 64 64" width="80" height="80">
        {/* Back layer glow outline for B moves */}
        {face === 'B' && (
          <rect
            x="4"
            y="4"
            width="56"
            height="56"
            rx="10"
            fill="none"
            stroke="#38bdf8"
            strokeWidth="2.5"
            strokeDasharray="5 3"
          />
        )}

        {/* 3x3 steady front face grid */}
        {[0, 1, 2].map((r) =>
          [0, 1, 2].map((c) => {
            const active = isCellActive(r, c);
            return (
              <rect
                key={`${r}-${c}`}
                x={8 + c * 17}
                y={8 + r * 17}
                width="14"
                height="14"
                rx="3.5"
                fill={
                  active
                    ? isDouble
                      ? 'rgba(250, 204, 21, 0.34)'
                      : 'rgba(56, 189, 248, 0.32)'
                    : 'rgba(148, 163, 184, 0.14)'
                }
                stroke={
                  active
                    ? isDouble
                      ? '#fde047'
                      : '#38bdf8'
                    : 'rgba(148, 163, 184, 0.28)'
                }
                strokeWidth={active ? '1.6' : '1'}
              />
            );
          }),
        )}

        {/* Bold directional arrow overlay */}
        {renderArrow()}

        {/* x2 badge for 180-degree turns */}
        {isDouble && (
          <g>
            <rect x="38" y="42" width="22" height="17" rx="6" fill="#facc15" />
            <text
              x="49"
              y="54"
              textAnchor="middle"
              fontSize="11"
              fontWeight="800"
              fill="#0f172a"
            >
              ×2
            </text>
          </g>
        )}
      </svg>
      <span className="front-diagram-code">{move}</span>
    </div>
  );
}
