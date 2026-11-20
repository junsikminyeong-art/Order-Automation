// lib/stockHistory.ts
import * as XLSX from "xlsx";

interface StockRecord {
  fullCode: string;
  model: string;
  color: string;
  size: string;
  date: Date;
  qty: number;
}

type OutOfStockResult = {
  [model: string]: {
    [color: string]: {
      [size: string]: number;
    };
  };
};

const MS_PER_DAY = 1000 * 60 * 60 * 24;

function toDateOnly(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function parseExcelDate(value: any): Date | null {
  if (value === null || value === undefined || value === "") return null;

  // 엑셀 날짜 serial number
  if (typeof value === "number") {
    const utcDays = Math.floor(value - 25569);
    const utcValue = utcDays * MS_PER_DAY;
    const date = new Date(utcValue);
    return toDateOnly(date);
  }

  const str = String(value).trim();
  if (!str) return null;

  // "2025-10-15 00:00:00" 또는 "2025-10-15" 대응
  const match = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);

    if (!year || !month || !day) return null;
    return new Date(year, month - 1, day);
  }

  const date = new Date(str);
  if (isNaN(date.getTime())) return null;

  return toDateOnly(date);
}

function parseQty(value: any): number | null {
  if (value === null || value === undefined || value === "") return null;

  const num = Number(String(value).replace(/,/g, "").trim());
  if (Number.isNaN(num)) return null;

  return num;
}

function isInSeasonMonth(
  date: Date,
  seasonStart: number | null,
  seasonEnd: number | null
): boolean {
  if (seasonStart === null || seasonEnd === null) return true;

  const month = date.getMonth() + 1;

  // 예: 3~8월
  if (seasonStart <= seasonEnd) {
    return month >= seasonStart && month <= seasonEnd;
  }

  // 예: 10~1월처럼 연도 넘어가는 시즌
  return month >= seasonStart || month <= seasonEnd;
}

function getSeasonEndExclusiveFromDate(
  date: Date,
  seasonStart: number,
  seasonEnd: number
): Date {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;

  // 종료월의 다음 달 1일을 exclusive end로 사용
  // 예: seasonEnd = 1이면 2월 1일
  if (seasonStart <= seasonEnd) {
    return new Date(year, seasonEnd, 1);
  }

  // 10~1월처럼 연도 넘어가는 시즌
  // 현재 날짜가 1월이면 해당 연도의 2월 1일
  if (month <= seasonEnd) {
    return new Date(year, seasonEnd, 1);
  }

  // 현재 날짜가 10~12월이면 다음 연도의 2월 1일
  return new Date(year + 1, seasonEnd, 1);
}

function countOutOfStockDaysBetween(
  start: Date,
  endExclusive: Date,
  seasonStart: number | null,
  seasonEnd: number | null
): number {
  let count = 0;
  let current = toDateOnly(start);
  const end = toDateOnly(endExclusive);

  while (current < end) {
    if (isInSeasonMonth(current, seasonStart, seasonEnd)) {
      count++;
    }

    current = addDays(current, 1);
  }

  return count;
}

/**
 * 재고이력 엑셀 파싱
 *
 * 업로드 파일 컬럼:
 * A열 모델명 = 풀코드 예: CQ-HLP005-ZZBLK
 * B열 단품명 = 사이즈 예: 30W/30L
 * C열 현재고 = 무시
 * D열 재고변동일자
 * E열 재고수량 = 품절 판단 기준
 */
function parseStockHistory(workbook: XLSX.WorkBook): StockRecord[] {
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const raw: any[][] = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: "",
  });

  const records: StockRecord[] = [];
  if (raw.length < 2) return records;

  for (let r = 1; r < raw.length; r++) {
    const row = raw[r];

    // A열 모델명
    const fullCode = String(row[0] ?? "").trim();

    // B열 단품명 = 사이즈
    const size = String(row[1] ?? "").trim();

    // D열 재고변동일자
    const dateVal = row[3];

    // E열 재고수량
    const qty = parseQty(row[4]);

    if (!fullCode || !fullCode.includes("-") || !size) continue;
    if (qty === null) continue;

    const date = parseExcelDate(dateVal);
    if (!date) continue;

    const parts = fullCode.split("-");
    const model = parts[1] || "";
    const color = parts.slice(2).join("-") || "";

    if (!model || !color) continue;

    records.push({
      fullCode,
      model,
      color,
      size,
      date,
      qty,
    });
  }

  return records;
}

/**
 * 품절기간 자동 계산
 *
 * @param workbook 재고이력 엑셀
 * @param seasonStart 시즌 시작월 (1~12), null이면 전체 기간
 * @param seasonEnd 시즌 종료월 (1~12), null이면 전체 기간
 * @param salesMonths 판매데이터 기간 (개월) - 현재 계산에서는 보관용 파라미터
 * @returns 모델 > 색상 > 사이즈 > 품절일수
 */
export function calculateOutOfStock(
  workbook: XLSX.WorkBook,
  seasonStart: number | null,
  seasonEnd: number | null,
  salesMonths: number = 12
): OutOfStockResult {
  const records = parseStockHistory(workbook);
  if (records.length === 0) return {};

  // 전체 파일의 마지막 날짜
  // 시즌 없는 전체 기간 계산 시 마지막 0 상태를 어디까지 볼지 정하기 위해 사용
  const maxRecordDate = records.reduce((max, rec) => {
    return rec.date > max ? rec.date : max;
  }, records[0].date);

  // 모델+색상+사이즈별 그룹핑
  const groups = new Map<string, StockRecord[]>();

  for (const rec of records) {
    const key = `${rec.model}||${rec.color}||${rec.size}`;
    const list = groups.get(key) || [];
    list.push(rec);
    groups.set(key, list);
  }

  const result: OutOfStockResult = {};

  for (const [key, recs] of groups) {
    const [model, color, size] = key.split("||");

    // 날짜순 정렬
    recs.sort((a, b) => a.date.getTime() - b.date.getTime());

    let outOfStockDays = 0;

    for (let i = 0; i < recs.length; i++) {
      const currentRec = recs[i];

      // 재고수량 0일 때만 품절로 계산
      if (currentRec.qty !== 0) continue;

      const start = currentRec.date;

      let endExclusive: Date;

      if (i < recs.length - 1) {
        // 다음 재고변동일 전날까지 품절
        // 예: 1/23 0, 1/29 1이면 1/23~1/28 품절
        endExclusive = recs[i + 1].date;
      } else {
        // 마지막 레코드가 0인 경우
        if (seasonStart !== null && seasonEnd !== null) {
          // 현재 날짜가 아니라, 해당 레코드 기준 시즌 종료일까지 계산
          // 예: 시즌 10~1, 마지막 2026-01-30 0이면 2026-02-01 전까지 계산
          endExclusive = getSeasonEndExclusiveFromDate(
            start,
            seasonStart,
            seasonEnd
          );
        } else {
          // 시즌 설정이 없으면 파일의 마지막 날짜 하루 뒤까지만 계산
          endExclusive = addDays(maxRecordDate, 1);
        }
      }

      if (endExclusive <= start) continue;

      outOfStockDays += countOutOfStockDaysBetween(
        start,
        endExclusive,
        seasonStart,
        seasonEnd
      );
    }

    if (!result[model]) result[model] = {};
    if (!result[model][color]) result[model][color] = {};

    // 품절 "일수" 저장
    result[model][color][size] = Math.round(outOfStockDays);
  }

  return result;
}