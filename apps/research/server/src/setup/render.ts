import type { ClaimProposal, DirectionDraft, SetupBrief, SetupFile } from '../api/setup.ts';
import { RESEARCH_MD } from '../project/research-md.ts';
import { CLAUDE_SECTION, FIXED_FILES } from './template-files.ts';

export const CLAUDE_MD = 'CLAUDE.md';

export interface DirectionInput {
  readonly name: string;
  readonly brief: SetupBrief;
  readonly claim: string;
  readonly proposal: ClaimProposal | null;
  readonly draft: DirectionDraft;
  /** `YYYY-MM-DD`. */
  readonly today: string;
  readonly hasClaudeMd: boolean;
  readonly hasResearchMd: boolean;
}

/**
 * 사람이나 Claude 가 쓴 글을 구조 파일의 한 줄로. 줄바꿈이 있으면 `## ID` 나 규칙 정의를 끼워 넣을 수 있고, `[R3]` 꼴은 훅이 규칙
 * 번호로 읽으므로 대괄호를 뗀다.
 */
export function oneLine(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/\[(R\d+)\]/g, '$1')
    .trim();
}

function cell(text: string): string {
  return oneLine(text).replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
}

type Field = readonly [string, string];

function entry(id: string, title: string, fields: readonly Field[]): string {
  return [`## ${id} ${oneLine(title)}`, ...fields.map(([k, v]) => `- ${k}: ${oneLine(v)}`)].join('\n');
}

function doc(title: string, note: readonly string[], entries: readonly string[]): string {
  return `${[`# ${title}`, note.map((l) => (l === '' ? '>' : `> ${l}`)).join('\n'), ...entries].join('\n\n')}\n`;
}

const claimIds = (nos: readonly number[]): string => nos.map((n) => `H${n}`).join(', ');
const orUnknown = (v: string): string => (v === '' ? '미정' : v);

function charter({ brief, claim, draft }: DirectionInput): string {
  return doc(
    '핵심 주장과 하위 주장',
    [
      '이 논문이 증명하려는 것 하나와, 그것을 이루는 하위 주장이다. 근거 행렬, 판정 기준, 범위 대장이 이 번호를 참조한다.',
      '이 파일은 연구자 승인 없이 바꾸지 않는다 ([R2]). 항목을 없앨 때는 지우지 않고 `- 상태: 폐지` 와 `- 사유:` 를 적는다.',
    ],
    [
      entry('CC', '핵심 주장', [
        ['문장', claim],
        ['질문', draft.question],
        ['방법', draft.method],
        ['기여', draft.contribution],
        ['투고처', orUnknown(brief.venue)],
        ['분량과 양식', orUnknown(brief.limits)],
        ['마감', orUnknown(brief.deadline)],
        ['AI 활용 고지', orUnknown(brief.aiPolicy)],
      ]),
      ...draft.subclaims.map((s, i) => entry(`H${i + 1}`, s.title, [['문장', s.statement]])),
      `# 주장하지 않는 것\n\n${draft.notClaims.map((t) => `- ${oneLine(t)}`).join('\n')}`,
      ...(draft.terms.length === 0
        ? []
        : [`# 용어\n\n| 용어 | 뜻 |\n|---|---|\n${draft.terms.map((t) => `| ${cell(t.term)} | ${cell(t.meaning)} |`).join('\n')}`]),
    ],
  );
}

function evidence({ draft }: DirectionInput): string {
  return doc(
    '근거 행렬',
    [
      '하위 주장마다 그것을 지지하거나 반박하는 증거다. 원고에 들어가는 수치는 여기에 항목이 있어야 한다 ([R6]).',
      '종류: 실측(결과 파일에서 계산한 값), 설계값(가정). 방향: 지지, 반박, 부분, 미확정.',
      '검증: 미검증이나 검증됨. 결과를 만든 에이전트가 같은 항목의 검증자가 되지 않는다 ([R4]).',
    ],
    draft.evidence.map((e, i) =>
      entry(`E${i + 1}`, e.title, [
        ['주장', claimIds(e.claims)],
        ['방향', e.direction],
        ['종류', e.kind],
        ['값', e.value],
        ...(e.files.length === 0 ? [] : [['파일', e.files.join(', ')] as const]),
        ['검증', '미검증'],
      ]),
    ),
  );
}

function scope({ draft }: DirectionInput): string {
  return doc(
    '범위 대장',
    [
      '새 작업을 시작하기 전에 그 작업이 어느 하위 주장을 받치는지 여기서 확인한다 ([R1]).',
      '본류: 핵심 주장을 직접 받친다. 최소 처리: 피할 수 없지만 주제는 아니다. 후속: 기록만 하고 승인 없이 옮기지 않는다 ([R7]).',
    ],
    draft.scope.map((s, i) =>
      entry(`SC${i + 1}`, s.title, [
        ['분류', s.class],
        ...(s.claims.length === 0 ? [] : [['주장', claimIds(s.claims)] as const]),
        ['상태', s.class === '후속' ? '보류' : '진행 전'],
        ['이유', s.reason],
      ]),
    ),
  );
}

function criteria({ draft, today }: DirectionInput): string {
  const measured = new Set(draft.evidence.filter((e) => e.kind === '실측').flatMap((e) => e.claims));
  return doc(
    '판정 기준',
    [
      '실험을 돌리기 전에 정하는 성공과 실패의 기준이다. 결과를 본 뒤에 바꾸지 않는다 ([R3]). 결과에 맞춰 기준을 정하면 무엇이든',
      '성공이 되기 때문이다. 이 파일은 연구자 승인 없이 바꾸지 않는다 ([R2]).',
      '항목을 없앨 때는 지우지 않고 `- 상태: 폐지` 와 `- 사유:` 를 적는다.',
    ],
    [
      entry('EC0', '공통 보고 방식', [
        ['주장', '전체'],
        ['기준', '차이를 주장할 때는 신뢰구간이나 검정 결과를 함께 적는다. 반복이 모자라면 미확정으로 적고 판정하지 않는다'],
        ['상태', `확정(${today})`],
      ]),
      ...draft.criteria.map((c, i) =>
        entry(`EC${i + 1}`, c.title, [
          ['주장', `H${c.claim}`],
          ['비교', c.compare],
          ['지표', c.metric],
          ['반복', c.repeats],
          ['기준', c.threshold],
          ['상태', `확정(${today})`],
          ...(measured.has(c.claim)
            ? [['적용', `${today} 뒤에 새로 잰 결과에만. 그 전 결과는 기준을 정하기 전에 본 것이라 판정하지 않고 기술만 한다`] as const]
            : []),
        ]),
      ),
    ],
  );
}

function outline({ draft }: DirectionInput): string {
  const rows = draft.outline.map((o) => `| ${cell(o.section)} | ${cell(o.role)} |`).join('\n');
  return doc(
    '논문 골격',
    ['절마다 주장의 어느 부분을 맡는지 적는다. 맡는 부분이 없는 절은 두지 않는다.'],
    [`| 절 | 맡는 부분 |\n|---|---|\n${rows}`],
  );
}

function logMd({ claim, proposal, today }: DirectionInput): string {
  const dropped = (proposal?.candidates ?? []).filter((c) => oneLine(c.claim) !== claim).map((c) => oneLine(c.claim));
  return doc(
    '판단 기록',
    ['연구 진행과 결정, 그 이유를 적는다 ([R11]). 번호(J)는 바꾸거나 다시 쓰지 않는다.'],
    [
      entry('J1', '핵심 주장을 정했다', [
        ['날짜', today],
        ['결정', claim],
        ...(dropped.length === 0 ? [] : [['고르지 않은 후보', dropped.join(' / ')] as const]),
      ]),
    ],
  );
}

function researchMd({ name, claim, draft }: DirectionInput): string {
  return `# ${oneLine(name)}

## 연구 질문

${oneLine(draft.question)}

## 핵심 주장

${oneLine(claim)}

## 방법

${oneLine(draft.method)}

## 기여

${oneLine(draft.contribution)}
`;
}

function paths({ draft }: DirectionInput): string {
  // 연구 플랫폼의 「실험」 화면이 결과를 두는 자리를 늘 넣는다
  const results = [...new Set(['experiments/', ...draft.resultPaths])];
  return `${JSON.stringify({ results, paper: [...new Set(draft.paperPaths)] }, null, 2)}\n`;
}

/** 만들 파일 전부. 규칙과 도구는 연구마다 같고, 기준 문서는 고른 주장과 초안에서 만든다. */
export function renderFiles(input: DirectionInput): SetupFile[] {
  const made: Record<string, string> = {
    'governance/charter.md': charter(input),
    'governance/evidence.md': evidence(input),
    'governance/scope.md': scope(input),
    'governance/criteria.md': criteria(input),
    'governance/outline.md': outline(input),
    'governance/log.md': logMd(input),
    'governance/paths.json': paths(input),
    'governance/experiments.json': `${JSON.stringify({ profiles: [] }, null, 2)}\n`,
    ...(input.hasResearchMd ? {} : { [RESEARCH_MD]: researchMd(input) }),
    ...FIXED_FILES,
  };
  const claudeMd = input.hasClaudeMd ? `\n${CLAUDE_SECTION}` : `# ${oneLine(input.name)}\n\n${CLAUDE_SECTION}`;
  return [
    ...Object.entries(made).map(([path, text]) => ({ path, text, append: false })),
    { path: CLAUDE_MD, text: claudeMd, append: input.hasClaudeMd },
  ];
}
