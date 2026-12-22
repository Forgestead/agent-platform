/** 질의 워크플로우의 순수 함수: 프로젝트 항목 나누기, 결과 문서의 절 뽑기. */

/** `group/repo@branch` 항목을 경로와 브랜치(없으면 null)로. 브랜치 이름에 `/` 가 있어도 된다(첫 `@` 기준). */
export function splitEntry(entry: string | null | undefined): { path: string; branch: string | null } {
  const e = (entry ?? '').trim();
  const at = e.indexOf('@');
  if (at < 0) {
    return { path: e, branch: null };
  }
  const branch = e.slice(at + 1).trim();
  return { path: e.slice(0, at).trim(), branch: branch === '' ? null : branch };
}

/** `## 제목` 절의 본문. 없으면 빈 글(이슈 쪽의 `section` 은 없으면 글 전체를 돌려준다 — 뜻이 다르다). */
export function section(md: string | null | undefined, heading: string): string {
  if (md == null) {
    return '';
  }
  const m = new RegExp(`^##\\s*${escapeRegExp(heading)}\\s*$\\n?(.*?)(?=^#{1,2}\\s|(?![\\s\\S]))`, 'ms').exec(md);
  return m === null ? '' : m[1]!.trim();
}

/** 앞뒤 공백을 떼고 `max` 자에서 자른다. */
export function abbreviate(s: string | null | undefined, max: number): string {
  if (s == null) {
    return '';
  }
  const t = s.trim();
  return t.length <= max ? t : `${t.slice(0, max)}…`;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
