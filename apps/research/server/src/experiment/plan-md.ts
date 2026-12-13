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

/** `plan.md`(서버가 기록에서 만든다). */
export function renderPlan(exp: Pick<ExperimentRow, 'no' | 'title' | 'hypothesis' | 'plan'>): string {
  const list = (items: readonly string[]) => (items.length === 0 ? '- (없음)' : items.map((s) => `- ${s}`).join('\n'));
  const numbered = (items: readonly string[]) => items.map((s, i) => `${i + 1}. ${s}`).join('\n');
  return [
    '<!-- 서버가 실험 기록에서 만든 파일입니다. 고쳐도 다음 계획 때 다시 쓰입니다. -->',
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
