'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { GUIDE_ITEMS } from '@/lib/calcGuideData';
import './calcguide.css';

// 위쪽 흐름도에 표시할 계산 순서: [id, 이름, 보조 설명]
const STEPS: [string, string, string][] = [
  ['sales', '판매수량', 'BMS 판매'],
  ['stock', '현재고', 'BMS 재고'],
  ['oos', '품절일수', '통계지원'],
  ['daily', '일 평균', '÷ 판매일수'],
  ['remain', '잔여기간 판매', '일평균×가중일'],
  ['left', '남는 재고', '현재고−잔여'],
  ['next', '다음 시즌 판매', '×성장계수'],
  ['order', '발주수량', '패킹 올림'],
];

const EXTRA: [string, string][] = [
  ['flow', '📋 전체 순서 요약'],
  ['check', '⚠️ 확인필요 표시'],
  ['setting', '⚙️ 시즌·발주대상'],
];

export default function CalcGuideButton() {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState('sales');

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!mounted) return null;

  const item = GUIDE_ITEMS.find((d) => d.id === sel) ?? GUIDE_ITEMS[0];

  return createPortal(
    <>
      <button className="cg-btn" onClick={() => setOpen(true)}>
        🧮 발주 계산 방식
      </button>

      {open && (
        <div className="cg-ov" onClick={() => setOpen(false)}>
          <div
            className="cg-md"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="발주 계산 방식"
          >
            <div className="cg-mh">
              <h2>
                🧮 발주 계산 방식
                <small>단계를 눌러 어떤 값을 어디서 가져오는지 확인하세요</small>
              </h2>
              <button className="cg-x" onClick={() => setOpen(false)} aria-label="닫기">
                ✕
              </button>
            </div>

            <div className="cg-mb">
              <div className="cg-flow">
                {STEPS.map(([id, name, sub], i) => (
                  <span key={id} style={{ display: 'contents' }}>
                    <button
                      className={'cg-node' + (sel === id ? ' on' : '')}
                      onClick={() => setSel(id)}
                    >
                      {i + 1}. {name}
                      <small>{sub}</small>
                    </button>
                    {i < STEPS.length - 1 && <span className="cg-arr">→</span>}
                  </span>
                ))}
                <span className="cg-gap" />
                <button
                  className={'cg-node side' + (sel === 'inbound' ? ' on' : '')}
                  onClick={() => setSel('inbound')}
                >
                  ＋ 중간입고
                  <small>남는 재고에 반영</small>
                </button>
              </div>
              <div className="cg-flow" style={{ paddingTop: 0 }}>
                {EXTRA.map(([id, name]) => (
                  <button
                    key={id}
                    className={'cg-node mini' + (sel === id ? ' on' : '')}
                    onClick={() => setSel(id)}
                  >
                    {name}
                  </button>
                ))}
              </div>

              <div className="cg-detail">
                <h3>
                  <span className="cg-cat">{item.cat}</span>
                  {item.q}
                </h3>
                <div className="cg-a" dangerouslySetInnerHTML={{ __html: item.a }} />
              </div>
            </div>
          </div>
        </div>
      )}
    </>,
    document.body
  );
}
