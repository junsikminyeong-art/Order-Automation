import { StatEntry } from '@/types';
import { makeKey, splitCode } from './parse';

async function callBms(
  type: 'sales' | 'stock' | 'log',
  body: Record<string, string>,
  models: string[]
): Promise<any[]> {
  const res = await fetch('/api/bms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, body, models }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json || json.error)
    throw new Error(json?.error ?? `BMS 호출 실패 (HTTP ${res.status})`);
  return json.list as any[];
}

const num = (v: any): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  return isNaN(n) ? null : n;
};

const toDay = (v: any): number | null => {
  const m = String(v ?? '').match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
  if (!m) return null;
  return Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000);
};

/** 현재고: ZZ/공용 합산 (useStock) */
export async function fetchStock(
  models: string[],
  stDd: string
): Promise<Map<string, number>> {
  const list = await callBms('stock', { stDd }, models);
  const map = new Map<string, number>();
  for (const it of list) {
    const n = num(it.useStock);
    if (n === null) continue;
    const { model, color } = splitCode(String(it.model), true);
    const key = makeKey(model, color, String(it.unitNm));
    map.set(key, (map.get(key) ?? 0) + n);
  }
  return map;
}

/** 판매수량(1기): ZZ/공용 합산 (salesQty) */
export async function fetchSales(
  model: string,
  stDd: string,
  endDd: string
): Promise<Map<string, number>> {
  const list = await callBms(
    'sales',
    { stDd, endDd, modelGrp: model },
    [model]
  );
  const map = new Map<string, number>();
  for (const it of list) {
    const n = num(it.salesQty);
    if (n === null) continue;
    const { model: m, color } = splitCode(String(it.model));
    const key = makeKey(m, color, String(it.unitNm));
    map.set(key, (map.get(key) ?? 0) + n);
  }
  return map;
}

/** 품절이력(재고변동): endUsestock 사용. into에 모델별 결과를 누적 */
export async function fetchStats(
  model: string,
  stDd: string,
  endDd: string,
  into: Map<string, StatEntry>
): Promise<void> {
  const list = await callBms(
    'log',
    { stDd, endDd, modelGrp: model },
    [model]
  );
  const touched = new Set<string>();
  for (const it of list) {
    const day = toDay(it.stockDd);
    const qty = num(it.endUsestock);
    if (day === null || qty === null) continue;
    const { model: m, color, isZZ } = splitCode(String(it.model));
    const key = makeKey(m, color, String(it.unitNm));
    let e = into.get(key);
    if (!e) {
      e = { zz: [], common: [] };
      into.set(key, e);
    }
    (isZZ ? e.zz : e.common).push({ day, qty });
    touched.add(key);
  }
  touched.forEach((k) => {
    const e = into.get(k)!;
    e.zz.sort((a, b) => a.day - b.day);
    e.common.sort((a, b) => a.day - b.day);
  });
}

/** 현재고에 없고 판매도 0인 사이즈(존재하지 않는 사이즈)는 제외 */
export function pruneSales(
  sales: Map<string, number>,
  stock: Map<string, number>
): Map<string, number> {
  const out = new Map<string, number>();
  sales.forEach((v, k) => {
    if (v > 0 || stock.has(k)) out.set(k, v);
  });
  return out;
}
