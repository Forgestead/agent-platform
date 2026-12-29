/** 이슈 확인(`issue-smoke.ts`)과 품질 시험의 한 번(`issue-eval/run.ts`)의 실행 옵션과 상수. */
import { type EvalIssue, evalIssue } from '../issue-eval/issues.ts';

/** `--이름 값` 의 값. */
export const option = (name: string): string | null => {
  const at = process.argv.indexOf(name);
  return at < 0 ? null : (process.argv[at + 1] ?? null);
};

export const REPO = 'acme/demo';
export const MODEL = option('--model') ?? 'haiku';
export const EFFORT = option('--effort') ?? 'low';
export const RETRIES = option('--retries') ?? '1';
export const STEP_TIMEOUT_MS = 8 * 60_000;
export const startedAt = Date.now();
/** PR 리뷰를 돌리는가(`--no-review` 면 리뷰 수준 off). */
export const REVIEW = !process.argv.includes('--no-review');
/** PR 리뷰 규칙 스킬을 심는가(`--rule`) — 리뷰가 지적하는 경로를 실제로 돌려 보려는 것. */
export const RULE = REVIEW && process.argv.includes('--rule');
/** 자동 병합 모드 on(`--auto`) — 관문은 리뷰가 통과한 뒤에만 도니 리뷰를 끄면 뜻이 없다. */
export const AUTO = REVIEW && process.argv.includes('--auto');
/** 참고 문서를 두고 이슈 하나를 리뷰 확인까지만 도는가(`--docs`). */
export const DOCS = process.argv.includes('--docs');
/** 「자동 검사」를 켜고 이슈 하나를 리뷰 확인까지만 도는가(`--checks`). */
export const CHECKS = process.argv.includes('--checks');
/** `--checks` 의 흐름을 Python 저장소로 도는가(`--python`). */
export const PYTHON = process.argv.includes('--python');
/** 기본 제공 MCP 서버 Context7 을 켜고 이슈 하나를 리뷰 확인까지만 도는가(`--context7`). 진짜 Context7 에 물어본다. */
export const CONTEXT7 = process.argv.includes('--context7');
const evalId = option('--eval');
/** 품질 시험의 이슈(`issue-eval/run.ts` 만 준다). */
export const EVAL: EvalIssue | null = evalId === null ? null : evalIssue(evalId);
/** PR 을 올리기 전에 끝나는 실행. */
export const BEFORE_PR = DOCS || CHECKS || PYTHON || CONTEXT7;
if (
  [DOCS, CHECKS, PYTHON, CONTEXT7].filter(Boolean).length > 1 ||
  (BEFORE_PR && process.argv.some((a) => ['--rule', '--auto', '--no-review'].includes(a)))
) {
  console.error(
    '--docs, --checks, --python, --context7 은 PR 을 올리기 전에 끝나므로 서로, 그리고 --rule, --auto, --no-review 와 함께 쓸 수 없습니다.',
  );
  process.exit(2);
}
for (const flag of ['--rule', '--auto']) {
  if (!REVIEW && process.argv.includes(flag)) {
    // 조용히 무시하면 「--auto 로 돌렸다」고 잘못 믿는다
    console.error(`${flag} 는 리뷰가 돌아야 뜻이 있습니다 — --no-review 와 함께 쓸 수 없습니다.`);
    process.exit(2);
  }
}
/** 관문 항목 중 모델의 선택에 따라 걸릴 수 있는 것(리뷰의 거부·내장 리뷰어로 대신함, 모델이 더한 위험 경로 파일). 그 밖의 걸림은 실패로 본다. */
export const MODEL_DEPENDENT_ITEMS: readonly string[] = ['review', 'risk'];
export const RULE_BODY =
  '`greet.js` 가 내보내는 모든 함수는 인자 `name` 이 문자열이 아니면 `TypeError` 를 던져야 한다. 이 변경이 더하거나 고친 함수가 그 확인 없이 `name` 을 쓰면 important 로 짚는다.';
/** 가짜 GitHub 의 PR 번호는 여기서부터 — 실제 GitHub 처럼 이슈 번호(1·2)와 겹치지 않게(둘 다 `/issues/<번호>/comments` 로 코멘트를 받는다). */
export const FIRST_PR = 101;
