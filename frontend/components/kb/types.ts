/** 챗봇 지식 구조: 개념(Concept) 하나에 여러 "면(Facet)"의 답이 붙는다. */
export type Facet = 'what' | 'why' | 'how' | 'ex' | 'note' | 'where' | 'edit' | 'vs';

export interface Concept {
  id: string;
  name: string;
  /** 질문에서 이 개념을 찾는 키워드. 'a+b' 는 둘 다 들어 있을 때만 일치(가중치 보너스) */
  keys: string[];
  f: Partial<Record<Facet, string>>;
}

export const c = (
  id: string,
  name: string,
  keys: string[],
  f: Partial<Record<Facet, string>>
): Concept => ({ id, name, keys, f });

export const FACET_LABEL: Record<Facet, string> = {
  what: '뭐야?',
  why: '왜 그렇게 해?',
  how: '어떻게 계산해?',
  ex: '예시 보여줘',
  note: '주의할 점은?',
  where: '어디서 확인해?',
  edit: '어떻게 바꿔?',
  vs: '뭐가 달라?',
};

/** 여러 답에서 공통으로 쓰는 계산 예시 */
export const FLOW_EX =
  '📌 예시 (판매기간 100일 / 품절 20일 / 판매 160개 / 현재고 100개 / 잔여 30일 / 대상 10월~2월 151일 / 성장계수 1.2 / 패킹 18)\n\n① 판매일수 = 100 − 20 = 80일\n② 일평균 = 160 ÷ 80 = 2개/일\n③ 잔여기간 예상판매 = 2 × 30 = 60개\n④ 남는재고 = 100 − 60 = 40개\n⑤ 대상기간 예상판매 = 2 × 151 × 1.2 = 362.4개\n⑥ 필요수량 = 362.4 − max(0, 40) = 322.4개\n⑦ 발주수량 = ceil(322.4 ÷ 18) × 18 = 18박스 × 18 = 324개';
