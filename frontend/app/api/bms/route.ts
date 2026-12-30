import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 허용된 API만 호출 (임의 주소 중계 방지)
const PATHS: Record<string, string> = {
  sales: '/po/ReqPocalList',
  stock: '/product/ReqGdsStock',
  log: '/product/ReqGdsStockLog',
};

const fail = (msg: string, status = 500) =>
  NextResponse.json({ error: msg }, { status });

// BMS 호출 대기열: 여러 사용자가 동시에 눌러도 BMS에는 한 번에 한 건씩만 나간다(가이드 3번).
// 앞 호출의 응답(또는 오류)이 끝난 뒤에 다음 호출을 시작한다.
const g = globalThis as any;
let queueTail: Promise<unknown> = g.__bmsQueueTail ?? Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queueTail.then(task, task);
  queueTail = run.catch(() => undefined);
  g.__bmsQueueTail = queueTail;
  return run;
}

// 대기 현황: 줄에 서 있는(실행 중 포함) 요청 수와 최근 평균 처리시간(ms)
if (g.__bmsPending === undefined) g.__bmsPending = 0;
if (g.__bmsAvgMs === undefined) g.__bmsAvgMs = 1500;

export async function GET() {
  return Response.json({ pending: g.__bmsPending, avgMs: Math.round(g.__bmsAvgMs) });
}

// 응답 캐시: 같은 조회(API 종류 + 모델 + 조회기간 등 요청 내용)가 다시 오면 BMS를 부르지 않고 저장해 둔 값을 준다.
// 모델, 기간, API 종류 중 하나라도 다르면 키가 달라서 새로 조회한다. 성공한 응답만 저장한다.
// 캐시 대상은 판매수량 API(sales)뿐이고 저장 시간은 10분이다. 다른 API는 항상 BMS를 호출한다.
const TTL_MS: Record<string, number> = {
  sales: 10 * 60 * 1000, // 판매수량 API만 캐시, 10분
};
const CACHE_MAX = 500;
if (!g.__bmsCache) g.__bmsCache = new Map<string, { at: number; list: any[] }>();
const cache: Map<string, { at: number; list: any[] }> = g.__bmsCache;

function cacheKey(payload: any): string {
  const models = Array.isArray(payload?.models)
    ? payload.models.map((m: any) => String(m).toUpperCase()).sort()
    : [];
  const body = payload?.body ?? {};
  const sortedBody = Object.keys(body)
    .sort()
    .map((k) => `${k}=${JSON.stringify(body[k])}`)
    .join('&');
  return `${String(payload?.type)}|${models.join(',')}|${sortedBody}`;
}

export async function POST(req: NextRequest) {
  g.__bmsPending += 1;
  try {
    // 본문은 한 번만 읽을 수 있어서 먼저 읽고, handle에는 복제본을 넘긴다.
    let payload: any = null;
    try {
      payload = await req.clone().json();
    } catch {
      payload = null;
    }
    const type = String(payload?.type);
    const key = payload && TTL_MS[type] ? cacheKey(payload) : '';

    return await enqueue(async () => {
      // 대기열 안에서 확인해야, 같은 조회가 동시에 와도 앞 요청이 끝난 뒤 캐시를 쓴다.
      if (key) {
        const hit = cache.get(key);
        if (hit && Date.now() - hit.at < TTL_MS[type]) {
          return NextResponse.json({ list: hit.list, cached: true, cachedAt: hit.at });
        }
      }
      const t0 = Date.now();
      try {
        const res = await handle(req);
        if (key && res.ok) {
          try {
            const data = await res.clone().json();
            if (Array.isArray(data?.list)) {
              if (cache.size >= CACHE_MAX) {
                const oldest = cache.keys().next().value;
                if (oldest !== undefined) cache.delete(oldest);
              }
              cache.set(key, { at: Date.now(), list: data.list });
            }
          } catch {
            /* 캐시 저장 실패는 무시 */
          }
        }
        return res;
      } finally {
        g.__bmsAvgMs = g.__bmsAvgMs * 0.7 + (Date.now() - t0) * 0.3;
      }
    });
  } finally {
    g.__bmsPending = Math.max(0, g.__bmsPending - 1);
  }
}

async function handle(req: NextRequest) {
  const usr = (process.env.BMS_USR_ID ?? '').trim();
  const key = (process.env.BMS_API_KEY ?? '').trim();
  const base = (process.env.BMS_BASE_URL ?? '').trim().replace(/\/+$/, '');

  if (!usr || !key || !base)
    return fail(
      '.env.local에 BMS_USR_ID, BMS_API_KEY, BMS_BASE_URL을 입력한 뒤 서버를 다시 시작해 주세요.'
    );
  if (usr.includes('본인') || key.includes('발급받은'))
    return fail(
      '.env.local에 예시 글자가 그대로 있습니다. 실제 BMS 아이디와 API 키로 바꾼 뒤 서버를 다시 시작해 주세요.'
    );

  let payload: any;
  try {
    payload = await req.json();
  } catch {
    return fail('요청 형식이 올바르지 않습니다.', 400);
  }

  const path = PATHS[String(payload?.type)];
  if (!path) return fail('지원하지 않는 요청입니다.', 400);
  const models: string[] = Array.isArray(payload?.models)
    ? payload.models.map((m: any) => String(m).toUpperCase())
    : [];

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60000); // 응답 30초 이상 권장
  try {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-BMS-USR-ID': usr,
        'X-BMS-API-KEY': key,
      },
      body: JSON.stringify(payload.body ?? {}),
      signal: ctrl.signal,
      cache: 'no-store',
    });

    if (res.status === 403)
      return fail(
        '403 Forbidden: 사내 또는 허용된 서버에서만 BMS API에 접근할 수 있습니다.',
        502
      );

    const text = await res.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      return fail(
        `BMS 응답을 해석하지 못했습니다 (HTTP ${res.status}). 주소(BMS_BASE_URL)를 확인해 주세요.`,
        502
      );
    }

    if (json.resultCd !== 'S') {
      const detail = String(json.resultDetail ?? '');
      if (detail.includes('조회 결과가 없'))
        return NextResponse.json({ list: [] });
      return fail(`BMS 오류: ${detail || '알 수 없는 오류'}`, 502);
    }

    let list: any[] = Array.isArray(json?.data?.list) ? json.data.list : [];
    if (models.length > 0) {
      list = list.filter((x) => {
        const code = String(x?.model ?? '').toUpperCase();
        return models.some((m) => code.includes(`-${m}-`));
      });
    }
    return NextResponse.json({ list });
  } catch (e: any) {
    if (e?.name === 'AbortError')
      return fail('BMS 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.', 504);
    return fail(
      `BMS에 연결하지 못했습니다: ${e?.message ?? e}. 사내망 연결을 확인해 주세요.`,
      502
    );
  } finally {
    clearTimeout(timer);
  }
}