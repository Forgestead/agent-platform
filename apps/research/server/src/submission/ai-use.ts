import { ROLE_LABELS } from '../api/harness.ts';
import { jobKindLabel } from '../api/research.ts';
import type { AiSection, AiUseView } from '../api/submission.ts';
import type { AgentUseRow } from '../db/schema.ts';
import type { Sentence } from '../paper/manuscript.ts';

/** AI 활용 기록과 고지 문구의 초안. 기록에서 셀 수 있는 것만 적고, 저자가 확인했다는 말은 빈칸으로 둔다. */

/** 논문에 밝힐 말로 바꾼 일. */
const USES: Readonly<Record<string, readonly [string, string]>> = {
  writer: ['원고 작성', 'drafting the manuscript'],
  researcher: ['연구 설계와 구현', 'research design and implementation'],
  experiment: ['실험 실행', 'running experiments'],
  analysis: ['결과 분석', 'data analysis'],
  literature: ['문헌 조사', 'literature review'],
  verifier: ['결과 검증', 'checking results'],
  reviewer: ['원고 점검', 'checking the manuscript'],
  auditor: ['진행 점검', 'progress review'],
  manager: ['작업 계획', 'planning'],
  SEARCH: ['문헌 조사', 'literature review'],
  ANALYZE: ['문헌 조사', 'literature review'],
  COMPARE: ['문헌 조사', 'literature review'],
  VERIFY: ['문헌 조사', 'literature review'],
  EXP_PLAN: ['실험 설계', 'designing experiments'],
  EXP_RUN: ['실험 실행', 'running experiments'],
  EXP_VERIFY: ['결과 검증', 'checking results'],
  CLAIMS: ['연구 주제 정리', 'framing the research question'],
  DIRECTION: ['연구 주제 정리', 'framing the research question'],
};
const useLabel = (use: string): string => USES[use]?.[0] ?? (ROLE_LABELS as Readonly<Record<string, string>>)[use] ?? jobKindLabel(use);

export function sectionsOf(sentences: readonly Sentence[], byAgent: ReadonlySet<string>): AiSection[] {
  const out = new Map<string, { path: string; section: string; total: number; byAgent: number }>();
  for (const s of sentences) {
    const key = `${s.path}\0${s.section}`;
    const at = out.get(key) ?? { path: s.path, section: s.section, total: 0, byAgent: 0 };
    at.total += 1;
    at.byAgent += byAgent.has(s.digest) ? 1 : 0;
    out.set(key, at);
  }
  return [...out.values()];
}

const bare = (section: string) => section.replace(/^[\dIVXⅠ-Ⅻ.]+\s*/, '');

export function aiUse(input: {
  readonly versionNo: number | null;
  readonly uses: readonly AgentUseRow[];
  readonly sentences: readonly Sentence[];
  readonly byAgent: ReadonlySet<string>;
}): AiUseView {
  const models = new Map<string, { uses: Set<string>; runs: number }>();
  for (const u of input.uses) {
    const at = models.get(u.model) ?? { uses: new Set<string>(), runs: 0 };
    at.uses.add(useLabel(u.use));
    at.runs += u.runs;
    models.set(u.model, at);
  }
  const sections = sectionsOf(input.sentences, input.byAgent);
  const list = [...models.entries()].map(([model, m]) => ({ model, uses: [...m.uses], runs: m.runs })).sort((a, b) => b.runs - a.runs);
  const first = input.uses.map((u) => u.firstAt.getTime()).sort((a, b) => a - b)[0];
  return { versionNo: input.versionNo, models: list, sections, since: first ?? null, drafts: drafts(input.uses, sections) };
}

function drafts(uses: readonly AgentUseRow[], sections: readonly AiSection[]): AiUseView['drafts'] {
  const names = [...new Set(uses.map((u) => u.model))].join(', ');
  const known = uses.flatMap((u) => (USES[u.use] === undefined ? [] : [USES[u.use] as readonly [string, string]]));
  const what = (i: 0 | 1) => [...new Set(known.map((k) => k[i]))].join(', ');
  const wrote = sections.filter((s) => s.byAgent > 0);
  const named = (list: readonly AiSection[]) => [...new Set(list.map((s) => bare(s.section)).filter((s) => s !== ''))];
  const most = named(wrote.filter((s) => s.byAgent * 2 >= s.total));
  const part = named(wrote.filter((s) => s.byAgent * 2 < s.total)).filter((s) => !most.includes(s));
  if (names === '' && wrote.length === 0) {
    return { ko: '', en: '' };
  }
  const ko = [
    `이 논문은 Anthropic의 생성형 AI Claude(${names === '' ? '[모델 이름]' : names})를 ${what(0) === '' ? '[사용한 일]' : what(0)}에 사용하였다.`,
    most.length === 0 ? '' : `${most.map((s) => `「${s}」`).join(', ')} 절은 문장의 절반 이상을 AI가 작성하였다.`,
    part.length === 0 ? '' : `${part.map((s) => `「${s}」`).join(', ')} 절은 일부 문장을 AI가 작성하였다.`,
    '[저자가 내용을 확인하고 고친 방법과 범위를 적어 주세요.]',
  ];
  const quoted = (l: readonly string[]) => l.map((s) => `"${s}"`).join(', ');
  const en = [
    `This paper used Claude (${names === '' ? '[model name]' : names}), a generative AI system by Anthropic, for ${what(1) === '' ? '[purpose]' : what(1)}.`,
    most.length === 0 ? '' : `At least half of the sentences in the following sections were written by AI: ${quoted(most)}.`,
    part.length === 0 ? '' : `Some sentences in the following sections were written by AI: ${quoted(part)}.`,
    '[Describe how the authors reviewed and edited the content.]',
  ];
  return { ko: ko.filter((l) => l !== '').join(' '), en: en.filter((l) => l !== '').join(' ') };
}
