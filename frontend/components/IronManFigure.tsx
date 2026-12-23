'use client';

import { CSSProperties, useState } from 'react';

const WORDS = ['TSLA', 'CQR'];

/** 가슴에 박는 미니 아크 리액터 (사이트 상단 리액터와 같은 구조) */
function ChestReactor() {
  const pt = (r: number, a: number) =>
    `${(100 + r * Math.sin(a)).toFixed(2)} ${(100 - r * Math.cos(a)).toFixed(2)}`;
  return (
    <svg className="im-chest" viewBox="0 0 200 200" aria-hidden="true">
      <defs>
        <radialGradient id="cr-core" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="55%" stopColor="#e0faff" />
          <stop offset="100%" stopColor="#67e8f9" />
        </radialGradient>
        <linearGradient id="cr-metal" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#e4e4e7" />
          <stop offset="35%" stopColor="#71717a" />
          <stop offset="65%" stopColor="#3f3f46" />
          <stop offset="100%" stopColor="#a1a1aa" />
        </linearGradient>
        <radialGradient id="cr-halo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#67e8f9" stopOpacity="1" />
          <stop offset="60%" stopColor="#22d3ee" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="100" cy="100" r="94" fill="#070d10" stroke="url(#cr-metal)" strokeWidth="10" />
      <circle cx="100" cy="100" r="82" fill="none" stroke="#22d3ee" strokeOpacity="0.55" strokeWidth="2" />
      <circle cx="100" cy="100" r="76" fill="#04141b" />
      {Array.from({ length: 10 }).map((_, i) => {
        const rO = 70;
        const rI = 48;
        const a0 = ((i * 36 + 5) * Math.PI) / 180;
        const a1 = ((i * 36 + 31) * Math.PI) / 180;
        const d = `M ${pt(rO, a0)} A ${rO} ${rO} 0 0 1 ${pt(rO, a1)} L ${pt(rI, a1)} A ${rI} ${rI} 0 0 0 ${pt(rI, a0)} Z`;
        return (
          <g key={i}>
            <path d={d} fill="#1c2a30" stroke="url(#cr-metal)" strokeWidth="2" />
            <path d={d} fill="#e0faff" className="fx-rx-coil" style={{ '--i': i } as CSSProperties} />
          </g>
        );
      })}
      <circle cx="100" cy="100" r="44" fill="#031a24" stroke="#e0faff" strokeWidth="4" />
      <circle cx="100" cy="100" r="40" fill="url(#cr-halo)" className="fx-rx-halo" />
      <circle cx="100" cy="100" r="20" fill="url(#cr-core)" className="fx-rx-core" />
    </svg>
  );
}

/** 챗봇 캐릭터: 카툰 이미지(public/ironbot.png) + 가슴 리액터 + 얼굴 화면 글자 + CSS 모션 */
export default function IronManFigure() {
  const [w, setW] = useState(0);

  return (
    <span className="im-fig" aria-hidden="true">
      <span className="im-fig-body">
        <span className="im-stage">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/ironbot.png" alt="" draggable={false} />

          {/* 발 제트 / 손바닥 광원 */}
          <span className="im-glow im-glow-l" />
          <span className="im-glow im-glow-r" />
          <span className="im-glow im-hand-l" />
          <span className="im-glow im-hand-r" />

          {/* 얼굴 화면: 글자가 왼쪽 → 오른쪽으로 흐르고 TSLA / CQR 번갈아 표시 */}
          <span className="im-visor">
            <span
              key={w}
              className="im-visor-text"
              onAnimationIteration={() => setW((v) => (v + 1) % WORDS.length)}
              onAnimationEnd={() => setW((v) => (v + 1) % WORDS.length)}
            >
              {WORDS[w]}
            </span>
          </span>

          {/* 가슴 아크 리액터 */}
          <span className="im-chest-wrap">
            <ChestReactor />
          </span>
        </span>
      </span>
      <span className="im-shadow" />
    </span>
  );
}
