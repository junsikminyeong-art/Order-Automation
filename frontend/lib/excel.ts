import * as XLSX from 'xlsx';
import { ExcelInfo } from '@/types';

type Result = { aoa: any[][]; sheetName: string };

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<
  number,
  { resolve: (r: Result) => void; reject: (e: Error) => void }
>();

function getWorker(): Worker | null {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    const w = new Worker(new URL('./excel.worker.ts', import.meta.url));
    w.onmessage = (e: MessageEvent) => {
      const { id, ok, aoa, sheetName, error } = e.data;
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      if (ok) p.resolve({ aoa, sheetName });
      else p.reject(new Error(error));
    };
    w.onerror = () => {
      // 워커 실패 시 대기 중인 요청을 모두 실패 처리하고 다음부터는 메인 스레드로 대체
      pending.forEach((p) => p.reject(new Error('WORKER_FAILED')));
      pending.clear();
      w.terminate();
      worker = null;
      workerBroken = true;
    };
    worker = w;
    return w;
  } catch {
    workerBroken = true;
    return null;
  }
}

let workerBroken = false;

/** 메인 스레드 파싱 (워커를 못 쓸 때의 대체 경로) */
function parseOnMain(buf: ArrayBuffer): Result {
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
  return { aoa, sheetName };
}

export async function readAoa(file: File): Promise<Result> {
  const buf = await file.arrayBuffer();
  const w = workerBroken ? null : getWorker();
  if (!w) return parseOnMain(buf);

  try {
    return await new Promise<Result>((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      // 버퍼 소유권을 워커로 넘겨 복사 비용 제거
      w.postMessage({ id, buf }, [buf]);
    });
  } catch (e: any) {
    if (e?.message === 'WORKER_FAILED') {
      // 버퍼는 이미 넘어갔으니 파일을 다시 읽어 메인에서 처리
      return parseOnMain(await file.arrayBuffer());
    }
    throw e;
  }
}

export async function readExcel(file: File): Promise<ExcelInfo> {
  const { aoa, sheetName } = await readAoa(file);
  return { fileName: file.name, sheetName, rowCount: aoa.length };
}
