import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { CLAIM_STANDING_LABELS } from '../api/harness.ts';
import type { CarryView } from '../api/views.ts';
import type { Services } from '../boot/services.ts';
import { claimStatuses } from '../harness/claim-status.ts';
import { insideRoot } from './paths.ts';
import { studyResults } from './report.ts';
import { existsNoFollow, writeInside } from './safe-write.ts';

/** 새 연구의 폴더에 두는 앞 연구 요약. 주장 후보를 찾는 Claude 가 폴더에서 읽는다(`setup/prompts.ts`). */
export const PREVIOUS_MD = 'PREVIOUS.md';
export const CARRY_QUESTIONS_MAX = 30;
const QUESTION_MAX = 300;

type CarrySource = Pick<Services, 'projects' | 'experiments' | 'records' | 'references' | 'harness' | 'harnessStore'>;

const line = (s: string) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > QUESTION_MAX ? `${one.slice(0, QUESTION_MAX - 1)}…` : one;
};

/** 앞 연구에서 이어받을 수 있는 것: 결론이 나지 않은 주장, 후속 후보, 열린 할 일과 문헌의 수. */
export async function carryView(s: CarrySource, projectId: number): Promise<CarryView> {
  const { root } = s.projects.get(projectId);
  // 폴더가 없어져도 기록은 이어받는다
  const claims = existsSync(root)
    ? claimStatuses(await s.harness.governance(projectId), s.harnessStore.verifiedDigests(projectId), s.harnessStore.trials(projectId))
    : [];
  return {
    questions: [
      ...claims
        .filter((c) => c.standing === 'OPEN' || c.standing === 'MIXED')
        .map((c) => ({ kind: 'claim' as const, text: line(`${c.title} (${CLAIM_STANDING_LABELS[c.standing]})`) })),
      ...s.harnessStore
        .followups(projectId)
        .map((f) => ({ kind: 'followup' as const, text: line(f.reason === '' ? f.title : `${f.title}: ${f.reason}`) })),
      ...s.records
        .todos(projectId)
        .filter((t) => !t.done)
        .map((t) => ({ kind: 'todo' as const, text: line(t.text) })),
    ],
    references: s.references.list(projectId).length,
  };
}

export interface CarryRequest {
  readonly from: number;
  readonly questions: readonly string[];
  readonly references: boolean;
}

/** 등록하기 전에 본다. 받을 수 없으면 새 프로젝트를 만들지 않는다. */
export function checkCarry(s: CarrySource, req: CarryRequest): void {
  s.projects.get(req.from);
  if (req.questions.length > CARRY_QUESTIONS_MAX) {
    throw new InputError(`남은 질문은 ${CARRY_QUESTIONS_MAX}개까지 이어받을 수 있습니다.`);
  }
}

/** 고른 것을 새 연구에 옮긴다. 앞 연구의 기록과 파일은 바꾸지 않는다. */
export function carryOver(s: CarrySource, to: number, req: CarryRequest): void {
  const before = s.projects.get(req.from);
  const { root } = s.projects.requireFolder(to);
  const questions = req.questions.map(line).filter((q) => q !== '');
  if (!existsNoFollow(join(root, PREVIOUS_MD))) {
    const { title, body } = studyResults({
      project: before,
      experiments: s.experiments.list(req.from),
      findings: s.records.findings(req.from),
    });
    const parts = [
      `# 앞 연구: ${title}`,
      '이 연구는 앞 연구에서 이어졌습니다. 아래는 앞 연구를 이어받을 때의 기록입니다.',
      ...(body === '' ? [] : [body]),
      ...(questions.length === 0 ? [] : [`## 이어받은 질문\n\n${questions.map((q) => `- ${q}`).join('\n')}`]),
    ];
    writeInside(root, PREVIOUS_MD, `${parts.join('\n\n')}\n`, { exclusive: true });
  }
  for (const q of questions) {
    s.records.addTodo(to, q, 'USER');
  }
  if (req.references) {
    s.references.copyFrom(req.from, to, (file) => {
      const path = insideRoot(before.root, join(before.root, file));
      return path !== null && existsSync(path) ? { name: basename(file), bytes: readFileSync(path) } : null;
    });
  }
}
