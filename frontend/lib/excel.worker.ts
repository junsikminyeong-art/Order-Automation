/// <reference lib="webworker" />
import * as XLSX from 'xlsx';

type Req = { id: number; buf: ArrayBuffer };

self.onmessage = (e: MessageEvent<Req>) => {
  const { id, buf } = e.data;
  try {
    const wb = XLSX.read(buf, {
      type: 'array',
      dense: true,
      cellFormula: false,
      cellHTML: false,
      cellNF: false,
      cellStyles: false,
      cellText: false,
      sheetStubs: false,
    });
    const sheetName = wb.SheetNames[0];
    const ws = wb.Sheets[sheetName];
    const aoa = XLSX.utils.sheet_to_json<any[]>(ws, {
      header: 1,
      defval: '',
      raw: true,
    });
    // 메인 스레드가 받을 때(구조화 복사) 막히지 않도록 뒤쪽 빈 셀/빈 행을 워커에서 미리 제거
    for (const row of aoa) {
      let n = row.length;
      while (n > 0 && (row[n - 1] === '' || row[n - 1] == null)) n--;
      if (n !== row.length) row.length = n;
    }
    let last = aoa.length;
    while (last > 0 && aoa[last - 1].length === 0) last--;
    if (last !== aoa.length) aoa.length = last;
    (self as unknown as Worker).postMessage({ id, ok: true, aoa, sheetName });
  } catch (err: any) {
    (self as unknown as Worker).postMessage({
      id,
      ok: false,
      error: err?.message ?? String(err),
    });
  }
};
