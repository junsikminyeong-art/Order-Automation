'use client';

import { FormEvent, ReactElement, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import IronManFigure from './IronManFigure';
import { answer, answerFor, Chip, START_CHIPS, Topic } from './chatEngine';
import './ironchat.css';
import './ironfig.css';

interface Msg {
  from: 'bot' | 'me';
  text: string;
  chips?: Chip[];
  chipsTitle?: string;
  home?: boolean;
}

const GREETING: Msg = {
  from: 'bot',
  text: [
    '👋 안녕하세요, 발주 도우미 챗봇이에요!',
    '',
    '처음이어도 괜찮아요. 이 순서대로만 하면 돼요.',
    '① 방식 선택 (BMS 또는 엑셀)',
    '② 발주양식 올리기',
    '③ 중간 입고내역 확인',
    '④ MODEL CONFIGURATION 확인',
    '⑤ 계산 버튼 누르기',
    '⑥ 결과 확인 후 엑셀 다운로드',
    '',
    '💡 궁금한 건 아래 추천 질문을 누르거나, 직접 입력해서 물어보세요.',
    '💡 "필요수량 50, 패킹 18이면?" 처럼 숫자를 넣으면 직접 계산도 해드려요.',
  ].join('\n'),
  chips: START_CHIPS,
  chipsTitle: '💬 추천 질문',
  home: true,
};

const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩';

/** 답변 텍스트를 제목/단계/목록/주의 박스로 보기 좋게 변환 */
function RichText({ text }: { text: string }) {
  const out: ReactElement[] = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (!line) {
      out.push(<div key={i} className="im-gap" />);
      return;
    }
    const title = line.match(/^【(.+)】$/);
    if (title) {
      out.push(
        <div key={i} className="im-h">
          {title[1]}
        </div>
      );
      return;
    }
    if (line.startsWith('■')) {
      out.push(
        <div key={i} className="im-sub">
          {line.replace(/^■\s*/, '')}
        </div>
      );
      return;
    }
    const ci = CIRCLED.indexOf(line[0]);
    if (ci >= 0) {
      out.push(
        <div key={i} className="im-step">
          <span className="im-num">{ci + 1}</span>
          <span>{line.slice(1).trim()}</span>
        </div>
      );
      return;
    }
    if (/^[•·]\s/.test(line)) {
      out.push(
        <div key={i} className="im-li">
          <span className="im-bullet">▸</span>
          <span>{line.replace(/^[•·]\s*/, '')}</span>
        </div>
      );
      return;
    }
    if (line.startsWith('⚠️') || line.startsWith('❗')) {
      out.push(
        <div key={i} className="im-box warn">
          {line}
        </div>
      );
      return;
    }
    if (line.startsWith('💡') || line.startsWith('📌')) {
      out.push(
        <div key={i} className="im-box tip">
          {line}
        </div>
      );
      return;
    }
    // 일반 문단: 문장 끝("다." "요.")에서 줄바꿈
    line.split(/(?<=[다요]\.)\s+/).forEach((s, j) => {
      out.push(
        <div key={`${i}-${j}`} className="im-p">
          {s}
        </div>
      );
    });
  });
  return <>{out}</>;
}

export default function IronChatbot() {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([GREETING]);
  const [input, setInput] = useState('');
  const [typing, setTyping] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastTopic = useRef<Topic | null>(null); // 직전에 설명한 주제 (후속 질문용)
  const lastText = useRef(''); // 직전 답변 본문 (그 안의 표현을 되물을 때 사용)

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs, typing, open]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const send = (shown: string, make: () => ReturnType<typeof answer>) => {
    if (typing) return;
    setMsgs((m) => [...m, { from: 'me', text: shown }]);
    setInput('');
    setTyping(true);
    const res = make();
    setTimeout(() => {
      if (res.topic) lastTopic.current = res.topic;
      lastText.current = res.text;
      setMsgs((m) => [
        ...m,
        { from: 'bot', text: res.text, chips: res.chips, chipsTitle: '👉 이어서 물어보세요' },
      ]);
      setTyping(false);
    }, 380);
  };

  const ask = (text: string) => {
    const t = text.trim();
    if (!t) return;
    send(t, () => answer(t, lastTopic.current, lastText.current));
  };

  const goHome = () => {
    if (typing) return;
    lastTopic.current = null;
    lastText.current = '';
    setMsgs((m) => [
      ...m,
      { from: 'bot', text: '처음으로 돌아왔어요. 궁금한 걸 골라 주세요.', chips: START_CHIPS, chipsTitle: '💬 추천 질문', home: true },
    ]);
  };

  const clickChip = (c: Chip) => {
    if (c.cid && c.facet) send(c.label, () => answerFor(c.cid!, c.facet!));
    else ask(c.label);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    ask(input);
  };

  if (!mounted) return null;

  return createPortal(
    <div className="im-root">
      {open && (
        <div className="im-panel" role="dialog" aria-label="발주 도우미 챗봇">
          <div className="im-head">
            <div className="im-head-title">
              <span className="im-dot" />
              <span>발주 도우미</span>
            </div>
            <button className="im-close" onClick={() => setOpen(false)} aria-label="닫기">
              ✕
            </button>
          </div>

          <div className="im-body-scroll" ref={bodyRef}>
            {msgs.map((m, i) => (
              <div key={i} className={`im-row ${m.from}`}>
                <div className={`im-bubble ${m.from}`}>
                  {m.from === 'bot' ? <RichText text={m.text} /> : m.text}
                </div>
                {m.chips && i === msgs.length - 1 && !typing && (
                  <div className="im-chips">
                    {m.chipsTitle && <div className="im-chips-title">{m.chipsTitle}</div>}
                    {m.chips.map((c) => (
                      <button key={c.label + (c.facet ?? '')} className="im-chip" onClick={() => clickChip(c)}>
                        {c.label}
                      </button>
                    ))}
                    {!m.home && (
                      <button className="im-chip im-chip-home" onClick={goHome}>
                        🏠 처음으로
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
            {typing && (
              <div className="im-row bot">
                <div className="im-bubble bot im-typing">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            )}
          </div>

          <form className="im-form" onSubmit={onSubmit}>
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="궁금한 걸 물어보세요 (예: 중간 입고내역이 뭐야?)"
              maxLength={200}
            />
            <button type="submit" disabled={!input.trim() || typing}>
              전송
            </button>
          </form>
        </div>
      )}

      <button
        className={`im-fab ${open ? 'is-open' : ''}`}
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? '챗봇 닫기' : '발주 도우미 챗봇 열기'}
      >
        {!open && <span className="im-tip">궁금한 거 물어보세요!</span>}
        <IronManFigure />
      </button>
    </div>,
    document.body
  );
}
