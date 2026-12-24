/** 이미 추적하는 논문 파일을 git 에서만 빼는 명령(순수 함수, 시험: test/git-notice.test.ts). */
const NOTES = 'references/notes/';
const isPdf = (p: string) => p.toLowerCase().endsWith('.pdf');

/**
 * 연구 폴더에서 실행할 명령. 파일 이름을 하나씩 적지 않고 있는 종류만 경로 규칙으로 적는다(이름에 든 셸 문자가 명령에
 * 섞이지 않고, 여러 셸에서 그대로 돈다).
 */
export function untrackCommand(tracked: readonly string[]): string {
  const paths = [
    ...(tracked.some(isPdf) ? ['":(icase)references/*.pdf"'] : []),
    ...(tracked.some((p) => p.startsWith(NOTES) && !isPdf(p)) ? ['references/notes'] : []),
    ...['references/references.bib', 'references/research-agent.bib'].filter((p) => tracked.includes(p)),
  ];
  return `git rm -r --cached -- ${paths.join(' ')}`;
}
