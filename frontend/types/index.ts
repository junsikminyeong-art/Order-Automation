export interface ExcelInfo {
  fileName: string;
  sheetName: string;
  rowCount: number;
}

export interface SizeCol {
  size: string;
  col: number;
}

export interface FormBlock {
  headerRow: number;
  colorCol: number;
  sizeCols: SizeCol[];
}

export interface FormRow {
  rowIndex: number;
  block: number;
  code: string;
  model: string;
  color: string;
}

export interface OrderForm {
  fileName: string;
  aoa: any[][];
  blocks: FormBlock[];
  rows: FormRow[];
}

export interface ModelSetting {
  seasonStart: number;
  seasonEnd: number;
  targetStart: string; // YYYY-MM
  targetEnd: string; // YYYY-MM
  pack: Record<string, number>;
}

export interface CellResult {
  stock: number;
  qty: number;
  oosDays: number;
  soldDays: number;
  daily: number | null;
  forecastRemain: number | null;
  leftover: number | null;
  nextForecast: number | null;
  need: number | null;
  pack: number;
  order: number;
  status: 'ok' | 'check';
  note?: string;
}

export interface ResultRow {
  rowIndex: number;
  block: number;
  code: string;
  color: string;
  cells: Record<string, CellResult | null>;
}

export interface RemainSegment {
  from: string;
  to: string;
  days: number;
  factor: number;
}

export interface ModelResult {
  model: string;
  setting: ModelSetting;
  periodStart: string;
  periodEnd: string;
  periodDays: number;
  remainDays: number;
  remainFrom: string; // 잔여기간 시작 (오늘 다음 날, YYYY-MM-DD, 없으면 '')
  remainTo: string; // 잔여기간 끝 (시즌 종료일, YYYY-MM-DD, 없으면 '')
  remainWeighted?: number; // 성장계수 반영 잔여일수 (구간일수 × 계수 합)
  remainSegments?: RemainSegment[]; // 잔여기간 구간별 내역
  targetDays: number;
  growth: number;
  skipped?: string;
  rows: ResultRow[];
}

export interface InboundEntry {
  key: string; // 모델|색상|사이즈 (ZZ/JP 제거)
  model: string;
  day: number; // 입고예정일 (일수)
  qty: number;
}

export interface InboundFile {
  name: string;
  entries: InboundEntry[];
  days: number[]; // 파일 안의 입고일 목록 (오름차순)
  rowCount: number; // 읽은 모델 줄 수 (미국직출 포함)
  usSkipped: number; // 미국직출=1 로 제외한 줄 수
}

export interface StatRec {
  day: number;
  qty: number;
}

export interface StatEntry {
  zz: StatRec[];
  common: StatRec[];
}