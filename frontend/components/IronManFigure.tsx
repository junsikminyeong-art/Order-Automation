'use client';

/** 챗봇 버튼 아이콘: 돋보기 (고정, 움직임 없음) */
export default function IronManFigure() {
  return (
    <span className="im-fig" aria-hidden="true">
      <svg viewBox="0 0 64 64" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="mg-rim" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#67e8f9" />
            <stop offset="1" stopColor="#0891b2" />
          </linearGradient>
          <radialGradient id="mg-lens" cx="0.35" cy="0.3" r="0.8">
            <stop offset="0" stopColor="#ffffff" stopOpacity="0.55" />
            <stop offset="1" stopColor="#22d3ee" stopOpacity="0.12" />
          </radialGradient>
        </defs>
        <line x1="40" y1="40" x2="57" y2="57" stroke="#0e7490" strokeWidth="9" strokeLinecap="round" />
        <line x1="40" y1="40" x2="57" y2="57" stroke="#22d3ee" strokeWidth="5" strokeLinecap="round" />
        <circle cx="26" cy="26" r="19" fill="url(#mg-lens)" stroke="url(#mg-rim)" strokeWidth="6" />
        <path d="M15 22 A12 12 0 0 1 24 14" fill="none" stroke="#fff" strokeOpacity="0.85" strokeWidth="3" strokeLinecap="round" />
      </svg>
    </span>
  );
}
