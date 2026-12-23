import { Concept } from './types';
import { CORE } from './core';
import { DATA } from './data';
import { UI } from './ui';
import { TERMS } from './terms';
import { EXTRA } from './extra';
import { EXTRA2 } from './extra2';
import { MIDIN } from './midin';
import { FEEDBACK } from './feedback';

export * from './types';
export const CONCEPTS: Concept[] = [...CORE, ...DATA, ...UI, ...TERMS, ...EXTRA, ...EXTRA2, ...MIDIN, ...FEEDBACK];

/** 답변 가능한 서로 다른 (개념, 면) 조합 수 */
export const ANSWER_COUNT = CONCEPTS.reduce((s, k) => s + Object.keys(k.f).length, 0);
