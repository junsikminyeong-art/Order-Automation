import {
  CellResult,
  ModelResult,
  ModelSetting,
  OrderForm,
  RemainSegment,
  ResultRow,
  StatEntry,
} from '@/types';
import { makeKey } from './parse';

const dayOf = (y: number, m: number, d: number) =>
  Math.round(Date.UTC(y, m - 1, d) / 86400000);
const startOfMonth = (y: number, m: number) => dayOf(y, m, 1);
const endOfMonth = (y: number, m: number) =>
  Math.round(Date.UTC(y, m, 0) / 86400000);

export function parseISO(s: string): number {
  const [y, m, d] = s.split('-').map(Number);
  return dayOf(y, m, d);
}

export function dayToISO(day: number): string {
  const d = new Date(day * 86400000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

function parseYM(s: string): { y: number; m: number } {
  const [y, m] = s.split('-').map(Number);
  return { y, m };
}

const ym = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}`;

/** 진짜 오늘 날짜 (YYYY-MM-DD, 로컬 기준) */
function realTodayStr(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 기준 날짜가 속한(또는 직전) 시즌의 시작/종료 연도 */
function seasonYears(dateStr: string, sm: number, em: number) {
  const [y, m] = dateStr.split('-').map(Number);
  let startYear: number;
  let endYear: number;
  if (sm > em) {
    if (m >= sm) {
      startYear = y;
      endYear = y + 1;
    } else {
      startYear = y - 1;
      endYear = y;
    }
  } else if (m >= sm && m <= em) {
    startYear = y;
    endYear = y;
  } else if (m > em) {
    startYear = y;
    endYear = y;
  } else {
    startYear = y - 1;
    endYear = y - 1;
  }
  return { startYear, endYear };
}

/** 발주 대상 기본값 = 판매기간 종료일 시즌의 다음 시즌 */
export function targetFor(periodEnd: string, sm: number, em: number) {
  const { startYear, endYear } = seasonYears(periodEnd, sm, em);
  return {
    targetStart: ym(startYear + 1, sm),
    targetEnd: ym(endYear + 1, em),
  };
}

/** 특정 날짜가 속한(또는 직전) 시즌의 시작일(YYYY-MM-DD) */
export function seasonStartOf(dateStr: string, sm: number, em: number): string {
  const { startYear } = seasonYears(dateStr, sm, em);
  return dayToISO(startOfMonth(startYear, sm));
}

// 패킹 단위 기본값은 모든 사이즈 1 (필요하면 화면에서 직접 변경)
export function defaultPack(_size: string): number {
  return 1;
}

/** 시즌 월이 1~12 사이 정수로 입력됐는지 */
export function validSeason(sm: number, em: number): boolean {
  const ok = (n: number) => Number.isInteger(n) && n >= 1 && n <= 12;
  return ok(sm) && ok(em);
}

// 시즌·발주 대상은 임의 기본값 없이 빈칸(0 / '')으로 두고 사용자가 직접 입력한다.
export function defaultSetting(_periodEnd: string, sizes: string[]): ModelSetting {
  const pack: Record<string, number> = {};
  sizes.forEach((s) => (pack[s] = defaultPack(s)));
  return {
    seasonStart: 0,
    seasonEnd: 0,
    targetStart: '',
    targetEnd: '',
    pack,
  };
}

/**
 * start~end 중 재고 <= 0 인 날 수.
 * - 기록은 변동이 있는 날만 있으므로, 다음 기록 전까지 직전 값이 이어진다고 본다.
 * - 첫 기록 이전은 변동이 없던 기간이므로 재고가 있었던 것으로 보고 품절로 세지 않는다.
 */
function countOosDays(
  recs: { day: number; qty: number }[],
  start: number,
  end: number
): number {
  let stock: number | null = null;
  let i = 0;
  let days = 0;
  for (let d = start; d <= end; d++) {
    while (i < recs.length && recs[i].day <= d) {
      stock = recs[i].qty;
      i++;
    }
    if (stock !== null && stock <= 0) days++;
  }
  return days;
}

/** 입고 반영 계산용: 키별 입고 목록 */
export type InboundMap = Map<string, { day: number; qty: number }[]>;

const inSeasonMonth = (month: number, sm: number, em: number) =>
  sm <= em ? month >= sm && month <= em : month >= sm || month <= em;

/**
 * 중간 입고 반영용 타임라인: 오늘 다음 날 ~ 발주 대상 시작 전날.
 * 시즌 월에만 판매가 일어나고(비수기는 0), 오늘이 속한 시즌은 x1.0, 그 이후 시즌은 x성장계수.
 */
function buildTimeline(st: ModelSetting, growth: number) {
  const today = parseISO(realTodayStr());
  const ts = parseYM(st.targetStart);
  const targetStartDay = startOfMonth(ts.y, ts.m);
  const { endYear } = seasonYears(realTodayStr(), st.seasonStart, st.seasonEnd);
  const curSeasonEnd = endOfMonth(endYear, st.seasonEnd);
  const fac: number[] = [];
  let seasonDays = 0;
  for (let d = today + 1; d < targetStartDay; d++) {
    const month = new Date(d * 86400000).getUTCMonth() + 1;
    if (!inSeasonMonth(month, st.seasonStart, st.seasonEnd)) {
      fac.push(0);
      continue;
    }
    seasonDays++;
    fac.push(d <= curSeasonEnd ? 1 : growth);
  }
  // 구간별 내역: 연속된 시즌 일자 중 계수가 같은 것끼리 묶는다
  const segments: RemainSegment[] = [];
  let weighted = 0;
  for (let i = 0; i < fac.length; i++) {
    const f = fac[i];
    if (!f) continue;
    weighted += f;
    const d = today + 1 + i;
    const last = segments[segments.length - 1];
    if (last && last.factor === f && parseISO(last.to) === d - 1) {
      last.to = dayToISO(d);
      last.days++;
    } else {
      segments.push({ from: dayToISO(d), to: dayToISO(d), days: 1, factor: f });
    }
  }
  return { today, targetStartDay, fac, seasonDays, weighted, segments };
}

export interface Period {
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD
}

export function calculateModel(
  form: OrderForm,
  model: string,
  st: ModelSetting,
  period: Period | null,
  growth: number,
  stock: Map<string, number>,
  sales: Map<string, number> | null,
  stats: Map<string, StatEntry>,
  inbound: InboundMap | null = null
): ModelResult {
  const ts = parseYM(st.targetStart);
  const te = parseYM(st.targetEnd);
  const targetDays = endOfMonth(te.y, te.m) - startOfMonth(ts.y, ts.m) + 1;

  if (!sales || !period) {
    return {
      model,
      setting: st,
      periodStart: period?.start ?? '',
      periodEnd: period?.end ?? '',
      periodDays: 0,
      remainDays: 0,
      remainFrom: '',
      remainTo: '',
      targetDays,
      growth,
      rows: [],
      skipped: '판매수량 파일 없음',
    };
  }

  const startDay = parseISO(period.start);
  const endDay = parseISO(period.end);
  const periodDays = endDay - startDay + 1;
  const tlAll = buildTimeline(st, growth);
  const tl = inbound ? tlAll : null;
  const segs = tlAll.segments;
  const rr = {
    days: tlAll.seasonDays,
    from: segs.length > 0 ? segs[0].from : '',
    to: segs.length > 0 ? segs[segs.length - 1].to : '',
  };
  const remainDays = rr.days;

  const base: ModelResult = {
    model,
    setting: st,
    periodStart: period.start,
    periodEnd: period.end,
    periodDays,
    remainDays,
    remainFrom: rr.from,
    remainTo: rr.to,
    remainWeighted: tlAll.weighted,
    remainSegments: segs,
    targetDays,
    growth,
    rows: [],
  };
  if (periodDays <= 0) return { ...base, skipped: '판매 기간 오류' };
  if (targetDays <= 0) return { ...base, skipped: '발주 대상 기간 오류' };

  const rows: ResultRow[] = [];
  for (const fr of form.rows.filter((r) => r.model === model)) {
    const sizeCols = form.blocks[fr.block].sizeCols;
    const cells: Record<string, CellResult | null> = {};
    for (const { size } of sizeCols) {
      const key = makeKey(fr.model, fr.color, size);
      if (!stock.has(key) && !sales.has(key)) {
        cells[size] = null;
        continue;
      }
      const cur = stock.get(key) ?? 0;
      const qty = sales.get(key) ?? 0;
      const e = stats.get(key);
      const recs = e ? (e.zz.length > 0 ? e.zz : e.common) : undefined;

      let oos: number;
      let note: string | undefined;
      if (recs && recs.length > 0) {
        oos = countOosDays(recs, startDay, endDay);
      } else {
        oos = cur <= 0 ? periodDays : 0;
        note = '통계지원 기록 없음';
      }
      const soldDays = periodDays - oos;
      const pack = st.pack[size] > 0 ? st.pack[size] : defaultPack(size);

      if (soldDays <= 0) {
        cells[size] = {
          stock: cur,
          qty,
          oosDays: oos,
          soldDays: 0,
          daily: null,
          forecastRemain: null,
          leftover: null,
          nextForecast: null,
          need: null,
          pack,
          order: 0,
          status: 'check',
          note: recs && recs.length > 0
            ? `판매일수 0 (${e && e.zz.length > 0 ? 'ZZ' : '공용'} 이력 ${recs.length}건: ${dayToISO(recs[0].day)}=${recs[0].qty} ~ ${dayToISO(recs[recs.length - 1].day)}=${recs[recs.length - 1].qty}, 기간 ${period.start}~${period.end})`
            : '확인필요(이력 없음)',
        };
        continue;
      }
      const daily = qty / soldDays;

      // ----- 중간 입고 반영 방식: 시즌 월만 소진, 입고일에 재고 가산, 재고는 0 아래로 안 내려감 -----
      if (tl && inbound) {
        const byDay = new Map<number, number>();
        const used: { day: number; qty: number }[] = [];
        let s = cur;
        for (const r of inbound.get(key) ?? []) {
          if (r.day < tl.today || r.day >= tl.targetStartDay) continue;
          used.push(r);
          if (r.day === tl.today) s += r.qty;
          else byDay.set(r.day, (byDay.get(r.day) ?? 0) + r.qty);
        }
        let demand = 0;
        let short = 0;
        let firstShort = -1;
        let lastShort = -1;
        for (let i = 0; i < tl.fac.length; i++) {
          const d = tl.today + 1 + i;
          const add = byDay.get(d);
          if (add) s += add;
          const f = tl.fac[i];
          if (!f) continue;
          const sell = daily * f;
          demand += sell;
          if (s >= sell) s -= sell;
          else {
            short++;
            if (firstShort < 0) firstShort = d;
            lastShort = d;
            s = 0;
          }
        }
        const nf = daily * targetDays * growth;
        const nd = nf - s;
        const od = nd > 1e-9 ? Math.ceil(nd / pack - 1e-9) * pack : 0;
        used.sort((a, b) => a.day - b.day);
        const parts: string[] = [];
        if (used.length > 0)
          parts.push(
            '중간입고 ' +
              used.map((u) => `+${u.qty}(${dayToISO(u.day)})`).join(', ')
          );
        if (short > 0)
          parts.push(
            `입고 전 품절 약 ${short}일 예상(${dayToISO(firstShort)}~${dayToISO(lastShort)})`
          );
        if (note) parts.push(note);
        cells[size] = {
          stock: cur,
          qty,
          oosDays: oos,
          soldDays,
          daily,
          forecastRemain: demand,
          leftover: s,
          nextForecast: nf,
          need: nd,
          pack,
          order: od,
          status: 'ok',
          note: parts.length > 0 ? parts.join(' / ') : undefined,
        };
        continue;
      }

      // 시즌 구간별 계수 반영: 올해 시즌 ×1.0, 다음 시즌 ×성장계수
      const forecastRemain = daily * tlAll.weighted;
      // 남는 재고: 마이너스면 "시즌 끝나기 전에 부족해질 양" (표시용)
      const leftover = cur - forecastRemain;
      const nextForecast = daily * targetDays * growth;
      // 부족분(마이너스)은 이미 놓친 판매이므로 발주에 더하지 않고, 플러스만 차감한다
      const usable = Math.max(0, leftover);
      const need = nextForecast - usable;
      const order = need > 1e-9 ? Math.ceil(need / pack - 1e-9) * pack : 0;
      cells[size] = {
        stock: cur,
        qty,
        oosDays: oos,
        soldDays,
        daily,
        forecastRemain,
        leftover,
        nextForecast,
        need,
        pack,
        order,
        status: 'ok',
        note,
      };
    }
    rows.push({
      rowIndex: fr.rowIndex,
      block: fr.block,
      code: fr.code,
      color: fr.color,
      cells,
    });
  }
  return { ...base, rows };
}