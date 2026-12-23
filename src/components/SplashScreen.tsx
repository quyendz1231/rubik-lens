import { useEffect, useState } from 'react';
import { Crown } from 'lucide-react';

interface SplashScreenProps {
  onDone: () => void;
}

export function SplashScreen({ onDone }: SplashScreenProps) {
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    const fadeTimer = window.setTimeout(() => setExiting(true), 2050);
    const doneTimer = window.setTimeout(() => onDone(), 2480);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onDone]);

  const handleSkip = () => {
    if (exiting) return;
    setExiting(true);
    window.setTimeout(() => onDone(), 320);
  };

  return (
    <div
      className={`splash-overlay ${exiting ? 'exiting' : ''}`}
      onClick={handleSkip}
      role="presentation"
    >
      <div className="splash-ambient" />

      <div className="splash-content">
        <div className="splash-logo-ring">
          <img src="/icon.svg" alt="RubikLens" className="splash-logo" />
        </div>

        <h1 className="splash-title">RubikLens</h1>
        <p className="splash-subtitle">3D Cube Solver &amp; Camera Scanner</p>

        <div className="splash-vip-card">
          <div className="splash-vip-badge">
            <Crown size={14} />
            <span>OFFICIAL EDITION</span>
          </div>
          <div className="splash-author">
            Bản quyền tác giả <strong>quyendz123</strong>
          </div>
          <div className="splash-rights">© 2026 quyendz123 · All Rights Reserved</div>
        </div>

        <div className="splash-loader-track">
          <div className="splash-loader-bar" />
        </div>
        <span className="splash-tap-hint">Chạm bất kỳ để vào ngay</span>
      </div>
    </div>
  );
}
