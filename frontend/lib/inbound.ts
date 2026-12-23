import { InboundEntry, InboundFile } from '@/types';
import { makeKey, splitCode, SIZE_RE } from './parse';

const norm = (v: any) =>
  String(v ?? '')
    .replace(/\s+/g, '')
    .replace(/／/g, '/')
    .toUpperCase();

const CODE_RE = /^[A-Z]+-[A-Z0-9]+-[A-Z0-9-]+$/;

function parseDay(v: any): number | null {
  if (typeof v === 'number') return Math.floor(v) - 25569;
  const s = String(v ?? '').trim();
  const m = s.match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
  if (!m) return null;
  return Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000);
}

function toNum(v: any): number | null {
  if (typeof v === 'number') return v;
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (s === '') return null;
  const n = Number(s.replace(/,/g, ''));
  return isNaN(n) ? null : n;
}

/**
 * 입고내역 엑셀 읽기.
 * - 날짜 구간(INPUTDD: ...)이 여러 개 있어도 줄마다 B열 "입고예정일"을 읽는다.
 * - 미국직출 열이 1인 줄은 제외한다 (0인 줄만 우리 입고).
 * - 사이즈마다 [예정][완료] 두 칸: 완료에 값이 있으면 완료, 비어 있으면 예정.
 */
export function parseInbound(fileName: string, aoa: any[][]): InboundFile {
  const entries: InboundEntry[] = [];
  let usSkipped = 0;
  let rowCount = 0;

  let cModel = -1;
  let cDate = -1;
  let cUs = -1;
  let sizeCols: { size: string; col: number }[] = [];
  let sectionDay: number | null = null;

  for (let r = 0; r < aoa.length; r++) {
    const row = aoa[r] ?? [];

    // 헤더 행: "모델명" 칸이 있는 행
    const mc = row.findIndex((x) => norm(x) === '모델명');
    if (mc >= 0) {
      cModel = mc;
      cDate = row.findIndex((x) => norm(x) === '입고예정일');
      cUs = row.findIndex((x) => norm(x).startsWith('미국'));
      sizeCols = [];
      row.forEach((v, col) => {
        const s = norm(v);
        if (SIZE_RE.test(s)) sizeCols.push({ size: s, col });
      });
      continue;
    }

    // 구간 제목: INPUTDD: 2025-12-11 - 10 rows
    const first = String(row[0] ?? '');
    const sec = first.match(/INPUTDD\s*:\s*(\d{4}-\d{1,2}-\d{1,2})/i);
    if (sec) {
      sectionDay = parseDay(sec[1]);
      continue;
    }

    if (cModel < 0 || sizeCols.length === 0) continue;
    const code = String(row[cModel] ?? '').trim().toUpperCase();
    if (!CODE_RE.test(code)) continue; // 소계/합계/빈 줄

    rowCount++;
    if (cUs >= 0 && String(row[cUs] ?? '').trim() === '1') {
      usSkipped++;
      continue;
    }
    const day = (cDate >= 0 ? parseDay(row[cDate]) : null) ?? sectionDay;
    if (day === null) continue;

    const { model, color } = splitCode(code, true);
    for (const { size, col } of sizeCols) {
      const done = toNum(row[col + 1]);
      const plan = toNum(row[col]);
      const qty = done !== null ? done : plan;
      if (qty === null || qty <= 0) continue;
      entries.push({ key: makeKey(model, color, size), model, day, qty });
    }
  }

  if (rowCount === 0 && entries.length === 0)
    throw new Error(
      `${fileName}: 입고내역 형식을 찾지 못했습니다. "모델명" 열과 사이즈 헤더(예: 28W/30L)가 있는 입고내역 파일인지 확인해 주세요.`
    );

  const days = Array.from(new Set(entries.map((e) => e.day))).sort(
    (a, b) => a - b
  );
  return { name: fileName, entries, days, rowCount, usSkipped };
}
