'use client';

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  startTransition,
} from 'react';
import * as XLSX from 'xlsx';
import { readAoa } from '@/lib/excel';
import { parseInbound } from '@/lib/inbound';
import {
  detectModelFromFileName,
  parseOrderForm,
  parseSales,
  parseStats,
  parseStock,
} from '@/lib/parse';
import {
  InboundMap,
  Period,
  calculateModel,
  dayToISO,
  defaultSetting,
  parseISO,
  targetFor,
  validSeason,
} from '@/lib/calculate';
import { exportWorkbook } from '@/lib/export';
import {
  fetchSales,
  fetchStats,
  pruneSales,
} from '@/lib/bmsApi';
import {
  CellResult,
  InboundFile,
  ModelResult,
  ModelSetting,
  OrderForm,
  StatEntry,
} from '@/types';
import IronChatbot from '@/components/IronChatbot';
import FeedbackButton from '@/components/FeedbackButton';
import CalcGuideButton from '@/components/CalcGuideButton';

interface SalesFile {
  name: string;
  model: string;
  start: string;
  end: string;
  aoa: any[][];
}
interface NamedAoa {
  name: string;
  aoa: any[][];
}
interface AlertInfo {
  title: string;
  lines: string[];
  items?: string[];
  example?: string;
  focusIdx?: number;
}
type Mode = 'api' | 'excel';

const pad = (n: number) => String(n).padStart(2, '0');
const fmtDate = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => fmtDate(new Date());
const yesterdayStr = () => {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return fmtDate(d);
};
const diffDays = (a: string, b: string) =>
  Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

const addDaysStr = (s: string, n: number) => {
  const d = new Date(`${s}T00:00:00`);
  d.setDate(d.getDate() + n);
  return fmtDate(d);
};

/** 품절이력 조회 기본 기간: 판매 시작 60일 전 ~ 판매 종료 (최대 365일) */
const OOS_LEAD_DAYS = 60;
const autoOosPeriod = (p: { start: string; end: string }) => {
  if (!p.start || !p.end) return { start: '', end: '' };
  let start = addDaysStr(p.start, -OOS_LEAD_DAYS);
  const minStart = addDaysStr(p.end, -365);
  if (start < minStart) start = minStart;
  return { start, end: p.end };
};

type OosPeriod = { start: string; end: string; manual: boolean };

const nextPaint = () => new Promise<void>((r) => setTimeout(r, 40));

const normalizeModel = (v: string) => {
  const s = v.trim().toUpperCase();
  const parts = s.split('-');
  if (parts.length >= 2 && parts[0] === 'CQ') return parts[1];
  return s;
};

const defaultPeriod = (fileName: string) => {
  const m = fileName.match(/(20\d{2})(\d{2})(\d{2})/);
  const end = m ? `${m[1]}-${m[2]}-${m[3]}` : todayStr();
  // 시작일은 임의 기본값 없이 비워 두고 직접 입력하게 한다
  return { start: '', end };
};

/* ---------- 발주양식 템플릿 ---------- */

const TEMPLATE_SIZES = [
  '28W/30L', '30W/30L', '30W/32L', '32W/30L', '32W/32L', '32W/34L',
  '34W/30L', '34W/32L', '34W/34L', '36W/30L', '36W/32L', '36W/34L',
  '36W/36L', '38W/30L', '38W/32L', '38W/34L', '38W/36L', '40W/30L',
  '40W/32L', '40W/34L', '42W/30L', '42W/32L',
];
const TEMPLATE_CODES = ['CQ-TXP441-ZZBLK', 'CQ-TXP441-ZZCHC', 'CQ-TXP441-ZZNVY'];

function downloadTemplate() {
  const aoa: any[][] = [
    ['Color', ...TEMPLATE_SIZES],
    ...TEMPLATE_CODES.map((c) => [c]),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 22 }, ...TEMPLATE_SIZES.map(() => ({ wch: 9 }))];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  XLSX.writeFile(wb, '발주양식.xlsx');
}

/* ---------- 스타일 ---------- */

const CYAN = '#22d3ee';
const GOLD = '#a5f3fc';
const RED = '#ef4444';

const panel =
  'fx-panel relative rounded-xl border border-cyan-500/30 bg-[#04202b]/80 shadow-[0_0_18px_rgba(34,211,238,0.14),inset_0_0_28px_rgba(34,211,238,0.07)]';

const inputCls =
  'rounded-md border border-cyan-500/30 bg-slate-950/80 px-2 py-1 text-sm text-cyan-100 outline-none focus:border-cyan-500 [color-scheme:dark]';

const bgStyle: React.CSSProperties = {
  backgroundColor: '#01111a',
  backgroundImage: `
    radial-gradient(circle at 50% 12%, rgba(34,211,238,0.20), transparent 55%),
    radial-gradient(ellipse at 10% 100%, rgba(8,145,178,0.18), transparent 50%),
    radial-gradient(ellipse at 90% 100%, rgba(34,211,238,0.10), transparent 50%),
    radial-gradient(ellipse at 50% 40%, transparent 30%, rgba(1,17,26,0.92) 100%),
    repeating-linear-gradient(0deg, rgba(34,211,238,0.055) 0px, rgba(34,211,238,0.055) 1px, transparent 1px, transparent 4px),
    linear-gradient(rgba(34,211,238,0.04) 1px, transparent 1px),
    linear-gradient(90deg, rgba(34,211,238,0.04) 1px, transparent 1px)`,
  backgroundSize:
    '100% 100%, 100% 100%, 100% 100%, 100% 100%, 100% 4px, 48px 48px, 48px 48px',
  willChange: 'transform',
  transform: 'translateZ(0)',
};

/* ---------- 공용 UI ---------- */

const Corners = memo(function Corners({
  color = 'border-cyan-500',
}: {
  color?: string;
}) {
  const c = `pointer-events-none absolute h-3 w-3 ${color}`;
  return (
    <>
      <span className={`${c} -left-px -top-px border-l-2 border-t-2`} />
      <span className={`${c} -right-px -top-px border-r-2 border-t-2`} />
      <span className={`${c} -bottom-px -left-px border-b-2 border-l-2`} />
      <span className={`${c} -bottom-px -right-px border-b-2 border-r-2`} />
    </>
  );
});

function HudAlert({
  info,
  onClose,
}: {
  info: AlertInfo;
  onClose: () => void;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    btnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-md rounded-xl border border-red-400/60 bg-zinc-950 p-6 shadow-[0_0_30px_rgba(239,68,68,0.45),inset_0_0_25px_rgba(239,68,68,0.08)]"
        onClick={(e) => e.stopPropagation()}
      >
        <Corners color="border-amber-300" />
        <div className="mb-4 flex items-center justify-between font-mono text-[11px] tracking-[0.3em]">
          <span className="text-amber-400">▌SYSTEM ALERT</span>
          <span className="text-red-400">● WARNING</span>
        </div>
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 border-red-400 text-2xl text-red-300 shadow-[0_0_16px_rgba(239,68,68,0.8)]">
            !
          </div>
          <h3
            className="text-lg font-extrabold tracking-wide"
            style={{ color: '#fca5a5', textShadow: `0 0 10px ${RED}` }}
          >
            {info.title}
          </h3>
        </div>
        <div className="space-y-1 text-sm text-amber-100/85">
          {info.lines.map((l, i) => (
            <p key={i}>{l}</p>
          ))}
        </div>
        {info.items && info.items.length > 0 && (
          <ul className="mt-3 space-y-1 rounded-md border border-red-500/20 bg-zinc-900/80 p-3 font-mono text-xs text-amber-200">
            {info.items.map((n, i) => (
              <li key={i} className="flex gap-2">
                <span className="text-amber-400">▸</span>
                <span className="break-all">{n}</span>
              </li>
            ))}
          </ul>
        )}
        {info.example && (
          <div className="mt-3 rounded-md border border-amber-400/40 bg-amber-400/10 px-3 py-2 font-mono text-xs text-amber-300">
            {info.example}
          </div>
        )}
        <button
          ref={btnRef}
          onClick={onClose}
          className="mt-5 w-full rounded-lg border-2 border-red-400 bg-gradient-to-r from-red-600 to-amber-500 py-2.5 font-extrabold tracking-[0.3em] text-white shadow-[0_0_18px_rgba(239,68,68,0.6)] transition hover:shadow-[0_0_28px_rgba(251,191,36,0.8)]"
        >
          확인
        </button>
        <p className="mt-2 text-center font-mono text-[10px] text-zinc-500">
          ENTER / ESC / 바깥 영역 클릭으로 닫기
        </p>
      </div>
    </div>
  );
}

function Hint({
  children,
  action,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-1.5 mt-6 flex flex-wrap items-center gap-3">
      <p className="font-mono text-[11px] leading-snug tracking-wide text-cyan-300/60">
        <span className="mr-1 text-cyan-400">▸</span>
        {children}
      </p>
      {action}
    </div>
  );
}

/** 숫자 카운트업: DOM 텍스트만 직접 갱신 (React 리렌더 없음, 0.6초 후 종료) */
function CountUp({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const prev = useRef(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = prev.current;
    const to = value;
    prev.current = to;
    const reduce =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || from === to) {
      el.textContent = to.toLocaleString();
      return;
    }
    const t0 = performance.now();
    const dur = 600;
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(from + (to - from) * eased).toLocaleString();
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <span ref={ref}>{value.toLocaleString()}</span>;
}

function DropZone({
  title,
  icon,
  text,
  multiple,
  done,
  onFiles,
  children,
}: {
  title: string;
  icon: string;
  text: string;
  multiple?: boolean;
  done?: boolean;
  onFiles: (files: File[]) => void;
  children?: React.ReactNode;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [flash, setFlash] = useState(false);
  const wasDone = useRef(!!done);
  useEffect(() => {
    // 업로드 완료 순간에만 1회 효과 (약 0.9초 후 자동 해제)
    if (done && !wasDone.current) {
      setFlash(true);
      const t = setTimeout(() => setFlash(false), 1000);
      wasDone.current = true;
      return () => clearTimeout(t);
    }
    wasDone.current = !!done;
  }, [done]);
  return (
    <div>
      <div
        onClick={() => ref.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          if (!over) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          onFiles(Array.from(e.dataTransfer.files));
        }}
        className={`${panel} fx-drop${over ? ' fx-drag' : ''}${flash ? ' fx-flash' : ''} cursor-pointer border-dashed px-4 py-7 text-center transition-colors ${
          over
            ? 'border-cyan-500 bg-cyan-500/10'
            : done
            ? '!border-emerald-400/60 !shadow-[0_0_14px_rgba(52,211,153,0.25)]'
            : 'hover:border-cyan-500/70'
        }`}
      >
        <Corners />
        <div className="flex items-center justify-center gap-2 text-base font-bold tracking-wide text-cyan-100">
          <span>{icon}</span>
          <span>{title}</span>
          {done && (
            <span className="rounded border border-cyan-400/60 bg-cyan-400/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-cyan-300">
              ONLINE
            </span>
          )}
        </div>
        <div className="my-3 flex justify-center">
          <div
            className={`${flash ? 'fx-pop ' : ''}flex h-12 w-12 items-center justify-center rounded-full border-2 text-xl ${
              done
                ? 'border-emerald-400 text-emerald-300 shadow-[0_0_10px_rgba(52,211,153,0.6)]'
                : 'border-cyan-500 text-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.5)]'
            }`}
          >
            {done ? '✓' : '⬆'}
          </div>
        </div>
        <div className="text-sm text-cyan-100/70">{text}</div>
        <input
          ref={ref}
          type="file"
          accept=".xlsx,.xls"
          multiple={multiple}
          className="hidden"
          onChange={(e) => {
            onFiles(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
      </div>
      {children}
    </div>
  );
}

function FileChip({
  name,
  onRemove,
  extra,
  id,
  warn,
}: {
  name: string;
  onRemove: () => void;
  extra?: React.ReactNode;
  id?: string;
  warn?: boolean;
}) {
  return (
    <div
      id={id}
      className={`mt-2 flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 font-mono text-xs text-cyan-100 ${
        warn
          ? 'border-cyan-500/70 bg-cyan-500/10 shadow-[0_0_12px_rgba(34,211,238,0.5)]'
          : 'border-cyan-500/20 bg-slate-950/80'
      }`}
    >
      <span className="text-cyan-400">●</span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {extra}
      <button
        onClick={onRemove}
        className="rounded border border-red-500/40 px-2 py-0.5 text-[11px] font-semibold text-red-400 transition hover:bg-red-500/20"
      >
        삭제
      </button>
    </div>
  );
}

/* ---------- 모델 설정 카드 ---------- */

const ModelCard = memo(function ModelCard({
  model,
  s,
  sizes,
  onPatch,
  onPack,
  onAllPack,
}: {
  model: string;
  s: ModelSetting;
  sizes: string[];
  onPatch: (m: string, patch: Partial<ModelSetting>) => void;
  onPack: (m: string, size: string, v: number) => void;
  onAllPack: (m: string, v: number) => void;
}) {
  return (
    <div className={`${panel} p-4`}>
      <Corners />
      <div
        className="mb-3 inline-block rounded border border-cyan-400/60 bg-cyan-500/10 px-3 py-1 font-mono text-sm font-bold tracking-widest"
        style={{ color: '#a5f3fc', textShadow: `0 0 8px ${CYAN}` }}
      >
        {model}
      </div>
      <div className="grid gap-3 text-sm sm:grid-cols-2">
        <label className="flex items-center gap-2">
          <span className="w-24 text-cyan-300/70">시즌(월)</span>
          <input
            type="number"
            min={1}
            max={12}
            value={s.seasonStart || ''}
            onChange={(e) =>
              onPatch(model, { seasonStart: Number(e.target.value) })
            }
            className={`${inputCls} w-16`}
          />
          ~
          <input
            type="number"
            min={1}
            max={12}
            value={s.seasonEnd || ''}
            onChange={(e) =>
              onPatch(model, { seasonEnd: Number(e.target.value) })
            }
            className={`${inputCls} w-16`}
          />
        </label>
        <label className="flex items-center gap-2">
          <span className="w-24 text-cyan-300/70">발주 대상</span>
          <input
            type="month"
            value={s.targetStart}
            onChange={(e) => onPatch(model, { targetStart: e.target.value })}
            className={inputCls}
          />
          ~
          <input
            type="month"
            value={s.targetEnd}
            onChange={(e) => onPatch(model, { targetEnd: e.target.value })}
            className={inputCls}
          />
        </label>
      </div>

      <div className="mt-4">
        <div className="mb-2 flex items-center gap-3">
          <span className="text-sm text-cyan-300/70">패킹단위 (사이즈별)</span>
          <label className="flex items-center gap-1 font-mono text-[11px] text-cyan-300/60">
            일괄
            <input
              type="number"
              placeholder="값"
              onChange={(e) => {
                const v = Number(e.target.value);
                if (v > 0) onAllPack(model, v);
              }}
              className={`${inputCls} w-16 text-center`}
            />
          </label>
        </div>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-8">
          {sizes.map((size) => (
            <label
              key={size}
              className="flex flex-col items-center font-mono text-[10px] text-cyan-300/60"
            >
              {size}
              <input
                type="number"
                value={s.pack[size] ?? ''}
                onChange={(e) => onPack(model, size, Number(e.target.value))}
                className={`${inputCls} mt-0.5 w-full text-center`}
              />
            </label>
          ))}
        </div>
      </div>
    </div>
  );
});

/* ---------- 결과 헬퍼 ---------- */

const okOrder = (c: CellResult | null | undefined) =>
  c && c.status === 'ok' ? c.order : 0;

const modelTotalOf = (res: ModelResult) =>
  res.rows.reduce(
    (a, row) =>
      a + Object.values(row.cells).reduce((s, c) => s + okOrder(c), 0),
    0
  );

const ymLabel = (s: string) => {
  const [y, m] = s.split('-');
  return `${y.slice(2)}년도 ${Number(m)}월`;
};

const shortMD = (iso: string) => {
  if (!iso) return '';
  const [, m, d] = iso.split('-');
  return `${Number(m)}/${Number(d)}`;
};

const sizesOfBlock = (form: OrderForm, bi: number) =>
  form.blocks[bi].sizeCols.map((s) => s.size);

/* ---------- 총 결과 카드 ---------- */

const SummaryCard = memo(function SummaryCard({
  res,
  form,
}: {
  res: ModelResult;
  form: OrderForm;
}) {
  const blockIdx = Array.from(new Set(res.rows.map((r) => r.block)));
  const sizes: string[] = [];
  blockIdx.forEach((bi) =>
    sizesOfBlock(form, bi).forEach((s) => {
      if (!sizes.includes(s)) sizes.push(s);
    })
  );
  const colSpan = sizes.length + 2;

  return (
    <div className="mb-5 overflow-x-auto rounded-md border border-cyan-500/30 bg-slate-950/60">
      {res.skipped ? (
        <div className="p-3">
          <div className="mb-2 font-mono text-sm font-bold text-cyan-100">
            {res.model}
          </div>
          <p className="rounded border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300">
            계산 제외: {res.skipped}
          </p>
        </div>
      ) : (
        <table className="w-full border-collapse font-mono text-xs">
          <thead>
            <tr>
              <th
                colSpan={colSpan}
                className="border border-cyan-500/30 bg-slate-800 p-1.5 text-sm text-white"
              >
                {res.model}
              </th>
            </tr>
            <tr>
              <th
                colSpan={colSpan}
                className="border border-cyan-500/30 bg-gradient-to-r from-cyan-800 via-cyan-600 to-cyan-800 p-1.5 text-sm font-bold text-cyan-100"
              >
                {ymLabel(res.setting.targetStart)} ~{' '}
                {ymLabel(res.setting.targetEnd)} 필요 재고 수량
              </th>
            </tr>
            <tr className="bg-cyan-500/15 text-cyan-100">
              <th className="sticky left-0 z-10 border border-cyan-500/30 bg-slate-900 p-1.5">
                모델명
              </th>
              {sizes.map((s) => (
                <th
                  key={s}
                  className="whitespace-nowrap border border-cyan-500/30 p-1.5"
                >
                  {s}
                </th>
              ))}
              <th className="border border-cyan-500/30 bg-cyan-400/15 p-1.5 text-cyan-300">
                발주수량
              </th>
            </tr>
          </thead>
          <tbody>
            {res.rows.map((row) => {
              let total = 0;
              return (
                <tr key={row.rowIndex}>
                  <td className="sticky left-0 z-10 whitespace-nowrap border border-cyan-500/20 bg-slate-900 p-1.5 font-semibold text-cyan-300">
                    {row.code}
                  </td>
                  {sizes.map((sz) => {
                    const c = row.cells[sz];
                    if (c && c.status === 'check')
                      return (
                        <td
                          key={sz}
                          title={c.note}
                          className="border border-cyan-500/20 bg-yellow-300 p-1.5 text-center text-[10px] font-bold text-slate-900"
                        >
                          확인필요
                        </td>
                      );
                    const v = okOrder(c);
                    total += v;
                    if (!c || v === 0)
                      return (
                        <td
                          key={sz}
                          className="border border-cyan-500/20 bg-slate-800/80 p-1.5"
                        />
                      );
                    return (
                      <td
                        key={sz}
                        className="border border-cyan-500/20 bg-cyan-600/25 p-1.5 text-right font-semibold text-cyan-50"
                      >
                        {v.toLocaleString()}
                      </td>
                    );
                  })}
                  <td className="border border-cyan-500/20 bg-cyan-400/10 p-1.5 text-right font-bold text-cyan-200">
                    {total.toLocaleString()}
                  </td>
                </tr>
              );
            })}
            <tr>
              <td colSpan={colSpan - 2} className="p-1.5" />
              <td className="border border-cyan-500/30 p-1.5 text-right font-bold text-cyan-100">
                총발주수량
              </td>
              <td className="border border-cyan-500/30 bg-yellow-300 p-1.5 text-right text-sm font-extrabold text-slate-900">
                {modelTotalOf(res).toLocaleString()}
              </td>
            </tr>
          </tbody>
        </table>
      )}
    </div>
  );
});

/* ---------- 모델별 상세 ---------- */

type Field = keyof CellResult;

interface Step {
  title: string;
  desc: string;
  field: Field;
  digits: number;
  warnNeg?: boolean;
}

function remainTooltip(res: ModelResult): string {
  const segs = res.remainSegments ?? [];
  if (segs.length === 0) return '잔여기간 없음';
  return [
    `잔여기간 ${res.remainDays}일 (성장계수 반영 ${(res.remainWeighted ?? 0).toFixed(1)}일)`,
    ...segs.map(
      (g) => `${g.from} ~ ${g.to} (${g.days}일, ×${g.factor})`
    ),
  ].join('\n');
}

function buildSteps(res: ModelResult): Step[] {
  const s = res.setting;
  const hasRemain = res.remainDays > 0;
  return [
    {
      title: '현재고',
      desc: 'BMS 현재고입니다 (국내 ZZ + 공용 합산). 0이면 지금 재고가 없다는 뜻입니다.',
      field: 'stock',
      digits: 0,
      warnNeg: true,
    },
    {
      title: `판매일수 (= 판매기간 ${res.periodDays}일 − 품절일수)`,
      desc: `판매기간 ${res.periodStart} ~ ${res.periodEnd} 중 재고가 있어 판매할 수 있었던 날의 수입니다. 칸에 마우스를 올리면 품절일수가 보입니다. 0이면 일평균을 구할 수 없어 "확인필요"로 표시됩니다.`,
      field: 'soldDays',
      digits: 0,
    },
    {
      title: `판매수량 (${res.periodStart} ~ ${res.periodEnd}, 1기만)`,
      desc: '판매수량 1기 값입니다 (국내 ZZ + 공용 합산). 2기는 사용하지 않습니다.',
      field: 'qty',
      digits: 0,
    },
    {
      title: '일 평균 판매량 (= 판매수량 ÷ 판매일수)',
      desc: '하루에 평균 몇 개가 팔렸는지입니다.',
      field: 'daily',
      digits: 2,
    },
    {
      title: hasRemain
        ? `시즌 잔여기간 예상 판매량 (= 일평균 × 잔여 ${res.remainDays}일${
            (res.remainWeighted ?? res.remainDays) !== res.remainDays
              ? `, 성장계수 반영 ${(res.remainWeighted ?? 0).toFixed(1)}일`
              : ''
          })`
        : '잔여기간 예상 판매량 (= 일평균 × 잔여 0일)',
      desc: hasRemain
        ? `오늘부터 발주 대상 시작 전까지의 시즌(${s.seasonStart}~${s.seasonEnd}월) 구간에서 팔릴 것으로 예상되는 수량입니다. 구간: ${(res.remainSegments ?? []).map((g) => `${g.from}~${g.to}(${g.days}일, ×${g.factor})`).join(' / ')}. 올해 시즌은 ×1.0, 다음 시즌은 성장계수를 곱합니다.`
        : `오늘은 시즌(${s.seasonStart}~${s.seasonEnd}월) 밖이거나 시즌 마지막 날이라 남은 판매 기간이 없습니다.`,
      field: 'forecastRemain',
      digits: 1,
    },
    {
      title: '다음 입고시 남는 재고 (= 현재고 − 시즌 잔여기간 예상 판매량)',
      desc: '발주 상품이 들어올 때 남아 있을 재고입니다. 플러스면 다음 시즌에 쓸 수 있는 재고라서 필요 재고에서 빼 줍니다. 마이너스(빨간색)는 시즌이 끝나기 전에 그만큼 부족해진다는 뜻인데, 이미 놓친 판매라서 발주에 포함하지 않고 0으로 취급합니다.',
      field: 'leftover',
      digits: 1,
      warnNeg: true,
    },
    {
      title: `발주 대상기간 예상 판매량 (= 일평균 × ${res.targetDays}일 × ${res.growth})`,
      desc: `${ymLabel(s.targetStart)} ~ ${ymLabel(s.targetEnd)} 동안 팔릴 것으로 예상되는 수량에 성장계수 ${res.growth}를 곱했습니다.`,
      field: 'nextForecast',
      digits: 1,
    },
    {
      title: '필요 재고 (= 대상기간 예상 판매량 − 다음 입고시 남는 재고)',
      desc: '남는 재고가 플러스일 때만 빼 줍니다. 마이너스일 때는 부족분을 더하지 않고 대상기간 예상 판매량만큼만 필요합니다. 부족분은 발주분이 들어오기 전에 이미 팔리지 못한 수량이라 다음 시즌 수요가 아니기 때문입니다. 필요 재고가 0 이하이면 재고가 충분해서 발주하지 않습니다.',
      field: 'need',
      digits: 1,
      warnNeg: true,
    },
    {
      title: '패킹단위',
      desc: '발주는 이 단위의 배수로만 가능합니다.',
      field: 'pack',
      digits: 0,
    },
    {
      title: '최종 발주수량 (= 필요 재고를 패킹단위로 올림)',
      desc: '예) 필요 재고 75, 패킹 18 → 72는 모자라므로 90. 필요 재고가 0 이하이면 발주하지 않습니다.',
      field: 'order',
      digits: 0,
    },
  ];
}

const fmt = (v: any, digits: number) => {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v !== 'number') return String(v);
  return digits === 0
    ? Math.round(v).toLocaleString()
    : v.toLocaleString(undefined, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });
};

const DetailTable = memo(function DetailTable({
  step,
  res,
  form,
  blockIdx,
}: {
  step: Step;
  res: ModelResult;
  form: OrderForm;
  blockIdx: number[];
}) {
  return (
    <div className="mb-6">
      <div className="mb-1 rounded-t-md border border-cyan-500/30 bg-slate-800 p-1.5 text-center text-sm font-bold text-white">
        {step.title}
      </div>
      <p className="mb-1.5 border-x border-cyan-500/20 bg-slate-950/60 px-3 py-1.5 text-[11px] leading-relaxed text-cyan-200/70">
        💡 {step.desc}
      </p>
      {blockIdx.map((bi) => {
        const sizes = sizesOfBlock(form, bi);
        return (
          <div
            key={bi}
            className="mb-2 overflow-x-auto rounded-b-md border border-cyan-500/20"
          >
            <table className="w-full border-collapse font-mono text-xs">
              <thead>
                <tr className="bg-yellow-200/90 text-slate-900">
                  <th className="sticky left-0 z-10 border border-slate-600/40 bg-yellow-200 p-1.5">
                    모델명
                  </th>
                  {sizes.map((s) => (
                    <th
                      key={s}
                      className="whitespace-nowrap border border-slate-600/40 p-1.5"
                    >
                      {s}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {res.rows
                  .filter((r) => r.block === bi)
                  .map((row) => (
                    <tr key={row.rowIndex} className="hover:bg-cyan-500/5">
                      <td className="sticky left-0 z-10 whitespace-nowrap border border-cyan-500/20 bg-slate-900 p-1.5 font-semibold text-cyan-300">
                        {row.code}
                      </td>
                      {sizes.map((sz) => {
                        const c = row.cells[sz];
                        const v = c ? (c[step.field] as any) : null;
                        const neg =
                          step.warnNeg && typeof v === 'number' && v <= 0;
                        const tip =
                          c && step.field === 'soldDays'
                            ? `품절 ${c.oosDays}일 (판매기간 ${res.periodDays}일 − 품절 ${c.oosDays}일 = 판매 ${c.soldDays}일)${
                                c.note ? ' / ' + c.note : ''
                              }`
                            : c &&
                              step.field === 'leftover' &&
                              c.leftover !== null &&
                              c.leftover < 0
                            ? `부족분 ${Math.abs(c.leftover).toFixed(1)}개는 발주에 포함하지 않음 (0으로 계산)`
                            : undefined;
                        return (
                          <td
                            key={sz}
                            title={tip}
                            className={`border border-cyan-500/15 p-1.5 text-right ${
                              !c
                                ? 'text-slate-700'
                                : neg
                                ? 'font-bold text-cyan-400'
                                : 'text-cyan-50'
                            } ${tip ? 'cursor-help' : ''}`}
                          >
                            {c ? fmt(v, step.digits) || '-' : '-'}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
});

const ModelDetail = memo(function ModelDetail({
  res,
  form,
}: {
  res: ModelResult;
  form: OrderForm;
}) {
  const blockIdx = Array.from(new Set(res.rows.map((r) => r.block)));
  const steps = useMemo(() => buildSteps(res), [res]);

  if (res.skipped)
    return (
      <p className="rounded border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300">
        계산 제외: {res.skipped}
      </p>
    );

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2 font-mono text-[11px]">
        {[
          `판매기간 ${res.periodStart} ~ ${res.periodEnd} (${res.periodDays}일)`,
          res.remainDays > 0
            ? `시즌 잔여 ${res.remainDays}일`
            : '잔여 0일',
          `발주 대상 ${ymLabel(res.setting.targetStart)} ~ ${ymLabel(
            res.setting.targetEnd
          )} (${res.targetDays}일)`,
          `성장계수 ${res.growth}`,
        ].map((t) => (
          <span
            key={t}
            title={t.startsWith('시즌 잔여') ? remainTooltip(res) : undefined}
            className="rounded border border-cyan-500/30 px-2 py-0.5 text-cyan-300/80"
          >
            {t}
          </span>
        ))}
      </div>
      {steps.map((st) => (
        <DetailTable
          key={st.title}
          step={st}
          res={res}
          form={form}
          blockIdx={blockIdx}
        />
      ))}
    </div>
  );
});

/* ---------- 메인 ---------- */

export default function Home() {
  const [mode, setMode] = useState<Mode>('api');
  const [growth, setGrowth] = useState(1.2);
  const [showCreated, setShowCreated] = useState(false);
  const createdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toggleCreated = () => {
    if (createdTimer.current) clearTimeout(createdTimer.current);
    setShowCreated(true);
    createdTimer.current = setTimeout(() => setShowCreated(false), 10000);
  };
  const [form, setForm] = useState<OrderForm | null>(null);
  const [stockFiles, setStockFiles] = useState<NamedAoa[]>([]);
  const [statsFiles, setStatsFiles] = useState<NamedAoa[]>([]);
  const [salesFiles, setSalesFiles] = useState<SalesFile[]>([]);
  const [apiPeriods, setApiPeriods] = useState<
    Record<string, { start: string; end: string }>
  >({});
  const [oosPeriods, setOosPeriods] = useState<Record<string, OosPeriod>>({});
  const [settings, setSettings] = useState<Record<string, ModelSetting>>({});
  const [results, setResults] = useState<ModelResult[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [busySec, setBusySec] = useState(0);
  const [queueInfo, setQueueInfo] = useState({ pending: 0, avgMs: 1500 });
  // 계산 중 경과 초와 BMS 대기열 현황(1초마다 조회, BMS 호출 아님)
  useEffect(() => {
    if (!busy) {
      setBusySec(0);
      setQueueInfo({ pending: 0, avgMs: 1500 });
      return;
    }
    const t0 = Date.now();
    let stop = false;
    const tick = setInterval(() => setBusySec(Math.floor((Date.now() - t0) / 1000)), 1000);
    const poll = async () => {
      try {
        const r = await fetch('/api/bms', { cache: 'no-store' });
        const j = await r.json();
        if (!stop) setQueueInfo({ pending: Number(j.pending) || 0, avgMs: Number(j.avgMs) || 1500 });
      } catch {}
    };
    poll();
    const pt = setInterval(poll, 2000);
    return () => {
      stop = true;
      clearInterval(tick);
      clearInterval(pt);
    };
  }, [busy]);
  const [warnIdx, setWarnIdx] = useState<number[]>([]);
  const [alertInfo, setAlertInfo] = useState<AlertInfo | null>(null);
  const [tab, setTab] = useState<'summary' | 'detail'>('summary');
  const [detailModel, setDetailModel] = useState('');
  const [exportDate, setExportDate] = useState('');
  // 중간 입고내역: 기본은 "없음"(기존 계산 방식)
  const [noInbound, setNoInbound] = useState(true);
  const [inboundFiles, setInboundFiles] = useState<InboundFile[]>([]);

  const models = useMemo(
    () => (form ? Array.from(new Set(form.rows.map((r) => r.model))) : []),
    [form]
  );

  const sizesOf = (f: OrderForm, m: string): string[] => {
    const set = new Set<string>();
    f.rows
      .filter((r) => r.model === m)
      .forEach((r) =>
        f.blocks[r.block].sizeCols.forEach((s) => set.add(s.size))
      );
    return Array.from(set);
  };

  const modelSizes = useMemo(() => {
    const out: Record<string, string[]> = {};
    if (form) models.forEach((m) => (out[m] = sizesOf(form, m)));
    return out;
  }, [form, models]);

  // 입고내역 파일별 반영 현황 (지난 입고 / 양식에 없는 사이즈 / 대상 시작 이후 제외)
  const inboundInfo = useMemo(() => {
    const today = parseISO(todayStr());
    const formKeys = new Set<string>();
    if (form)
      form.rows.forEach((r) =>
        form.blocks[r.block].sizeCols.forEach((s) =>
          formKeys.add(`${r.model}|${r.color}|${s.size}`)
        )
      );
    return inboundFiles.map((f) => {
      let used = 0;
      let past = 0;
      let unmatched = 0;
      let late = 0;
      for (const e of f.entries) {
        if (e.day < today) past++;
        else if (!formKeys.has(e.key)) unmatched++;
        else {
          const st = settings[e.model];
          if (st && e.day >= parseISO(`${st.targetStart}-01`)) late++;
          else used++;
        }
      }
      return { used, past, unmatched, late };
    });
  }, [inboundFiles, form, settings]);

  const onInbound = (files: File[]) =>
    withBusy('입고내역 읽는 중...', async () => {
      setError('');
      const have = new Set(inboundFiles.map((f) => f.name));
      const dup: string[] = [];
      const added: InboundFile[] = [];
      for (const f of files) {
        if (have.has(f.name)) {
          dup.push(f.name);
          continue;
        }
        have.add(f.name);
        const { aoa } = await readAoa(f);
        added.push(parseInbound(f.name, aoa));
      }
      if (added.length > 0)
        startTransition(() => setInboundFiles((p) => [...p, ...added]));
      if (dup.length > 0)
        setAlertInfo({
          title: '중복된 입고내역 파일입니다',
          lines: [
            '이미 올린 파일과 파일명이 같습니다. 같은 입고분이 두 번 더해지지 않도록 추가하지 않았습니다.',
          ],
          items: dup,
        });
    });

  /** 계산에 쓸 입고 목록 (체크했으면 null = 기존 방식) */
  const buildInbound = (): InboundMap | null => {
    if (noInbound) return null;
    const map: InboundMap = new Map();
    for (const f of inboundFiles)
      for (const e of f.entries) {
        const arr = map.get(e.key);
        if (arr) arr.push({ day: e.day, qty: e.qty });
        else map.set(e.key, [{ day: e.day, qty: e.qty }]);
      }
    return map;
  };

  /** 입고내역이 필요한데 비어 있으면 안내 후 true */
  const inboundMissing = () => {
    if (noInbound || inboundFiles.length > 0) return false;
    setAlertInfo({
      title: '중간 입고내역 파일이 없습니다',
      lines: [
        '"중간 입고내역 없음" 체크를 해제했지만 올린 파일이 없습니다.',
        '입고내역 파일을 올리거나, 입고가 없으면 다시 "중간 입고내역 없음"을 체크해 주세요.',
      ],
    });
    return true;
  };

  // 파일 읽기는 상단 "읽는 중" 표시(setBusy) 없이 실행: 페이지 전체 리렌더 2회를 없앰
  const withBusy = async (_msg: string, fn: () => Promise<void> | void) => {
    try {
      await fn();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const onForm = (files: File[]) => {
    const f = files[0];
    if (!f) return;
    return withBusy('발주양식 읽는 중...', async () => {
      setError('');
      const { aoa } = await readAoa(f);
      await nextPaint();
      const parsed = parseOrderForm(f.name, aoa);
      startTransition(() => setForm(parsed));
      const ms = Array.from(new Set(parsed.rows.map((r) => r.model)));
      if (ms.length === 0) {
        setAlertInfo({
          title: '발주양식에서 모델을 찾지 못했습니다',
          lines: [
            '모델/색상 행이 하나도 읽히지 않았습니다.',
            '발주양식 형식이 맞는지, 올바른 시트인지 확인해 주세요.',
          ],
        });
      } else {
        const noSize = ms.filter((m) => sizesOf(parsed, m).length === 0);
        if (noSize.length > 0)
          setAlertInfo({
            title: '사이즈 열을 찾지 못했습니다',
            lines: [
              '아래 모델은 사이즈가 0개로 읽혀 발주수량이 0으로 나옵니다.',
              '양식의 사이즈 헤더 표기(예: 28W/30L, S, M, L, XL)를 확인해 주세요.',
            ],
            items: noSize,
          });
      }
      const next: Record<string, ModelSetting> = {};
      const per: Record<string, { start: string; end: string }> = {};
      const oos: Record<string, OosPeriod> = {};
      const end = todayStr();
      ms.forEach((m) => {
        next[m] = defaultSetting(end, sizesOf(parsed, m));
        per[m] = { start: '', end };
        oos[m] = { ...autoOosPeriod(per[m]), manual: false };
      });
      startTransition(() => {
        setSettings(next);
        setApiPeriods(per);
        setOosPeriods(oos);
        setResults([]);
      });
    });
  };

  const onMulti =
    (setter: (fn: (p: NamedAoa[]) => NamedAoa[]) => void, label: string) =>
    (files: File[]) =>
      withBusy(`${label} 읽는 중... (큰 파일은 몇 초 걸립니다)`, async () => {
        const added: NamedAoa[] = [];
        for (const f of files) {
          const { aoa } = await readAoa(f);
          added.push({ name: f.name, aoa });
          await nextPaint();
        }
        startTransition(() => setter((p) => [...p, ...added]));
      });

  const onSales = (files: File[]) =>
    withBusy('판매수량 읽는 중...', async () => {
      const added: SalesFile[] = [];
      for (const f of files) {
        const { aoa } = await readAoa(f);
        const per = defaultPeriod(f.name);
        added.push({
          name: f.name,
          model: detectModelFromFileName(f.name),
          start: per.start,
          end: per.end,
          aoa,
        });
      }
      startTransition(() => setSalesFiles((p) => [...p, ...added]));
    });

  const patchSales = (i: number, patch: Partial<SalesFile>) =>
    setSalesFiles((p) => p.map((x, idx) => (idx === i ? { ...x, ...patch } : x)));

  const patchPeriod = (m: string, patch: { start?: string; end?: string }) => {
    const merged = { ...apiPeriods[m], ...patch };
    setApiPeriods((p) => ({ ...p, [m]: merged }));
    // 품절이력 기간을 직접 수정하지 않았다면 판매기간에 맞춰 자동 갱신
    setOosPeriods((o) =>
      o[m]?.manual
        ? o
        : { ...o, [m]: { ...autoOosPeriod(merged), manual: false } }
    );
  };

  const patchOos = (m: string, patch: { start?: string; end?: string }) =>
    setOosPeriods((o) => ({
      ...o,
      [m]: { ...o[m], ...patch, manual: true },
    }));

  const resetOos = (m: string) =>
    setOosPeriods((o) => ({
      ...o,
      [m]: { ...autoOosPeriod(apiPeriods[m]), manual: false },
    }));

  const updateSetting = useCallback(
    (m: string, patch: Partial<ModelSetting>) =>
      setSettings((p) => {
        const prev = p[m];
        const next = { ...prev, ...patch };
        // 시즌을 입력하면 발주 대상을 다음 시즌으로 채워 준다.
        // 발주 대상이 비어 있거나 이전 시즌으로 자동 채운 값 그대로일 때만 갱신하고,
        // 사용자가 직접 고친 값은 건드리지 않는다. (예: 종료월 12를 치다가 1에서 채워진 경우 보정)
        if (
          ('seasonStart' in patch || 'seasonEnd' in patch) &&
          validSeason(next.seasonStart, next.seasonEnd)
        ) {
          const isEmpty = !next.targetStart && !next.targetEnd;
          let isAuto = false;
          if (prev && validSeason(prev.seasonStart, prev.seasonEnd)) {
            const old = targetFor(todayStr(), prev.seasonStart, prev.seasonEnd);
            isAuto =
              prev.targetStart === old.targetStart &&
              prev.targetEnd === old.targetEnd;
          }
          if (isEmpty || isAuto) {
            Object.assign(
              next,
              targetFor(todayStr(), next.seasonStart, next.seasonEnd)
            );
          }
        }
        return { ...p, [m]: next };
      }),
    []
  );

  /** 계산 전 필수 설정(시즌·발주 대상·사이즈) 점검. 문제가 있으면 안내 후 true */
  const settingsInvalid = () => {
    if (!form) return true;
    const noSeason = models.filter(
      (m) => !settings[m] || !validSeason(settings[m].seasonStart, settings[m].seasonEnd)
    );
    if (noSeason.length > 0) {
      setAlertInfo({
        title: '시즌(월)을 입력해 주세요',
        lines: [
          '시즌은 기본값이 없어 직접 입력해야 합니다.',
          '모델 설정의 "시즌(월)"에 시작월~종료월(1~12)을 넣어 주세요.',
        ],
        items: noSeason,
        example: '예)  3 ~ 9',
      });
      return true;
    }
    const noTarget = models.filter(
      (m) =>
        !settings[m].targetStart ||
        !settings[m].targetEnd ||
        settings[m].targetStart > settings[m].targetEnd
    );
    if (noTarget.length > 0) {
      setAlertInfo({
        title: '발주 대상 기간을 확인해 주세요',
        lines: [
          '발주 대상 시작·종료월을 모두 입력해야 하고,',
          '시작월은 종료월보다 늦을 수 없습니다.',
        ],
        items: noTarget.map(
          (m) =>
            `${m}: ${settings[m].targetStart || '?'} ~ ${settings[m].targetEnd || '?'}`
        ),
      });
      return true;
    }
    const noSize = models.filter((m) => sizesOf(form, m).length === 0);
    if (noSize.length > 0) {
      setAlertInfo({
        title: '사이즈 열을 찾지 못했습니다',
        lines: [
          '아래 모델은 사이즈가 0개라 발주수량이 0으로 나옵니다.',
          '양식의 사이즈 헤더 표기(예: 28W/30L, S, M, L, XL)를 확인해 주세요.',
        ],
        items: noSize,
      });
      return true;
    }
    return false;
  };

  const setPack = useCallback(
    (m: string, size: string, v: number) =>
      setSettings((p) => ({
        ...p,
        [m]: { ...p[m], pack: { ...p[m].pack, [size]: v } },
      })),
    []
  );

  const setAllPack = useCallback(
    (m: string, v: number) =>
      setSettings((p) => {
        const pack: Record<string, number> = {};
        Object.keys(p[m].pack).forEach((s) => (pack[s] = v));
        return { ...p, [m]: { ...p[m], pack } };
      }),
    []
  );

  const canRun =
    !!form &&
    (mode === 'api' ||
      (stockFiles.length > 0 &&
        statsFiles.length > 0 &&
        salesFiles.length > 0));

  const focusSalesModel = (idx: number) => {
    setTimeout(() => {
      document
        .getElementById(`sales-model-${idx}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      document.getElementById(`sales-model-input-${idx}`)?.focus();
    }, 60);
  };

  const closeAlert = useCallback(() => {
    setAlertInfo((cur) => {
      if (cur && cur.focusIdx !== undefined) focusSalesModel(cur.focusIdx);
      return null;
    });
  }, []);

  const finish = (res: ModelResult[]) => {
    setResults(res);
    setDetailModel(res[0]?.model ?? '');
    const ends = res.map((r) => r.periodEnd).filter(Boolean).sort();
    setExportDate(ends[ends.length - 1] ?? todayStr());
    setTimeout(
      () =>
        document
          .getElementById('result')
          ?.scrollIntoView({ behavior: 'smooth' }),
      50
    );
  };

  /* ----- BMS API 방식 ----- */
  const apiLock = useRef(false); // 더블클릭·엔터 연타 중복 호출 방지(즉시 잠금)
  const runApi = () => {
    if (apiLock.current) return;
    if (!form) return;
    if (settingsInvalid()) return;
    const bad = models.filter((m) => {
      const p = apiPeriods[m];
      return !p || !p.start || !p.end || p.start > p.end;
    });
    if (bad.length > 0) {
      setAlertInfo({
        title: '판매 기간을 확인해 주세요',
        lines: [
          '시작일과 종료일을 모두 입력해야 하고,',
          '시작일은 종료일보다 늦을 수 없습니다.',
        ],
        items: bad,
      });
      return;
    }
    const today = todayStr();
    const future = models.filter((m) => apiPeriods[m].end > today);
    if (future.length > 0) {
      setAlertInfo({
        title: '판매 종료일이 미래 날짜입니다',
        lines: [
          `오늘(${today})보다 뒤의 날짜는 판매 데이터가 없어`,
          '일평균이 낮게 계산되고 발주수량이 적게 나옵니다.',
          '종료일을 오늘 이전으로 수정해 주세요.',
        ],
        items: future.map((m) => `${m}: 종료일 ${apiPeriods[m].end}`),
      });
      return;
    }
    const tooLong = models.filter(
      (m) => diffDays(apiPeriods[m].start, apiPeriods[m].end) > 365
    );
    if (tooLong.length > 0) {
      setAlertInfo({
        title: '조회 기간이 너무 깁니다',
        lines: ['판매수량 조회는 최대 12개월까지만 가능합니다.'],
        items: tooLong.map(
          (m) => `${m}: ${apiPeriods[m].start} ~ ${apiPeriods[m].end}`
        ),
      });
      return;
    }
    const badOos = models.filter((m) => {
      const o = oosPeriods[m];
      const p = apiPeriods[m];
      return (
        !o ||
        !o.start ||
        !o.end ||
        o.start > o.end ||
        o.start > p.start ||
        o.end < p.end
      );
    });
    if (badOos.length > 0) {
      setAlertInfo({
        title: '품절이력 조회 기간을 확인해 주세요',
        lines: [
          '품절이력 기간은 판매기간 전체를 포함해야 합니다.',
          '(시작일은 판매 시작일 이전, 종료일은 판매 종료일 이후)',
        ],
        items: badOos.map(
          (m) =>
            `${m}: 품절이력 ${oosPeriods[m]?.start || '?'} ~ ${
              oosPeriods[m]?.end || '?'
            } / 판매 ${apiPeriods[m].start} ~ ${apiPeriods[m].end}`
        ),
      });
      return;
    }
    const oosTooLong = models.filter(
      (m) => diffDays(oosPeriods[m].start, oosPeriods[m].end) > 365
    );
    if (oosTooLong.length > 0) {
      setAlertInfo({
        title: '품절이력 조회 기간이 너무 깁니다',
        lines: ['통계지원 조회는 최대 12개월까지만 가능합니다.'],
        items: oosTooLong.map(
          (m) => `${m}: ${oosPeriods[m].start} ~ ${oosPeriods[m].end}`
        ),
      });
      return;
    }

    if (inboundMissing()) return;
    const inboundMap = buildInbound();
    apiLock.current = true;
    return withBusy('BMS에서 데이터를 불러오는 중... (최대 수십 초)', async () => {
      setError('');
      setBusy('BMS 불러오는 중...');
      try {
      const stock = new Map<string, number>();
      const stats = new Map<string, StatEntry>();
      const res: ModelResult[] = [];
      for (const m of models) {
        const p = apiPeriods[m];
        setBusy(`BMS 불러오는 중... ${m} 판매수량`);
        const rawSales = await fetchSales(m, p.start, p.end, stock);
        setBusy(`BMS 불러오는 중... ${m} 품절이력`);
        const o = oosPeriods[m];
        await fetchStats(m, o.start, o.end, stats);
        const sales = pruneSales(rawSales, stock);
        res.push(
          calculateModel(
            form,
            m,
            settings[m],
            { start: p.start, end: p.end },
            growth,
            stock,
            sales,
            stats,
            inboundMap
          )
        );
      }
      finish(res);
      } finally {
        setBusy('');
        apiLock.current = false;
      }
    });
  };

  /* ----- 엑셀 업로드 방식 ----- */
  const runExcel = () => {
    if (!form) return;
    if (settingsInvalid()) return;

    const empty = salesFiles
      .map((f, i) => (normalizeModel(f.model) === '' ? i : -1))
      .filter((i) => i >= 0);
    if (empty.length > 0) {
      setWarnIdx(empty);
      setAlertInfo({
        title: '모델명이 비어 있습니다',
        lines: [
          '판매수량 파일의 모델명을 입력해 주세요.',
          '브랜드(CQ-)는 빼고 모델명만 적습니다.',
        ],
        items: empty.map((i) => salesFiles[i].name),
        example: '예)  TXP441',
        focusIdx: empty[0],
      });
      return;
    }

    const badPeriod = salesFiles
      .map((f, i) => (!f.start || !f.end || f.start > f.end ? i : -1))
      .filter((i) => i >= 0);
    if (badPeriod.length > 0) {
      setWarnIdx(badPeriod);
      setAlertInfo({
        title: '판매 기간을 확인해 주세요',
        lines: [
          '시작일과 종료일을 모두 입력해야 하고,',
          '시작일은 종료일보다 늦을 수 없습니다.',
        ],
        items: badPeriod.map(
          (i) =>
            `${salesFiles[i].name} → ${salesFiles[i].start || '?'} ~ ${
              salesFiles[i].end || '?'
            }`
        ),
        example: 'BMS에서 판매수량을 받을 때 정한 기간을 그대로 입력',
        focusIdx: badPeriod[0],
      });
      return;
    }

    const unmatched = salesFiles
      .map((f, i) => (models.includes(normalizeModel(f.model)) ? -1 : i))
      .filter((i) => i >= 0);
    if (unmatched.length === salesFiles.length) {
      setWarnIdx(unmatched);
      setAlertInfo({
        title: '모델명이 일치하지 않습니다',
        lines: [
          '입력한 모델명이 발주양식의 모델과 다릅니다.',
          '오타가 없는지 확인해 주세요.',
        ],
        items: [
          `발주양식 모델: ${models.join(', ')}`,
          ...unmatched.map(
            (i) => `${salesFiles[i].name} → 입력값: ${salesFiles[i].model}`
          ),
        ],
        example: '예)  CQ-TXP441-ZZBLK  →  TXP441',
        focusIdx: unmatched[0],
      });
      return;
    }

    // 판매 종료일이 미래인 파일
    const today = todayStr();
    const futureIdx = salesFiles
      .map((f, i) => (f.end > today ? i : -1))
      .filter((i) => i >= 0);
    if (futureIdx.length > 0) {
      setWarnIdx(futureIdx);
      setAlertInfo({
        title: '판매 종료일이 미래 날짜입니다',
        lines: [
          `오늘(${today})보다 뒤의 날짜는 판매 데이터가 없어`,
          '일평균이 낮게 계산되고 발주수량이 적게 나옵니다.',
          '종료일을 오늘 이전으로 수정해 주세요.',
        ],
        items: futureIdx.map(
          (i) => `${salesFiles[i].name} → 종료일 ${salesFiles[i].end}`
        ),
        focusIdx: futureIdx[0],
      });
      return;
    }

    // 일부 모델만 누락/불일치한 경우 확인
    const uploaded = new Set(salesFiles.map((f) => normalizeModel(f.model)));
    const missingModels = models.filter((m) => !uploaded.has(m));
    if (unmatched.length > 0 || missingModels.length > 0) {
      const msg = [
        '판매수량 파일이 일부 맞지 않습니다.',
        '',
        ...(missingModels.length > 0
          ? [`판매수량 파일이 없는 모델 (결과에서 제외됨): ${missingModels.join(', ')}`]
          : []),
        ...(unmatched.length > 0
          ? [
              `발주양식에 없는 모델명의 파일 (무시됨): ${unmatched
                .map((i) => `${salesFiles[i].name}(${salesFiles[i].model})`)
                .join(', ')}`,
            ]
          : []),
        '',
        '이대로 계산을 진행할까요?',
      ].join('\n');
      if (!window.confirm(msg)) {
        setWarnIdx(unmatched);
        if (unmatched.length > 0) focusSalesModel(unmatched[0]);
        return;
      }
    }
    setWarnIdx([]);
    if (inboundMissing()) return;
    const inboundMap = buildInbound();

    return withBusy('계산 중...', () => {
      setError('');
      const stock = new Map<string, number>();
      for (const f of stockFiles) {
        parseStock(f.aoa, f.name).forEach((v, k) =>
          stock.set(k, (stock.get(k) ?? 0) + v)
        );
      }
      const stats = new Map<string, StatEntry>();
      for (const f of statsFiles) parseStats(f.aoa, stats);

      const salesByModel = new Map<string, Map<string, number>>();
      const periodByModel = new Map<string, Period>();
      for (const sf of salesFiles) {
        const m = normalizeModel(sf.model);
        if (!m) continue;
        salesByModel.set(m, parseSales(sf.aoa, m));
        periodByModel.set(m, { start: sf.start, end: sf.end });
      }

      finish(
        models.map((m) =>
          calculateModel(
            form,
            m,
            settings[m],
            periodByModel.get(m) ?? null,
            growth,
            stock,
            salesByModel.get(m) ?? null,
            stats,
            inboundMap
          )
        )
      );
    });
  };

  const run = () => (mode === 'api' ? runApi() : runExcel());

  const grandTotal = useMemo(
    () => results.reduce((a, r) => a + modelTotalOf(r), 0),
    [results]
  );
  const okModelCount = results.filter((r) => !r.skipped).length;

  const steps =
    mode === 'api'
      ? [!!form, true]
      : [
          !!form,
          stockFiles.length > 0,
          statsFiles.length > 0,
          salesFiles.length > 0,
        ];
  const stepLabels =
    mode === 'api'
      ? ['발주양식', 'BMS API']
      : ['발주양식', '현재고', '통계지원', '판매수량'];
  const ready = steps.filter(Boolean).length;
  const total = steps.length;

  const detailRes = results.find((r) => r.model === detailModel) ?? results[0];

  return (
    <div className={`min-h-screen px-4 pb-20 pt-10 text-cyan-50${busy ? ' fx-busy' : ''}`}>
      <div className="pointer-events-none fixed inset-0 -z-10" style={bgStyle} />

      {alertInfo && <HudAlert info={alertInfo} onClose={closeAlert} />}

      {busy && (
        <div className="fixed inset-x-0 top-0 z-50 flex items-center justify-center gap-3 border-b border-cyan-400/60 bg-slate-950 px-4 py-2 font-mono text-sm text-cyan-300">
          <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-cyan-400 border-t-transparent" />
          {busy}
          {busySec > 0 && <span className="text-cyan-200/80">· {busySec}초 경과</span>}
          {queueInfo.pending >= 2 && (
            <span className="text-amber-300">
              · 다른 사용자 {queueInfo.pending - 1}명 처리 중, 예상 대기 약 {Math.max(1, Math.round(((queueInfo.pending - 1) * queueInfo.avgMs) / 1000))}초
            </span>
          )}
          <span className="fx-loadbar" aria-hidden="true" />
        </div>
      )}

      <main className="mx-auto max-w-5xl">
        <header className="fx-header relative mb-8 text-center">
          <p className="mb-3 h-5">
            {showCreated && <span className="fx-created">Created by 최준식</span>}
          </p>
          <div className="fx-reactor mx-auto mb-5">
            <svg viewBox="0 0 200 200" width="100%" height="100%">
              <defs>
                <radialGradient id="rx-core" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#ffffff" />
                  <stop offset="55%" stopColor="#e0faff" />
                  <stop offset="100%" stopColor="#67e8f9" />
                </radialGradient>
                <linearGradient id="rx-metal" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#e4e4e7" />
                  <stop offset="35%" stopColor="#71717a" />
                  <stop offset="65%" stopColor="#3f3f46" />
                  <stop offset="100%" stopColor="#a1a1aa" />
                </linearGradient>
                <filter id="rx-glow" x="-50%" y="-50%" width="200%" height="200%">
                  <feGaussianBlur stdDeviation="2.5" result="b" />
                  <feMerge>
                    <feMergeNode in="b" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
                <radialGradient id="rx-halo" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#67e8f9" stopOpacity="1" />
                  <stop offset="60%" stopColor="#22d3ee" stopOpacity="0.45" />
                  <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
                </radialGradient>
              </defs>

              <circle cx="100" cy="100" r="94" fill="#070d10" stroke="url(#rx-metal)" strokeWidth="8" />
              <circle cx="100" cy="100" r="84" fill="none" stroke="#22d3ee" strokeOpacity="0.5" strokeWidth="1.5" />
              <circle cx="100" cy="100" r="76" fill="#04141b" />

              {Array.from({ length: 10 }).map((_, i) => {
                const rO = 70, rI = 48;
                const a0 = ((i * 36 + 5) * Math.PI) / 180;
                const a1 = ((i * 36 + 31) * Math.PI) / 180;
                const pt = (r: number, a: number) => `${(100 + r * Math.sin(a)).toFixed(2)} ${(100 - r * Math.cos(a)).toFixed(2)}`;
                const d = `M ${pt(rO, a0)} A ${rO} ${rO} 0 0 1 ${pt(rO, a1)} L ${pt(rI, a1)} A ${rI} ${rI} 0 0 0 ${pt(rI, a0)} Z`;
                return (
                  <g key={i}>
                    <path d={d} fill="#1c2a30" stroke="url(#rx-metal)" strokeWidth="1.5" />
                    <path d={d} fill="#e0faff" className="fx-rx-coil" style={{ '--i': i } as React.CSSProperties} />
                  </g>
                );
              })}

              <circle cx="100" cy="100" r="44" fill="#031a24" stroke="#e0faff" strokeWidth="3" filter="url(#rx-glow)" />
              <circle cx="100" cy="100" r="30" fill="none" stroke="#67e8f9" strokeWidth="2" className="fx-rx-ripple" />
              <circle cx="100" cy="100" r="30" fill="none" stroke="#67e8f9" strokeWidth="2" className="fx-rx-ripple fx-rx-ripple2" />
              <circle cx="100" cy="100" r="40" fill="url(#rx-halo)" className="fx-rx-halo" />
              <circle cx="100" cy="100" r="20" fill="url(#rx-core)" className="fx-rx-core" />
              <circle
                cx="100"
                cy="100"
                r="28"
                fill="transparent"
                style={{ pointerEvents: 'all', cursor: 'pointer' }}
                onClick={toggleCreated}
                role="button"
                aria-label="만든이 보기"
              />
            </svg>
          </div>
          <h1
            className="text-3xl font-extrabold tracking-[0.25em]"
            style={{ color: '#e0faff', textShadow: `0 0 8px ${CYAN}, 0 0 22px ${CYAN}` }}
          >
            발주 자동화 시스템
          </h1>
          <p className="mt-2 font-mono text-xs tracking-[0.3em] text-cyan-400">
            ORDER AUTOMATION PROTOCOL
          </p>
          <div className="fx-headline" aria-hidden="true" />
        </header>

        <div className="mx-auto max-w-4xl">
          <div className="mb-3 flex gap-2">
            {(
              [
                ['api', '🛰️ BMS API로 불러오기'],
                ['excel', '📁 엑셀 업로드'],
              ] as [Mode, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setMode(k)}
                className={`flex-1 rounded-lg border px-4 py-2 font-mono text-sm font-bold transition ${
                  mode === k
                    ? 'border-cyan-400 bg-cyan-400/15 text-cyan-300 shadow-[0_0_12px_rgba(103,232,249,0.4)]'
                    : 'border-cyan-500/30 text-cyan-300/70 hover:bg-cyan-500/10'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className={`${panel} mb-2 px-5 py-3`}>
            <Corners />
            <div className="mb-2 flex items-center justify-between font-mono text-xs">
              <span className="text-cyan-300">SYSTEM STATUS</span>
              <span style={{ color: ready === total ? '#22d3ee' : GOLD }}>
                {ready === total
                  ? 'ALL SYSTEMS READY'
                  : `${ready} / ${total} LOADED`}
              </span>
            </div>
            <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${(ready / total) * 100}%`,
                  background: `linear-gradient(90deg, #0891b2, #22d3ee, #a5f3fc)`,
                  boxShadow: `0 0 10px #22d3ee`,
                }}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              {stepLabels.map((l, i) => (
                <span
                  key={l}
                  className={`rounded border px-2.5 py-1 font-mono text-[11px] ${
                    steps[i]
                      ? 'border-cyan-400/60 bg-cyan-400/10 text-cyan-300'
                      : 'border-slate-600 text-slate-500'
                  }`}
                >
                  {steps[i] ? '● ' : '○ '}
                  {l}
                </span>
              ))}
            </div>
          </div>

          {error && (
            <div className="mt-4 rounded-md border border-red-500/50 bg-red-500/10 p-3 font-mono text-sm text-red-300">
              ⚠ {error}
            </div>
          )}

          <Hint
            action={
              <button
                onClick={downloadTemplate}
                className="rounded-md border border-cyan-400/60 bg-cyan-400/10 px-3 py-1 font-mono text-[11px] font-bold text-cyan-300 shadow-[0_0_8px_rgba(103,232,249,0.3)] transition hover:bg-cyan-400/25"
              >
                ⬇ 양식 다운로드
              </button>
            }
          >
            발주양식 (Color 열 + 사이즈 헤더가 있는 엑셀 · 모델별로 여러 표 가능)
          </Hint>
          <DropZone
            title="발주양식"
            icon="📝"
            text="파일을 드래그하거나 클릭하세요"
            done={!!form}
            onFiles={onForm}
          >
            {form && (
              <FileChip
                name={`${form.fileName} · 모델 ${models.join(', ')} · 표 ${form.blocks.length}개 · ${form.rows.length}행`}
                onRemove={() => {
                  setForm(null);
                  setResults([]);
                }}
              />
            )}
          </DropZone>

          {/* ----- 중간 입고내역 ----- */}
          <div className={`${panel} mt-4 p-4`}>
            <Corners />
            <label className="flex cursor-pointer items-center gap-2 font-mono text-sm font-bold text-cyan-100">
              <input
                type="checkbox"
                checked={noInbound}
                onChange={(e) => {
                  setNoInbound(e.target.checked);
                  setResults([]);
                }}
                className="h-4 w-4 accent-cyan-400"
              />
              중간 입고내역 없음
            </label>
            <p className="mt-1 text-[11px] text-cyan-300/60">
              {noInbound
                ? '지금 방식대로 계산합니다. 발주 대상 전에 들어오는 입고가 있으면 체크를 해제하고 입고내역을 올려 주세요.'
                : '입고일은 파일의 "입고예정일"(B열)에서 자동으로 읽습니다. 시즌 월만 판매되는 것으로 보고 입고분을 반영해 계산합니다. 미국직출이 1인 줄은 제외합니다.'}
            </p>
            {!noInbound && (
              <p className="mt-2 rounded border border-amber-400/50 bg-amber-400/10 px-3 py-2 text-[12px] font-bold text-amber-200">
                ⚠️ 오늘 입고되는 내역이 있으면 BMS 현재고에 이미 반영됐는지 확인하고 진행하세요. 반영됐는데 파일에 또 넣으면 같은 물량이 두 번 더해져요.
              </p>
            )}
            {!noInbound && (
              <DropZone
                title="중간 입고내역"
                icon="🚚"
                text="파일을 드래그하거나 클릭하세요 (여러 개 가능)"
                multiple
                done={inboundFiles.length > 0}
                onFiles={onInbound}
              >
                {inboundFiles.map((f, i) => {
                  const info = inboundInfo[i];
                  return (
                    <FileChip
                      key={f.name}
                      name={`${f.name} · 입고일 ${
                        f.days.length > 0
                          ? f.days.map((d) => dayToISO(d)).join(', ')
                          : '없음'
                      }`}
                      extra={
                        <span className="text-[11px] text-cyan-300/80">
                          반영 {info?.used ?? 0}건
                          {info && info.past > 0 && ` · 지난 입고 ${info.past}건 제외(이미 현재고에 포함)`}
                          {info && info.unmatched > 0 && ` · 양식에 없는 모델/사이즈 ${info.unmatched}건 무시`}
                          {info && info.late > 0 && ` · 대상 시작 이후 ${info.late}건 제외`}
                          {f.usSkipped > 0 && ` · 미국직출 ${f.usSkipped}줄 제외`}
                        </span>
                      }
                      onRemove={() => {
                        setInboundFiles((p) => p.filter((_, x) => x !== i));
                        setResults([]);
                      }}
                    />
                  );
                })}
              </DropZone>
            )}
          </div>

          {mode === 'api' && (
            <div className={`${panel} mt-6 p-4`}>
              <Corners />
              <h2 className="mb-1 font-mono text-xs tracking-widest text-cyan-400">
                [BMS API · 모델별 판매기간]
              </h2>
              <p className="mb-3 text-[11px] text-cyan-300/60">
                현재고는 어제 기준으로, 판매수량은 판매기간으로, 품절이력은
                품절이력 조회기간으로 BMS에서 자동으로 불러옵니다. 품절이력
                기간은 판매 시작 60일 전부터가 기본값입니다. (각 조회 기간 최대
                12개월)
              </p>
              {models.length === 0 ? (
                <p className="text-sm text-slate-500">
                  발주양식을 올리면 모델별 기간 입력칸이 나타납니다.
                </p>
              ) : (
                <div className="space-y-2">
                  {models.map((m) => (
                    <div
                      key={m}
                      className="space-y-2 rounded-md border border-cyan-500/20 bg-slate-950/70 px-3 py-2"
                    >
                     <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="w-24 font-mono text-sm font-bold"
                        style={{ color: '#a5f3fc' }}
                      >
                        {m}
                      </span>
                      <span className="w-20 text-[11px] text-cyan-300/70">
                        판매기간
                      </span>
                      <input
                        type="date"
                        value={apiPeriods[m]?.start ?? ''}
                        onChange={(e) =>
                          patchPeriod(m, { start: e.target.value })
                        }
                        className={inputCls}
                      />
                      ~
                      <input
                        type="date"
                        value={apiPeriods[m]?.end ?? ''}
                        onChange={(e) =>
                          patchPeriod(m, { end: e.target.value })
                        }
                        className={inputCls}
                      />
                     </div>
                     <div className="flex flex-wrap items-center gap-2">
                      <span className="w-24" />
                      <span className="w-20 text-[11px] text-cyan-300/80">
                        품절이력 조회
                      </span>
                      <input
                        type="date"
                        value={oosPeriods[m]?.start ?? ''}
                        onChange={(e) => patchOos(m, { start: e.target.value })}
                        className={inputCls}
                      />
                      ~
                      <input
                        type="date"
                        value={oosPeriods[m]?.end ?? ''}
                        onChange={(e) => patchOos(m, { end: e.target.value })}
                        className={inputCls}
                      />
                      <span className="text-[11px] text-cyan-300/50">
                        {oosPeriods[m]?.manual ? '직접 수정됨' : '자동 (판매 시작 −60일)'}
                      </span>
                      {oosPeriods[m]?.manual && (
                        <button
                          type="button"
                          onClick={() => resetOos(m)}
                          className="rounded border border-cyan-500/40 px-2 py-0.5 text-[11px] text-cyan-200 hover:bg-cyan-500/10"
                        >
                          자동으로 되돌리기
                        </button>
                      )}
                     </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {mode === 'excel' && (
            <>
              <Hint>
                BMS &gt; 상품관리 &gt; 상품조회 &gt; 재고 표시 &gt; 그리드
                데이터 엑셀파일 다운
              </Hint>
              <DropZone
                title="BMS 현재고 (상품조회)"
                icon="📦"
                text="파일을 드래그하거나 클릭하세요 (여러 개 가능)"
                multiple
                done={stockFiles.length > 0}
                onFiles={onMulti(setStockFiles, '현재고')}
              >
                {stockFiles.map((f, i) => (
                  <FileChip
                    key={i}
                    name={f.name}
                    onRemove={() =>
                      setStockFiles((p) => p.filter((_, x) => x !== i))
                    }
                  />
                ))}
              </DropZone>

              <Hint>
                BMS &gt; 통계지원 &gt; 재고변동 &gt; 판매 시작일 60일 전 ~ 판매
                종료일 기간 지정 &gt; 엑셀파일 다운
              </Hint>
              <DropZone
                title="통계지원 (재고변동 → 품절일수)"
                icon="📉"
                text="파일을 드래그하거나 클릭하세요 (여러 개 가능)"
                multiple
                done={statsFiles.length > 0}
                onFiles={onMulti(setStatsFiles, '통계지원')}
              >
                {statsFiles.map((f, i) => (
                  <FileChip
                    key={i}
                    name={f.name}
                    onRemove={() =>
                      setStatsFiles((p) => p.filter((_, x) => x !== i))
                    }
                  />
                ))}
              </DropZone>

              <Hint>
                BMS &gt; 발주관리 &gt; 발주계산 &gt; 모델명 검색 &gt; 몰 주문일
                기간 설정 &gt; 판매수량 클릭 &gt; 그리드 데이터 엑셀파일 다운
                (모델별 1개씩) · 아래에 받을 때 정한 기간을 그대로 입력
              </Hint>
              <DropZone
                title="판매데이터 (1기만 사용)"
                icon="📊"
                text="파일을 드래그하거나 클릭하세요 (여러 개 가능)"
                multiple
                done={salesFiles.length > 0}
                onFiles={onSales}
              >
                {salesFiles.map((f, i) => (
                  <div key={i}>
                    <FileChip
                      id={`sales-model-${i}`}
                      warn={warnIdx.includes(i)}
                      name={f.name}
                      extra={
                        <span className="flex flex-wrap items-center gap-2">
                          <input
                            id={`sales-model-input-${i}`}
                            value={f.model}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              const v = e.target.value.toUpperCase();
                              patchSales(i, { model: v });
                              if (v.trim() !== '')
                                setWarnIdx((w) => w.filter((x) => x !== i));
                            }}
                            placeholder="예: TXP441"
                            className={`${inputCls} w-28 text-center font-semibold ${
                              warnIdx.includes(i) ? '!border-red-400' : ''
                            }`}
                          />
                          <span className="text-[11px] text-cyan-300">
                            ← 브랜드(CQ-) 제외하고 모델명만 입력
                          </span>
                          <span className="flex items-center gap-1 text-[11px] text-cyan-300/80">
                            판매기간
                            <input
                              type="date"
                              value={f.start}
                              onChange={(e) =>
                                patchSales(i, { start: e.target.value })
                              }
                              className={inputCls}
                            />
                            ~
                            <input
                              type="date"
                              value={f.end}
                              onChange={(e) =>
                                patchSales(i, { end: e.target.value })
                              }
                              className={inputCls}
                            />
                          </span>
                        </span>
                      }
                      onRemove={() => {
                        setSalesFiles((p) => p.filter((_, x) => x !== i));
                        setWarnIdx([]);
                      }}
                    />
                  </div>
                ))}
              </DropZone>
            </>
          )}

          <div className={`${panel} mt-8 p-4`}>
            <Corners />
            <h2 className="mb-3 font-mono text-xs tracking-widest text-cyan-400">
              [GLOBAL PARAMETERS]
            </h2>
            <div className="flex flex-wrap items-center gap-6 text-sm">
              <label className="flex items-center gap-2 text-cyan-100/80">
                성장계수
                <input
                  type="number"
                  step="0.1"
                  value={growth}
                  onChange={(e) => setGrowth(Number(e.target.value))}
                  className={`${inputCls} w-20`}
                />
              </label>
              <span className="text-[11px] text-cyan-300/60">
                다음 시즌 예상 판매량에 곱하는 값 (기본 1.2)
              </span>
            </div>
          </div>

          {form && (
            <div className="mt-6">
              <h2 className="mb-3 font-mono text-xs tracking-widest text-cyan-400">
                // MODEL CONFIGURATION
              </h2>
              <div className="space-y-3">
                {models.map((m) =>
                  settings[m] ? (
                    <ModelCard
                      key={m}
                      model={m}
                      s={settings[m]}
                      sizes={modelSizes[m] ?? []}
                      onPatch={updateSetting}
                      onPack={setPack}
                      onAllPack={setAllPack}
                    />
                  ) : null
                )}
              </div>
            </div>
          )}

          <button
            disabled={!canRun || !!busy}
            onClick={run}
            className="fx-cta mt-8 w-full rounded-xl border-2 py-4 text-lg font-extrabold tracking-[0.3em] transition-shadow disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-900 disabled:text-slate-600 disabled:shadow-none enabled:border-cyan-400 enabled:bg-gradient-to-r enabled:from-cyan-600 enabled:to-cyan-500 enabled:text-white enabled:shadow-[0_0_22px_rgba(34,211,238,0.6)] enabled:hover:shadow-[0_0_34px_rgba(103,232,249,0.8)]"
          >
            {mode === 'api' ? '⚡ 발주 계산하기' : '⚡ 발주 계산하기'}
          </button>
          <p className="fx-notice mt-3 text-center">
            발주 계산하기 버튼의 불필요한 중복 클릭은 삼가주세요!{' '}
            <b>BMS가 아야해요 🥲</b>
          </p>
          {!canRun && (
            <p className="mt-2 text-center font-mono text-xs text-slate-500">
              {mode === 'api'
                ? '발주양식을 올리면 활성화됩니다'
                : '4개 파일을 모두 올리면 활성화됩니다'}
            </p>
          )}
        </div>

        {form && results.length > 0 && (
          <section id="result" className="mt-10">
            <div
              className={`${panel} mb-4 flex flex-wrap items-center justify-between gap-3 p-4`}
            >
              <Corners />
              <div className="flex flex-wrap items-center gap-6">
                <div>
                  <div className="font-mono text-xs tracking-widest text-cyan-400">
                    TOTAL ORDER QUANTITY
                  </div>
                  <div
                    className="text-4xl font-extrabold"
                    style={{ color: '#e0faff', textShadow: `0 0 8px ${CYAN}, 0 0 22px ${CYAN}` }}
                  >
                    <CountUp value={grandTotal} />
                    <span className="ml-1 text-base font-semibold">개</span>
                  </div>
                </div>
                <div className="rounded border border-cyan-400/60 bg-cyan-400/10 px-3 py-1.5 font-mono text-xs text-cyan-300">
                  {okModelCount}개 모델 총 발주수량{' '}
                  <b className="text-base">{grandTotal.toLocaleString()}</b>
                </div>
              </div>
              <button
                onClick={() => exportWorkbook(form, results, exportDate)}
                className="rounded-lg border border-cyan-500 bg-cyan-500/10 px-5 py-2.5 font-bold text-cyan-200 shadow-[0_0_12px_rgba(34,211,238,0.4)] transition hover:bg-cyan-500/25"
              >
                ⬇ 엑셀 다운로드
              </button>
            </div>

            <div className="mb-4 flex gap-2">
              {[
                ['summary', '📊 총 결과'],
                ['detail', '🔍 모델별 상세 (계산 과정)'],
              ].map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => setTab(k as 'summary' | 'detail')}
                  className={`rounded-lg border px-4 py-2 font-mono text-sm font-bold transition ${
                    tab === k
                      ? 'border-cyan-400 bg-cyan-400/15 text-cyan-300 shadow-[0_0_12px_rgba(103,232,249,0.4)]'
                      : 'border-cyan-500/30 text-cyan-300/70 hover:bg-cyan-500/10'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === 'summary' && (
              <div className={`${panel} p-4`}>
                <Corners />
                <p className="mb-3 text-[11px] text-cyan-200/70">
                  💡 모델별 최종 발주수량입니다. 빨간 칸은 발주가 필요 없는(또는
                  데이터가 없는) 사이즈이고, 노란 "확인필요"는 판매 기간 내내
                  품절이라 직접 확인이 필요한 칸입니다. 현재고가 부족해 이미
                  놓친 판매분은 발주에 더하지 않습니다.
                </p>
                {results.map((res) => (
                  <SummaryCard key={res.model} res={res} form={form} />
                ))}
              </div>
            )}

            {tab === 'detail' && detailRes && (
              <div className={`${panel} p-4`}>
                <Corners />
                <div className="mb-4 flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-cyan-400">MODEL</span>
                  {results.map((r) => (
                    <button
                      key={r.model}
                      onClick={() => setDetailModel(r.model)}
                      className={`rounded border px-3 py-1 font-mono text-sm font-bold transition ${
                        detailRes.model === r.model
                          ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                          : 'border-cyan-500/30 text-cyan-300/70 hover:bg-cyan-500/10'
                      }`}
                    >
                      {r.model}
                    </button>
                  ))}
                </div>
                <ModelDetail res={detailRes} form={form} />
              </div>
            )}
          </section>
        )}
      </main>
      <IronChatbot />
      <FeedbackButton />
      <CalcGuideButton />
    </div>
  );
}