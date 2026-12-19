import type { ExperimentRow } from '../db/schema.ts';

/** 실험 폴더들을 두는 곳(프로젝트 폴더 기준). */
export const EXPERIMENTS_DIR = 'experiments';

/** 실험 폴더(프로젝트 폴더 기준): `experiments/<번호 3자리>-<이름>`. */
export function experimentDir(exp: Pick<ExperimentRow, 'no' | 'slug'>): string {
  return `${EXPERIMENTS_DIR}/${String(exp.no).padStart(3, '0')}-${exp.slug}`;
}

/** 폴더 이름에 쓰는 이름: 영문 소문자, 숫자, 하이픈. 영문이 없으면 `exp`. */
export function experimentSlug(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
      .replace(/-+$/, '') || 'exp'
  );
}

/**
 * `plan.md`(서버가 기록에서 만든 사본). 실행은 이 파일이 아니라 기록의 승인한 계획을 프롬프트로 받는다(`runPrompt`).
 * 실행 직전에 기록에서 다시 쓴다.
 */
export function renderPlan(exp: Pick<ExperimentRow, 'no' | 'title' | 'hypothesis' | 'plan'>): string {
  return [
    '<!-- 서버가 실험 기록에서 만든 사본입니다. 실행은 이 파일이 아니라 승인한 기록을 따르고, 실행 전에 다시 쓰입니다. -->',
    planBody(exp),
  ].join('\n');
}

/** 계획 본문(제목, 가설, 방법, 돌릴 명령, 볼 지표, 예상 시간): `plan.md` 와 실행 프롬프트가 함께 쓴다. */
export function planBody(exp: Pick<ExperimentRow, 'no' | 'title' | 'hypothesis' | 'plan'>): string {
  const list = (items: readonly string[]) => (items.length === 0 ? '- (없음)' : items.map((s) => `- ${s}`).join('\n'));
  const numbered = (items: readonly string[]) => items.map((s, i) => `${i + 1}. ${s}`).join('\n');
  return [
    `# 실험 ${String(exp.no).padStart(3, '0')}: ${exp.title}`,
    '',
    '## 가설',
    '',
    exp.hypothesis,
    '',
    '## 방법',
    '',
    numbered(exp.plan.steps),
    '',
    '## 돌릴 명령',
    '',
    exp.plan.commands.length === 0 ? '(없음)' : ['```bash', ...exp.plan.commands, '```'].join('\n'),
    '',
    '## 볼 지표',
    '',
    list(exp.plan.metrics),
    '',
    `예상 시간: ${exp.plan.estimatedMinutes}분`,
    '',
  ].join('\n');
}
