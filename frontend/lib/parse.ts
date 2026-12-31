import { FormBlock, FormRow, OrderForm, StatEntry, StatRec } from '@/types';

/** 헤더 비교용: 공백/줄바꿈 제거 + 대문자 + 전각 슬래시 정규화 */
const norm = (v: any) =>
  String(v ?? '')
    .replace(/\s+/g, '')
    .replace(/／/g, '/')
    .toUpperCase();

// 28W/30L 형태 + 알파벳 사이즈(XS, S, M, L, XL, 2XL, 3XL, 4XL, FREE 등) + 신발 mm 사이즈(100~349, 예: 250, 255)
export const SIZE_RE =
  /^(\d+W\/\d+L|[2-9]?X{0,3}[SML]|XS|\d?XL|XXL|XXXL|F|FREE|FR|OS|ONESIZE|[1-3]\d{2})$/;
const CODE_RE = /^[A-Z]+-[A-Z0-9]+-[A-Z0-9-]+$/;

export function splitCode(
  code: string,
  stripJP = false
): {
  model: string;
  color: string;
  isZZ: boolean;
} {
  const parts = String(code).trim().toUpperCase().split('-');
  let model = '';
  let color = '';
  if (parts.length >= 3) {
    model = parts[1];
    color = parts.slice(2).join('-');
  } else if (parts.length === 2) {
    model = parts[0];
    color = parts[1];
  } else {
    model = parts[0];
  }
  const isZZ = color.startsWith('ZZ');
  if (isZZ) color = color.slice(2);
  // 현재고 합산용: JP 코드(JPBLK 등)도 같은 색상으로 합침
  if (stripJP && color.startsWith('JP') && color.length > 2)
    color = color.slice(2);
  return { model, color, isZZ };
}

export const makeKey = (model: string, color: string, size: string) =>
  `${model}|${color}|${norm(size)}`;

function parseNum(v: any): number | null {
  if (typeof v === 'number') return v;
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (s === '') return null;
  if (s === '품절') return 0;
  const n = Number(s.replace(/,/g, ''));
  return isNaN(n) ? null : n;
}

/** 발주양식: Color 헤더가 여러 번 나오면 블록으로 분리 */
export function parseOrderForm(fileName: string, aoa: any[][]): OrderForm {
  const blocks: FormBlock[] = [];
  const rows: FormRow[] = [];
  let cur = -1;

  for (let r = 0; r < aoa.length; r++) {
    const row = aoa[r];
    const c = row.findIndex((x) => norm(x) === 'COLOR');
    if (c >= 0) {
      const sizeCols: { size: string; col: number }[] = [];
      row.forEach((v, col) => {
        const s = norm(v);
        if (SIZE_RE.test(s)) sizeCols.push({ size: s, col });
      });
      blocks.push({ headerRow: r, colorCol: c, sizeCols });
      cur = blocks.length - 1;
      continue;
    }
    if (cur < 0) continue;
    const code = String(row[blocks[cur].colorCol] ?? '').trim();
    if (!code) continue;
    const { model, color } = splitCode(code);
    rows.push({ rowIndex: r, block: cur, code, model, color });
  }

  if (blocks.length === 0)
    throw new Error('발주양식에서 "Color" 헤더를 찾지 못했습니다.');
  return { fileName, aoa, blocks, rows };
}

/** 한 행에서 CQ-모델-색상 형태의 값을 찾아 열 번호를 돌려준다 */
function findCodeCol(row: any[]): number {
  return row.findIndex((x) => CODE_RE.test(String(x ?? '').trim().toUpperCase()));
}

/** 상품조회(현재고): ZZ/공용 합산. 한 건도 못 읽으면 진단 정보와 함께 에러 */
export function parseStock(
  aoa: any[][],
  fileName = '현재고 파일'
): Map<string, number> {
  const map = new Map<string, number>();
  const scanEnd = Math.min(aoa.length, 60);

  // 1) PR별칭 헤더 행 찾기
  let h = -1;
  let prCol = -1;
  for (let r = 0; r < scanEnd; r++) {
    const c = (aoa[r] ?? []).findIndex((x) => norm(x).includes('PR별칭'));
    if (c >= 0) {
      h = r;
      prCol = c;
      break;
    }
  }

  // 2) 사이즈 헤더: 헤더 근처 줄(위 2줄 ~ 아래 1줄) 중 사이즈가 가장 많은 줄 사용
  const from = h >= 0 ? Math.max(0, h - 2) : 0;
  const to = h >= 0 ? Math.min(aoa.length - 1, h + 1) : scanEnd - 1;
  let sizeRow = -1;
  let sizeCols: { size: string; col: number }[] = [];
  for (let r = from; r <= to; r++) {
    const cols: { size: string; col: number }[] = [];
    (aoa[r] ?? []).forEach((v, col) => {
      const s = norm(v);
      if (SIZE_RE.test(s)) cols.push({ size: s, col });
    });
    if (cols.length > sizeCols.length) {
      sizeCols = cols;
      sizeRow = r;
    }
  }

  // 3) PR별칭 헤더가 없으면 코드 값이 있는 첫 행을 데이터 시작으로 본다
  let start = h >= 0 ? h + 1 : -1;
  if (h < 0) {
    for (let r = 0; r < scanEnd; r++) {
      const c = findCodeCol(aoa[r] ?? []);
      if (c >= 0) {
        start = r;
        prCol = c;
        break;
      }
    }
  }

  // 진단 정보 (에러 메시지용)
  const firstSizes = sizeCols.slice(0, 3).map((x) => x.size).join(', ') || '없음';
  const diag = `[진단] PR별칭 행=${h >= 0 ? h + 1 : '없음'}행 / PR열=${prCol} / 사이즈 헤더=${sizeCols.length}개(${firstSizes}, 사이즈행=${sizeRow >= 0 ? sizeRow + 1 : '없음'})`;

  if (start < 0 || prCol < 0)
    throw new Error(
      `${fileName}: "PR별칭" 열 또는 CQ-모델-색상 형태의 코드를 찾지 못했습니다. 상품조회(그리드 데이터) 파일이 맞는지 확인해 주세요. ${diag}`
    );
  if (sizeCols.length === 0)
    throw new Error(
      `${fileName}: 사이즈 헤더(예: 28W/30L)를 찾지 못했습니다. ${diag}`
    );

  // 4) 데이터 행 읽기
  let rowsWithCode = 0;
  let firstCode = '';
  for (let r = start; r < aoa.length; r++) {
    const row = aoa[r] ?? [];
    let code = String(row[prCol] ?? '').trim().toUpperCase();
    if (!CODE_RE.test(code)) {
      const c = findCodeCol(row);
      if (c < 0) continue;
      code = String(row[c]).trim().toUpperCase();
    }
    rowsWithCode++;
    if (!firstCode) firstCode = code;
    const { model, color } = splitCode(code, true);
    for (const { size, col } of sizeCols) {
      const n = parseNum(row[col]);
      if (n === null) continue;
      const key = makeKey(model, color, size);
      map.set(key, (map.get(key) ?? 0) + n);
    }
  }

  if (map.size === 0)
    throw new Error(
      `${fileName}: 재고 값을 한 건도 읽지 못했습니다. ${diag} / 코드 행=${rowsWithCode}개 / 첫 코드=${firstCode || '없음'}. 첫 번째 시트가 상품조회 데이터인지 확인해 주세요.`
    );
  return map;
}

/** 판매수량 (1기만, ZZ/공용 합산) */
export function parseSales(aoa: any[][], model: string): Map<string, number> {
  const map = new Map<string, number>();
  if (aoa.length < 3) return map;
  const top: string[] = [];
  let last = '';
  const width = Math.max(aoa[0].length, aoa[1].length);
  for (let c = 0; c < width; c++) {
    const v = norm(aoa[0][c]);
    if (v) last = v;
    top.push(last);
  }
  const cols: { size: string; col: number }[] = [];
  for (let c = 0; c < width; c++) {
    const sub = String(aoa[1][c] ?? '').trim();
    if (sub.startsWith('1기') && SIZE_RE.test(top[c]))
      cols.push({ size: top[c], col: c });
  }
  const m = model.toUpperCase();
  for (let r = 2; r < aoa.length; r++) {
    const raw = String(aoa[r][0] ?? '').trim().toUpperCase();
    if (!raw || raw === '합계') continue;
    const color = raw.startsWith('ZZ') ? raw.slice(2) : raw;
    for (const { size, col } of cols) {
      const n = parseNum(aoa[r][col]);
      if (n === null) continue;
      const key = makeKey(m, color, size);
      map.set(key, (map.get(key) ?? 0) + n);
    }
  }
  return map;
}

export function detectModelFromFileName(name: string): string {
  const m1 = name.match(/판매수량[_\s-]*([A-Za-z]{2,}\d+[A-Za-z0-9]*)/);
  if (m1) return m1[1].toUpperCase();
  const m2 = name.match(/[A-Za-z]{2,4}\d{2,4}/);
  return m2 ? m2[0].toUpperCase() : '';
}

function parseDay(v: any): number | null {
  if (typeof v === 'number') return Math.floor(v) - 25569;
  const s = String(v ?? '').trim();
  const m = s.match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
  if (!m) return null;
  return Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000);
}

/** 통계지원(재고변동): 키별 ZZ/공용 기록 분리 보관 */
export function parseStats(
  aoa: any[][],
  into?: Map<string, StatEntry>
): Map<string, StatEntry> {
  const map = into ?? new Map<string, StatEntry>();
  let h = -1;
  for (let r = 0; r < Math.min(aoa.length, 30); r++) {
    if (aoa[r].some((x) => norm(x) === '재고변동일자')) {
      h = r;
      break;
    }
  }
  if (h < 0)
    throw new Error('통계지원 파일에서 "재고변동일자" 헤더를 찾지 못했습니다.');
  const header = aoa[h].map((x) => norm(x));
  const cModel = header.indexOf('모델명');
  const cSize = header.indexOf('단품명');
  const cDate = header.indexOf('재고변동일자');
  const cQty = header.indexOf('재고수량');
  for (let r = h + 1; r < aoa.length; r++) {
    const code = String(aoa[r][cModel] ?? '').trim();
    const size = norm(aoa[r][cSize]);
    if (!code || !SIZE_RE.test(size)) continue;
    const day = parseDay(aoa[r][cDate]);
    const qty = parseNum(aoa[r][cQty]);
    if (day === null || qty === null) continue;
    const { model, color, isZZ } = splitCode(code);
    const key = makeKey(model, color, size);
    let e = map.get(key);
    if (!e) {
      e = { zz: [], common: [] };
      map.set(key, e);
    }
    (isZZ ? e.zz : e.common).push({ day, qty } as StatRec);
  }
  map.forEach((e) => {
    e.zz.sort((a, b) => a.day - b.day);
    e.common.sort((a, b) => a.day - b.day);
  });
  return map;
}