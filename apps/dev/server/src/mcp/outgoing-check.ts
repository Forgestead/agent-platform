import { maskSecrets } from '../issue/review-texts.ts';

/**
 * 외부 문서 서비스로 보낼 검색어의 검사. 저장소의 내용이 섞인 것으로 보이면 이유를 돌려준다.
 * 꼴로 거르는 것이라 업무 내용을 풀어 쓴 문장까지 막지는 못한다. 그런 저장소는 프로젝트 설정에서 조회를 끈다.
 */
export const QUERY_MAX = 300;
/** 이보다 짧은 저장소 이름은 보통 낱말과 구분할 수 없어 `owner/repo` 로만 본다. */
const NAME_MIN = 5;

export function outgoingProblem(text: string, projectPath: string): string | null {
  if (text.length > QUERY_MAX) {
    return `${QUERY_MAX}자보다 긴 글`;
  }
  if (/[\r\n]|```/.test(text) || (text.match(/;/g)?.length ?? 0) > 1) {
    return '여러 줄이거나 코드로 보이는 글';
  }
  if (maskSecrets(text) !== text) {
    return '토큰이나 키로 보이는 글';
  }
  if (/[\w.+-]+@[\w-]+\.[\w.-]+/.test(text) || /\b\d{1,3}(\.\d{1,3}){3}\b/.test(text)) {
    return '이메일이나 IP 주소';
  }
  if (
    /\b[a-z][a-z+.-]*:\/\//i.test(text) ||
    /(^|[\s"'`(])(~|[a-z]:)?[\\/][\w.-]+[\\/]/i.test(text) ||
    /[\w.-]+[\\/][\w.-]+[\\/][\w.-]+/.test(text)
  ) {
    return '파일 경로나 주소';
  }
  if (/[\w-]+[\\/][\w.-]+\.(java|kt|xml|vue|[cm]?[jt]sx?|sql|ya?ml|properties|py|go|md)\b/i.test(text)) {
    return '파일 경로나 주소';
  }
  return namesProject(text, projectPath) ? '저장소 이름' : null;
}

/** `Villa_Insight-WEB` 을 「villa insight web」으로 풀어 써도 알아본다. */
export function namesProject(text: string, projectPath: string): boolean {
  const name = squash(projectPath.split('/').at(-1) ?? '');
  return text.toLowerCase().includes(projectPath.toLowerCase()) || (name.length >= NAME_MIN && squash(text).includes(name));
}

const squash = (s: string): string => s.toLowerCase().replace(/[\s._-]+/g, '');
