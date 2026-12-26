import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import type { Ask, ClaimCheck } from '../api/research.ts';
import type { DecisionStore } from '../harness/decisions.ts';
import type { ProjectService } from './project-service.ts';

interface AskDeps {
  readonly projects: ProjectService;
  readonly decisions: DecisionStore;
  /** 고른 일을 진행 에이전트에게 넘긴다. */
  readonly say: (projectId: number, text: string) => void;
}

function checkOf(d: Pick<AskDeps, 'projects'>, projectId: number): ClaimCheck {
  const check = d.projects.get(projectId).claimCheck;
  if (check === null) {
    throw new InputError('방향 점검 기록이 없습니다. 먼저 방향을 점검하세요.');
  }
  return check;
}

/**
 * 연구자가 결정 화면에서 골랐다. 할 일이 있는 선택지면 먼저 에이전트에게 넘기고(넘기지 못하면 정하지 않은 채로 둔다), 직접 정한
 * 결정으로 남긴다. 핵심 주장이나 기준의 문장은 에이전트가 바꿀 문장을 승인 요청으로 다시 보인다(R2).
 */
export function answerAsk(d: AskDeps, projectId: number, askId: string, choice: number): void {
  const check = checkOf(d, projectId);
  const ask = check.asks?.find((a) => a.id === askId);
  const option = ask?.options[choice];
  if (ask === undefined) {
    throw new InputError('방향을 다시 점검해 이 질문이 바뀌었습니다. 현황을 새로 여세요.');
  }
  if (option === undefined) {
    throw new InputError('없는 선택지입니다.');
  }
  if (ask.answer !== null) {
    throw new InputError('이미 정한 질문입니다.');
  }
  if (option.work !== null) {
    d.say(projectId, workText(ask, option.label, option.work));
  }
  d.decisions.add(projectId, {
    title: ask.question,
    outcome: option.label,
    reason: `${ask.finding}\n${option.effect}`,
    alternatives: ask.options.filter((o) => o !== option).map((o) => ({ text: o.label, why: o.effect })),
    claims: ask.claims,
    source: 'approval',
  });
  const answer = { choice, at: Date.now() };
  d.projects.setClaimCheck(projectId, { ...check, asks: check.asks?.map((a) => (a === ask ? { ...a, answer } : a)) ?? [] });
}

function workText(ask: Ask, picked: string, work: string): string {
  return [
    `연구자가 정했다: ${ask.question} → ${picked}`,
    ...(ask.claims.length === 0 ? [] : [`걸린 주장: ${ask.claims.join(', ')}`]),
    `할 일: ${work}`,
    '무엇을 고를지는 다시 묻지 않는다. 핵심 주장, 판정 기준, 범위의 문장을 바꾸는 일이면 바꿀 문장을 승인 요청으로 보인다.',
  ].join('\n');
}

/** 사람이 주장의 쉬운 이름과 뜻을 고친다. 다시 점검해도 남는다. */
export function renameClaim(d: Pick<AskDeps, 'projects'>, projectId: number, claim: string, name: string, meaning: string): void {
  const check = checkOf(d, projectId);
  if (!check.items.some((i) => i.claim === claim)) {
    throw new InputError('방향 점검에 없는 주장입니다.');
  }
  const next = { name: name.trim(), meaning: meaning.trim() };
  if (next.name === '' || next.name.length > 20 || next.meaning.length > 50) {
    throw new InputError('이름은 1~20자, 뜻은 50자까지 적어 주세요.');
  }
  d.projects.setClaimCheck(projectId, { ...check, names: { ...check.names, [claim]: next } });
}
