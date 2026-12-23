import * as XLSX from 'xlsx';
import { ModelResult, OrderForm } from '@/types';

const r2 = (n: number | null) => (n === null ? '' : Math.round(n * 100) / 100);

const ymLabel = (s: string) => {
  const [y, m] = s.split('-');
  return `${y.slice(2)}년도 ${Number(m)}월`;
};

const okSum = (res: ModelResult) =>
  res.rows.reduce(
    (a, row) =>
      a +
      Object.values(row.cells).reduce(
        (s, c) => s + (c && c.status === 'ok' ? c.order : 0),
        0
      ),
    0
  );

function buildSummarySheet(form: OrderForm, results: ModelResult[]) {
  const ws: any = {};
  const merges: any[] = [];
  const addr = (r: number, c: number) => XLSX.utils.encode_cell({ r, c });
  const put = (r: number, c: number, v: any, f?: string) => {
    if (f) ws[addr(r, c)] = { t: 'n', v, f };
    else if (typeof v === 'number') ws[addr(r, c)] = { t: 'n', v };
    else ws[addr(r, c)] = { t: 's', v: v ?? '' };
  };

  let r = 0;
  let maxCol = 0;
  let firstDataRow = -1;
  let modelCount = 0;
  const totalAddrs: string[] = [];

  for (const res of results) {
    const sizes: string[] = [];
    res.rows.forEach((row) =>
      form.blocks[row.block].sizeCols.forEach((s) => {
        if (!sizes.includes(s.size)) sizes.push(s.size);
      })
    );
    const lastCol = sizes.length + 1;
    maxCol = Math.max(maxCol, lastCol);

    // 제목
    put(r, 0, res.model);
    merges.push({ s: { r, c: 0 }, e: { r, c: lastCol } });
    r++;

    if (res.skipped || sizes.length === 0) {
      put(r, 0, `계산 제외: ${res.skipped ?? '데이터 없음'}`);
      r += 2;
      continue;
    }
    modelCount++;

    // 대상 기간 문구
    put(
      r,
      0,
      `${ymLabel(res.setting.targetStart)} ~ ${ymLabel(
        res.setting.targetEnd
      )} 필요 재고 수량`
    );
    merges.push({ s: { r, c: 0 }, e: { r, c: lastCol } });
    r++;

    // 헤더
    put(r, 0, '모델명');
    sizes.forEach((sz, i) => put(r, i + 1, sz));
    put(r, lastCol, '발주수량');
    r++;

    // 색상별 행
    const dataStart = r;
    if (firstDataRow < 0) firstDataRow = r;
    for (const row of res.rows) {
      put(r, 0, row.code);
      let sum = 0;
      sizes.forEach((sz, i) => {
        const c = row.cells[sz];
        if (c && c.status === 'ok' && c.order > 0) {
          put(r, i + 1, c.order);
          sum += c.order;
        } else if (c && c.status === 'check') {
          put(r, i + 1, '확인필요');
        }
      });
      put(r, lastCol, sum, `SUM(${addr(r, 1)}:${addr(r, lastCol - 1)})`);
      r++;
    }
    const dataEnd = r - 1;

    // 모델별 총발주수량
    put(r, lastCol - 1, '총발주수량');
    put(
      r,
      lastCol,
      okSum(res),
      `SUM(${addr(dataStart, lastCol)}:${addr(dataEnd, lastCol)})`
    );
    totalAddrs.push(addr(r, lastCol));
    r += 2;
  }

  // 전체 총 발주수량
  if (totalAddrs.length > 0) {
    const gc = maxCol + 2;
    const gr = Math.max(firstDataRow, 0);
    const grand = results.reduce((a, res) => a + okSum(res), 0);
    put(gr, gc, `${modelCount}개 모델 총 발주수량`);
    put(gr + 1, gc, grand, `SUM(${totalAddrs.join(',')})`);
    maxCol = gc;
  }

  ws['!ref'] = XLSX.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: Math.max(r, 1), c: maxCol },
  });
  ws['!merges'] = merges;
  ws['!cols'] = [
    { wch: 20 },
    ...Array.from({ length: Math.max(maxCol, 1) }, () => ({ wch: 10 })),
  ];
  return ws;
}

export function exportWorkbook(
  form: OrderForm,
  results: ModelResult[],
  today: string
) {
  const wb = XLSX.utils.book_new();

  // 1) 맨 앞 시트: 발주수량 요약
  XLSX.utils.book_append_sheet(wb, buildSummarySheet(form, results), '발주수량');

  // 2) 모델별 계산 과정 시트
  const metrics: [string, string][] = [
    ['현재고', 'stock'],
    ['품절일수', 'oosDays'],
    ['판매일수', 'soldDays'],
    ['판매수량(1기)', 'qty'],
    ['일 평균 판매량', 'daily'],
    ['잔여기간 예상 판매량', 'forecastRemain'],
    ['시즌 후 남는 재고', 'leftover'],
    ['대상기간 예상 판매량(×성장계수)', 'nextForecast'],
    ['필요 재고', 'need'],
    ['패킹단위', 'pack'],
    ['발주수량', 'order'],
  ];
  for (const res of results) {
    const s = res.setting;
    const sheet: any[][] = [
      [`${res.model} 계산 과정`],
      [
        `기준일 ${today}`,
        `시즌 ${s.seasonStart}~${s.seasonEnd}월`,
        `판매기간 ${res.periodStart}~${res.periodEnd} (${res.periodDays}일)`,
        `잔여일수 ${res.remainDays}일`,
        `대상기간 ${s.targetStart}~${s.targetEnd} (${res.targetDays}일)`,
        `성장계수 ${res.growth}`,
      ],
    ];
    if (res.skipped) sheet.push([`계산 제외: ${res.skipped}`]);
    else {
      const blockIdx = Array.from(new Set(res.rows.map((r) => r.block)));
      for (const [label, field] of metrics) {
        for (const bi of blockIdx) {
          const sizeCols = form.blocks[bi].sizeCols;
          sheet.push([]);
          sheet.push([label, ...sizeCols.map((x) => x.size)]);
          for (const row of res.rows.filter((r) => r.block === bi)) {
            sheet.push([
              row.code,
              ...sizeCols.map(({ size }) => {
                const c = row.cells[size] as any;
                if (!c) return '';
                if (field === 'order' && c.status === 'check') return '확인필요';
                const v = c[field];
                return typeof v === 'number' ? r2(v) : v ?? '';
              }),
            ]);
          }
        }
      }
    }
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet(sheet),
      res.model.slice(0, 31)
    );
  }
  XLSX.writeFile(wb, `발주수량_${today}.xlsx`);
}