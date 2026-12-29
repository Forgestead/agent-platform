/** 이슈 에이전트의 글 도우미(상태 없음): 확인 안내, 보고서 절 추출, 줄임. */

export function askDesign(): string {
  return '👉 답변: 「진행」(설계대로 수정) / 「중단」 / 그 밖의 글은 피드백(설계에 반영)';
}

export function askReview(): string {
  return '👉 답변: 「진행」(브랜치 생성·커밋·푸시) / 「검증」(수정 없이 검증만 다시) / 「diff」(전체 diff 보기) / 「중단」 / 그 밖의 글은 피드백(추가 수정)';
}

/** 에이전트가 쓴 진짜 보고인지(`## 변경 요약` 절이 있고 중단 안내만 있는 것이 아닌지). */
export function hasRealSummary(summary: string | null | undefined): boolean {
  if (summary == null || summary.trim() === '') {
    return false;
  }
  const body = sectionBody(summary, '변경 요약');
  return body !== null && body !== '' && !body.startsWith('⏱');
}

/**
 * 설계안을 사람 확인 없이 넘겨도 되는지(설계 확인 자동): `## 확인 필요` 절이 **있고** 그 본문이 비었거나 「없음」뿐이다
 * (앞뒤 공백·마침표·`-` 허용). 절이 없으면 false — `section()` 은 절이 없으면 글 전체를 돌려주므로 그것으로 판정하지 않는다.
 */
export function designNeedsNoConfirm(design: string | null | undefined): boolean {
  if (design == null) {
    return false;
  }
  const body = sectionBody(design, '확인 필요');
  return body !== null && /^[\s.-]*(?:없음)?[\s.-]*$/.test(body);
}

/** 화면만 쓰는 `## 한눈에` 절을 뺀 설계안. 리뷰어와 알림에는 같은 내용이 두 번 가지 않게 한다. */
export function withoutGlance(design: string): string {
  return design.replace(/^##\s*한눈에\s*$[\s\S]*?(?=^##\s|(?![\s\S]))/m, '').trim();
}

/** `## 제목` 절의 본문(없으면 글 전체). */
export function section(text: string | null | undefined, title: string): string {
  if (text == null) {
    return '';
  }
  return sectionBody(text, title) ?? text.trim();
}

export function sectionBody(text: string, title: string): string | null {
  const m = new RegExp(`^##\\s*${escapeRegExp(title)}\\s*$\\n?(.*?)(?=^##\\s|(?![\\s\\S]))`, 'ms').exec(text);
  return m === null ? null : m[1]!.trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function firstLine(s: string): string {
  const i = s.indexOf('\n');
  return (i < 0 ? s : s.slice(0, i)).trim();
}

/** 뜻을 견줄 때 쓰는 정규화: 소문자, 공백·구두점 제거. */
export function norm(s: string | null | undefined): string {
  return s == null ? '' : s.toLowerCase().replace(/[\s.!~?,。、"'`「」]+/g, '');
}

export function abbreviate(s: string | null | undefined, n: number): string {
  if (s == null) {
    return '';
  }
  return s.length > n ? `${s.slice(0, n)}…` : s;
}
