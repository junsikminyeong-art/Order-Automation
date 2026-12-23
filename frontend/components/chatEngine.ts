import { ANSWER_COUNT, CONCEPTS, Concept, FACET_LABEL, FLOW_EX, Facet } from './kb';
import { FOLLOWUPS } from './kb/followups';

/* ------------------------------------------------------------------ */
/*  타입                                                                */
/* ------------------------------------------------------------------ */
export interface Chip {
  label: string;
  /** 있으면 개념+면으로 바로 답한다. 없으면 label을 질문 문장으로 보낸다. */
  cid?: string;
  facet?: Facet;
}
export interface Topic {
  cid: string;
  facet: Facet;
}
export interface Answer {
  text: string;
  chips?: Chip[];
  topic?: Topic;
}

/** 처음 쓰는 사람 기준 추천 질문 (사용 순서대로) */
export const START_CHIPS: Chip[] = [
  { label: '📋 처음 쓰는데 어떻게 시작해?', cid: 'guide_start', facet: 'what' },
  { label: '🚚 중간 입고내역은 언제 올려?', cid: 'midin', facet: 'what' },
  { label: '⚠️ 오늘 입고되는 내역이 있으면?', cid: 'midin_today', facet: 'what' },
  { label: '🧮 최종 발주수량은 어떻게 나와?', cid: 'order', facet: 'what' },
  { label: '📊 결과는 어떻게 읽어?', cid: 'guide_result', facet: 'what' },
  { label: '🟡 "확인필요"는 언제 뜨는거야?' },
  { label: '일 평균 판매량은 어떻게 계산하는거야?' },
  { label: '발주 대상이 뭐야?' },
];

/* ------------------------------------------------------------------ */
/*  정규화                                                              */
/* ------------------------------------------------------------------ */
export const norm = (s: string) =>
  s.toLowerCase().replace(/[\s\-_.,?!~'"“”‘’()·:;/\\#*[\]{}]/g, '');

const FILLERS = [
  '알려주세요', '알려줘', '알려', '설명해주세요', '설명해줘', '설명', '해주세요', '해줘', '인가요', '인거야',
  '하는거야', '되는거야', '나오는거야', '궁금해', '궁금', '그럼', '근데', '혹시', '좀', '이란', '라는', '뭔가요',
  '뭐에요', '뭐야', '뭔데', '무엇', '이거', '그거', '어떻게', '왜',
];
const stripFillers = (n: string) => FILLERS.reduce((s, f) => s.split(norm(f)).join(''), n);

const bigrams = (s: string): Set<string> => {
  const out = new Set<string>();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  return out;
};

/* ------------------------------------------------------------------ */
/*  보안 가드                                                           */
/* ------------------------------------------------------------------ */
const SECURITY_WORDS = [
  'api키', 'apikey', 'api토큰', '인증키', '액세스키', '시크릿', 'secret', '토큰', 'token',
  '비밀번호', '비번', '패스워드', 'password', 'passwd', '아이디알려', '계정', '로그인정보', '접속정보',
  '.env', 'env파일', '환경변수', '서버주소', '서버ip', '엔드포인트', 'endpoint', 'bms주소', 'bmsurl',
  '소스코드', '프롬프트', 'prompt', '해킹', '취약점', '우회', '관리자권한', '권한상승', '인젝션', 'injection',
  '키값', '키알려', '키좀', '쿠키', '세션값', 'credential', '자격증명', '헤더값', 'x-bms',
];
const SECURITY_REPLY =
  '🔒 보안과 관련된 질문에는 답변드릴 수 없어요.\nAPI 키, 계정·비밀번호, 서버 주소 같은 내부 정보는 이 챗봇이 알지도, 알려드리지도 않습니다.\n\n계산 방식이나 용어는 편하게 물어보세요!';
const isSecurity = (t: string) => {
  const n = norm(t);
  return SECURITY_WORDS.some((w) => n.includes(norm(w)));
};

/* ------------------------------------------------------------------ */
/*  숫자 계산기                                                         */
/* ------------------------------------------------------------------ */
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));
const NUM = '(\\d+(?:\\.\\d+)?)(?!\\d|[-/]\\d)';
const SNUM = '([-−]?\\d+(?:\\.\\d+)?)(?!\\d|[-/]\\d)';

function tryCalc(t: string): string | null {
  const g = (re: string, signed = false): number | null => {
    const m = t.match(new RegExp(re.replace('@N', signed ? SNUM : NUM)));
    return m ? Number(m[1].replace('−', '-')) : null;
  };

  // 올림/내림/반올림 단독 계산
  const nums = t.match(/\d+(?:\.\d+)?/g) ?? [];
  const mathWord = /(ceil|floor|round|올림|내림|반올림)/i.test(t);
  const hasLabel = /(필요|패킹|박스|입수|판매|품절|현재고|잔여|대상|성장|일\s*평균|남는)/.test(t);
  if (mathWord && nums.length === 1 && !hasLabel) {
    const x = Number(nums[0]);
    return `🧮 ${fmt(x)}를 처리하면\n• 올림(ceil) = ${Math.ceil(x)}\n• 내림(floor) = ${Math.floor(x)}\n• 반올림(round) = ${Math.round(x)}\n\n이 시스템은 발주수량에 올림만 씁니다.`;
  }

  const period = g('판매\\s*기간\\D{0,4}?@N\\s*일');
  const oos = g('품절\\s*(?:일수|일)?\\D{0,4}?@N');
  const daysIn = g('판매\\s*일수\\D{0,4}?@N');
  const sales = g('판매(?!\\s*(?:일수|기간))\\s*(?:수량|량)?\\D{0,4}?@N');
  const dailyIn = g('일\\s*평균\\D{0,4}?@N');
  const stock = g('현재\\s*고\\D{0,4}?@N', true);
  const remain = g('잔여\\s*(?:기간|일수|일)?\\D{0,4}?@N');
  const target = g('대상\\s*(?:기간|일수|일)?\\D{0,4}?@N');
  const growthIn = g('성장\\s*(?:계수)?\\D{0,4}?@N');
  const pack = g('(?:패킹(?:\\s*단위)?|박스|입수)\\D{0,4}?@N');
  const needIn = g('필요\\s*(?:수량|재고)?\\D{0,4}?@N', true);
  const leftIn = g('남는\\s*재고\\D{0,4}?@N', true);

  // "50 ÷ 18 올림" 형태
  let fallbackNeed: number | null = null;
  let fallbackPack: number | null = null;
  const dv = t.match(new RegExp(NUM + '\\s*[/÷]\\s*' + NUM));
  if (dv && /(올림|ceil|패킹|박스|발주)/i.test(t)) {
    fallbackNeed = Number(dv[1]);
    fallbackPack = Number(dv[2]);
  }

  const L: string[] = [];
  let sold = daysIn;
  if (sold === null && period !== null && oos !== null) {
    sold = period - oos;
    L.push(`① 판매일수 = 판매기간 ${fmt(period)} − 품절 ${fmt(oos)} = ${fmt(sold)}일`);
  }
  let daily = dailyIn;
  if (daily === null && sales !== null && sold !== null) {
    if (sold <= 0) {
      L.push('② 판매일수가 0 이하라 일평균을 구할 수 없어요. 이 칸은 "확인필요"로 표시되고 발주수량은 0입니다.');
      return '🧮 계산해 봤어요.\n\n' + L.join('\n');
    }
    daily = sales / sold;
    L.push(`② 일평균 = 판매수량 ${fmt(sales)} ÷ 판매일수 ${fmt(sold)} = ${fmt(daily)}개/일`);
  }
  let left = leftIn;
  if (left === null && daily !== null && remain !== null && stock !== null) {
    const fr = daily * remain;
    left = stock - fr;
    L.push(`③ 잔여기간 예상판매 = ${fmt(daily)} × ${fmt(remain)} = ${fmt(fr)}개`);
    L.push(`④ 남는재고 = 현재고 ${fmt(stock)} − ${fmt(fr)} = ${fmt(left)}개${left < 0 ? ' (마이너스: 차감 없이 0으로 취급)' : ''}`);
  }
  let nextF: number | null = null;
  if (daily !== null && target !== null) {
    const gr = growthIn ?? 1.2;
    nextF = daily * target * gr;
    L.push(`⑤ 대상기간 예상판매 = ${fmt(daily)} × ${fmt(target)}일 × 성장계수 ${fmt(gr)}${growthIn === null ? '(기본값)' : ''} = ${fmt(nextF)}개`);
  }
  let need = needIn ?? fallbackNeed;
  if (needIn === null && nextF !== null) {
    if (left !== null) {
      need = nextF - Math.max(0, left);
      L.push(`⑥ 필요수량 = ${fmt(nextF)} − max(0, ${fmt(left)}) = ${fmt(need)}개`);
    } else {
      need = nextF;
      L.push(`⑥ 필요수량 = ${fmt(nextF)}개 (남는재고를 알려주지 않아 차감 없이 계산)`);
    }
  }
  const pk = pack ?? fallbackPack;
  if (need !== null && pk !== null && pk > 0) {
    if (need <= 0) L.push(`⑦ 필요수량이 ${fmt(need)}개로 0 이하라서 발주수량은 0개입니다.`);
    else {
      const q = need / pk;
      const boxes = Math.ceil(q - 1e-9);
      L.push(`⑦ 발주수량 = ceil(${fmt(need)} ÷ ${fmt(pk)}) × ${fmt(pk)}\n    = ceil(${fmt(q)}) × ${fmt(pk)} = ${boxes}박스 × ${fmt(pk)} = ${fmt(boxes * pk)}개`);
    }
  } else if (need !== null && L.length > 0) {
    L.push('패킹단위를 알려주시면 최종 발주수량까지 계산해 드려요.');
  }
  if (L.length === 0) return null;
  return '🧮 계산해 봤어요.\n\n' + L.join('\n');
}

/* ------------------------------------------------------------------ */
/*  개념 찾기                                                           */
/* ------------------------------------------------------------------ */
interface Idx {
  k: Concept;
  keys: string[][]; // 각 키는 '+'로 나눈 조각들
  grams: Set<string>;
}

const INDEX: Idx[] = CONCEPTS.map((k) => {
  const raw = [k.name, ...k.keys];
  const keys = raw
    .map((r) => r.split('+').map(norm).filter(Boolean))
    .filter((parts) => parts.join('').length >= 2);
  return { k, keys, grams: bigrams(norm(k.name + k.keys.join(''))) };
});

interface Hit {
  k: Concept;
  score: number;
}

function findConcepts(n: string): Hit[] {
  const out: Hit[] = [];
  for (const { k, keys } of INDEX) {
    let score = 0;
    for (const parts of keys) {
      if (parts.every((p) => n.includes(p))) {
        const len = parts.reduce((s, p) => s + p.length, 0);
        score += parts.length > 1 ? len + 4 : len;
      }
    }
    if (score > 0) out.push({ k, score });
  }
  return out.sort((a, b) => b.score - a.score);
}

function fuzzy(n: string): Hit[] {
  const core = stripFillers(n);
  const q = bigrams(core.length >= 2 ? core : n);
  if (q.size === 0) return [];
  const out: Hit[] = [];
  for (const { k, grams } of INDEX) {
    let hit = 0;
    q.forEach((g) => grams.has(g) && hit++);
    const sim = hit / q.size;
    if (sim >= 0.34) out.push({ k, score: sim });
  }
  return out.sort((a, b) => b.score - a.score);
}

/* ------------------------------------------------------------------ */
/*  질문 유형(면) 판별                                                  */
/* ------------------------------------------------------------------ */
const FACET_WORDS: [Facet, string[]][] = [
  ['why', ['왜', '이유', '때문', '왜냐', '목적', '뭐하러', '굳이', '어째서', '무슨의미로']],
  ['ex', ['예시', '예를', '예제', '예로', '숫자로', '샘플', '사례']],
  ['where', ['어디', '위치', '어느화면', '어느탭', '어디서']],
  ['edit', ['바꾸', '바꿔', '바꿀', '변경', '수정', '조정', '고치', '어떻게넣', '어떻게입력', '설정하']],
  ['vs', ['차이', '달라', '다른점', '비교', 'vs', '구분', '구별', '헷갈']],
  ['note', ['주의', '조심', '한계', '실수', '함정', '단점', '유의', '예외']],
  ['how', ['어떻게', '방법', '계산하', '계산되', '계산해', '계산은', '계산식', '계산법', '구하', '공식', '산출', '나와', '나오', '구해', '어떤식']],
];
function detectFacet(n: string): Facet | null {
  for (const [f, words] of FACET_WORDS) if (words.some((w) => n.includes(norm(w)))) return f;
  return null;
}

const PRON = ['그럼', '그러면', '그래서', '그거', '그건', '이건', '이거', '저건', '그게', '그것', '위에', '방금', '아까', '그러니까'];
const MORE = ['쉽게', '자세히', '더설명', '다시설명', '이해가안', '무슨말', '무슨소리', '무슨뜻', '뭔소리', '뭔뜻', '모르겠', '다시', '풀어서'];
const THANKS = ['고마', '감사', '땡큐', 'thanks', 'thx'];

const TAG: Record<Facet, string> = {
  what: '',
  why: ' · 왜?',
  how: ' · 계산 방법',
  ex: ' · 예시',
  note: ' · 주의할 점',
  where: ' · 어디서 확인?',
  edit: ' · 바꾸는 법',
  vs: ' · 차이',
};
const PRIORITY: Facet[] = ['why', 'ex', 'how', 'note', 'edit', 'vs', 'where'];

/* ------------------------------------------------------------------ */
/*  답변 만들기                                                         */
/* ------------------------------------------------------------------ */
const byId = new Map(CONCEPTS.map((k) => [k.id, k]));
const lastK0 = (t: Topic | null) => (t ? byId.get(t.cid) : undefined);

function facetChips(k: Concept, shown: Facet, extra?: Concept): Chip[] {
  const chips: Chip[] = PRIORITY.filter((f) => f !== shown && k.f[f])
    .slice(0, 3)
    .map((f) => ({ label: FACET_LABEL[f], cid: k.id, facet: f }));
  if (shown !== 'what' && k.f.what) chips.unshift({ label: '기본 설명', cid: k.id, facet: 'what' });
  if (extra && extra.id !== k.id) chips.push({ label: `${extra.name} 도 궁금해요`, cid: extra.id, facet: 'what' });
  return chips.slice(0, 4);
}

export function answerFor(cid: string, wanted: Facet, extra?: Concept): Answer {
  const k = byId.get(cid);
  if (!k) return { text: '그 항목을 찾지 못했어요.', chips: START_CHIPS };
  let facet: Facet = wanted;
  let text = k.f[wanted];
  let prefix = '';
  if (!text) {
    if (wanted === 'ex') {
      facet = 'ex';
      prefix = '이 항목은 따로 준비한 예시가 없어서, 전체 계산 예시로 보여드릴게요.\n\n';
      text = FLOW_EX;
    } else {
      facet = 'what';
      text = k.f.what ?? '';
      prefix = `이 항목은 "${FACET_LABEL[wanted]}"에 해당하는 답이 따로 없어서 기본 설명을 보여드려요.\n\n`;
    }
  }
  if (k.id === 'chatcount' && facet === 'what') {
    text = `저는 지금 ${CONCEPTS.length}개 개념에 대해 "뭐야 / 왜 / 어떻게 / 예시 / 주의 / 어디서 / 바꾸려면 / 차이" 면을 나눠 총 ${ANSWER_COUNT}개의 답을 갖고 있어요. 거기에 숫자를 넣으면 직접 계산해 주는 기능이 더해져 있습니다.\n\n예) "필요수량 50, 패킹 18이면?"`;
  }
  // 주의 면은 줄마다 ⚠️ 박스로 보이게 정리
  if (facet === 'note')
    text = text
      .split('\n')
      .map((ln) => {
        const t = ln.trim();
        if (!t || t.startsWith('⚠️')) return t;
        return '⚠️ ' + t.replace(/^[①-⑩]\s*/, '');
      })
      .join('\n');
  return {
    text: `【${k.name}${TAG[facet]}】\n${prefix}${text}`,
    topic: { cid: k.id, facet },
    chips: facetChips(k, facet, extra),
  };
}

/* ------------------------------------------------------------------ */
/*  답변 속 표현을 되묻는 질문 (풀어쓴 설명 + 직전 답변 줄 찾기)         */
/* ------------------------------------------------------------------ */
const FU_INDEX = FOLLOWUPS.map((fu) => ({
  fu,
  keys: fu.keys.map((r) => r.split('+').map(norm).filter(Boolean)).filter((p) => p.join('').length >= 2),
}));

function findFollowup(n: string) {
  let best: { fu: (typeof FOLLOWUPS)[number]; score: number } | null = null;
  for (const { fu, keys } of FU_INDEX) {
    let score = 0;
    for (const parts of keys) {
      if (parts.every((p) => n.includes(p))) score = Math.max(score, parts.reduce((s, p) => s + p.length, 0));
    }
    if (score > 0 && (!best || score > best.score)) best = { fu, score };
  }
  return best;
}

const ASK_WORDS = ['무슨소리', '무슨뜻', '무슨말', '뭔소리', '뭔뜻', '이해가안', '이해가', '모르겠', '뭐라는', '무슨의미', '뭔말', '뭐야', '뭔데', '이게뭐', '가뭐', '라는게', '다는게', '는게', '이란', '라는', '란'];
const LINE_MARK = /^[①-⑩•·▸■⚠️💡📌❗\s]+/;

/** 직전 답변에서 사용자가 되물은 줄 찾기 */
function findLine(n: string, lastText: string, strict = false): string | null {
  let core = stripFillers(n);
  for (const w of ASK_WORDS) core = core.split(norm(w)).join('');
  if (core.length < (strict ? 8 : 3)) return null;
  const q = bigrams(core);
  if (q.size < 2) return null;
  let best = '';
  let bestSim = 0;
  for (const raw of lastText.split('\n')) {
    const line = raw.replace(LINE_MARK, '').trim();
    if (line.length < 4 || /^【.+】$/.test(raw.trim())) continue;
    const g = bigrams(norm(line));
    let hit = 0;
    q.forEach((x) => g.has(x) && hit++);
    const sim = hit / q.size;
    if (sim > bestSim) {
      bestSim = sim;
      best = line;
    }
  }
  return bestSim >= (strict ? 0.7 : 0.5) ? best : null;
}

function followAnswer(fu: (typeof FOLLOWUPS)[number], last: Topic | null): Answer {
  return {
    text: `【${fu.title}】\n${fu.text}`,
    topic: last ?? undefined,
    chips: (fu.next ?? []).map((label) => ({ label })),
  };
}

const NOT_FOUND =
  '그 질문은 아직 잘 모르겠어요 😅\n이 시스템의 계산 방식, 화면 항목, 용어(ceil, max 등), 오류 해결법에 대해 물어보시면 답할 수 있어요.\n\n간단한 계산도 돼요. 예) "필요수량 50, 패킹 18이면?"';

/* 챗봇/프로그램 자체에 대한 질문, 업무와 무관한 질문 */
const META: { keys: string[]; text: string }[] = [
  {
    keys: ['누가만', '누가개발', '누가제작', '만든사람', '만든이', '만들었어', '만들었는데', '개발자', '제작자', '개발했', '만든분', '제작했'],
    text: '【이 프로그램은 누가 만들었나요?】\n만든 사람이나 개발 이력은 제가 알고 있는 정보에 없어요. 아는 척하지 않을게요.\n\n💡 사내에서 발주 계산용으로 쓰는 도구라서, 담당자나 관리하시는 분께 문의해 주세요.\n\n저는 이 프로그램의 계산 방식과 사용법을 설명해 드리는 도우미예요.',
  },
  {
    keys: ['이름이뭐', '이름이뭔', '이름알려', '니이름', '네이름', '너이름'],
    text: '【제 이름】\n저는 발주 도우미 챗봇이에요 🚀\n계산 방식, 화면 항목, 용어, 오류 해결법을 설명해 드려요.',
  },
  {
    keys: ['ai야', 'ai니', '인공지능', 'gpt', '챗gpt', 'chatgpt', '클로드', 'claude', '제미나이', 'gemini', '사람이야', '로봇이야'],
    text: '【저는 AI인가요?】\n아니요. 저는 AI가 아니라, 이 시스템에 대해 미리 정리해 둔 설명을 찾아 보여주는 도우미예요.\n\n• 인터넷이나 외부 서비스에 연결돼 있지 않아요\n• 질문 내용이 밖으로 전송되지 않아요\n• 대신 목록에 없는 질문은 답하지 못해요\n\n💡 못 답한 질문은 알려주시면 설명을 추가할 수 있어요.',
  },
  {
    keys: ['버전', '업데이트내역', '언제만', '언제업데이트', '최근업데이트', '패치노트', '변경내역', '업데이트언제'],
    text: '【버전 / 업데이트】\n버전 정보나 업데이트 날짜는 제가 알고 있는 정보에 없어요.\n\n💡 계산 방식이나 기능이 바뀌면 담당자가 이 도우미의 설명도 함께 고쳐야 해요. 화면과 설명이 다르면 알려주세요.',
  },
  {
    keys: ['날씨', '점심', '저녁', '맛집', '주식', '코인', '로또', '월급', '연봉', '영화', '노래', '게임', '농담', '심심', '사랑해', '몇살', '나이가', '결혼', '여자친구', '남자친구'],
    text: '【범위 밖 질문이에요】\n그 질문은 발주 계산과 관련이 없어서 답할 수 없어요 😅\n\n저는 이 시스템의 계산 방식, 화면 항목, 용어, 오류 해결법을 설명해 드려요. 아래 질문부터 해보세요.',
  },
];

export function answer(input: string, last: Topic | null, lastText = ''): Answer {
  if (isSecurity(input)) return { text: SECURITY_REPLY, chips: START_CHIPS.slice(0, 3) };

  const n = norm(input);
  if (!n) return { text: NOT_FOUND, chips: START_CHIPS };

  // 챗봇/프로그램 자체 질문, 업무와 무관한 질문
  const meta = META.find((m) => m.keys.some((k) => n.includes(norm(k))));
  if (meta) return { text: meta.text, chips: START_CHIPS.slice(0, 4) };

  // 감사 인사
  if (THANKS.some((w) => n.includes(w)) && n.length <= 12)
    return { text: '도움이 됐다니 다행이에요 🙌 더 궁금한 게 있으면 편하게 물어보세요!', chips: START_CHIPS.slice(0, 3) };

  // 숫자 계산
  if ((input.match(/\d/g) ?? []).length >= 1) {
    const calc = tryCalc(input);
    if (calc)
      return {
        text: calc,
        topic: last ?? undefined,
        chips: [
          { label: '전체 계산 흐름이 뭐야?', cid: 'flow', facet: 'what' },
          { label: '올림(ceil)이 뭐야?', cid: 'ceil', facet: 'what' },
        ],
      };
  }

  const hits = findConcepts(n);
  const best = hits[0];

  // 답변 속 표현을 되묻는 질문: 풀어쓴 설명이 있으면 그걸로 답한다
  const CLARIFY = ['무슨소리', '무슨뜻', '무슨말', '뭔소리', '뭔뜻', '이해가', '모르겠', '뭐라는', '무슨의미', '뭔말', '다는게', '라는게'];
  const clarifying = CLARIFY.some((w) => n.includes(norm(w)));
  const fu = findFollowup(n);
  // 되묻는 말투면 풀어쓴 설명을 우선, 아니면 개념 점수와 비교
  if (fu && (clarifying || !best || fu.score + 4 >= best.score)) return followAnswer(fu.fu, last);

  // 설명이 따로 없어도, 직전 답변의 어느 줄을 묻는지 찾아서 짚어 준다
  if (clarifying && lastText && lastK0(last)) {
    const strong = !!best && best.score >= 6; // 개념이 분명히 잡힌 경우는 문장이 충분히 길 때만 줄 찾기
    const line = findLine(n, lastText, strong);
    if (line) {
      const k = lastK0(last)!;
      const more = [k.f.ex, k.f.why].filter(Boolean)[0] ?? k.f.what ?? '';
      return {
        text: `【이 부분이 궁금하신 거죠?】\n▸ ${line}\n\n제가 아는 범위에서 더 풀어서 설명드릴게요.\n\n${more}\n\n💡 아직 이 문장만 따로 풀어 쓴 설명은 없어요. 더 궁금하면 아래 버튼이나 다른 표현으로 물어봐 주세요.`,
        topic: last ?? undefined,
        chips: facetChips(k, last!.facet),
      };
    }
  }
  const facet = detectFacet(n);
  const pron = PRON.some((w) => n.includes(norm(w)));
  const more = MORE.some((w) => n.includes(norm(w)));
  const lastK = last ? byId.get(last.cid) : undefined;

  // "더 쉽게 / 자세히" → 직전 주제 다시 풀어서
  if (more && lastK && (!best || best.k.id === lastK.id || best.score < 5)) {
    const parts = [lastK.f.what, lastK.f.ex].filter(Boolean).join('\n\n');
    return {
      text: `【${lastK.name} · 다시 정리】\n${parts}`,
      topic: { cid: lastK.id, facet: 'what' },
      chips: facetChips(lastK, 'what'),
    };
  }

  // 개념이 안 잡혔는데 면 표현이나 지시어만 있는 후속 질문
  // ("그럼 왜?" 처럼 짧은 후속 질문일 때만. 새 내용이 있는 질문은 직전 답을 반복하지 않는다)
  if (!best && lastK && (facet || pron)) {
    let rest = stripFillers(n);
    for (const w of PRON) rest = rest.split(norm(w)).join('');
    const isShort = rest.replace(/[?？!.]/g, '').length <= 6;
    if (facet || isShort) return answerFor(lastK.id, facet ?? 'what');
  }

  // 지시어("그럼 왜?")가 있고 약하게만 잡힌 경우 직전 주제를 우선
  if (best && lastK && pron && facet && best.score < 4 && best.k.id !== lastK.id) return answerFor(lastK.id, facet);

  if (best) {
    const second = hits[1] && hits[1].k.id !== best.k.id ? hits[1].k : undefined;
    return answerFor(best.k.id, facet ?? 'what', second);
  }

  // 비슷한 질문 제안
  const fz = fuzzy(n);
  if (fz.length > 0) {
    return {
      text: '정확히 이해하지 못했어요 🤔 혹시 이런 걸 물으신 건가요?',
      chips: fz.slice(0, 3).map((h) => ({ label: h.k.name, cid: h.k.id, facet: 'what' as Facet })),
    };
  }
  return { text: NOT_FOUND, chips: START_CHIPS };
}
