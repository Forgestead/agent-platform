/**
 * 올리기에서 거부한 파일의 보이는 글. 서버의 400 응답(`result`)과 화면의 알림이 함께 쓴다 — 파일 이름은 여기서만 붙인다.
 * 그래서 거부 이유(`Rejection.reason`, 검사 함수의 오류 글)에는 파일 이름을 넣지 않는다.
 * (이 폴더 규칙대로 아무것도 가져오지 않는다 — 인자는 `Rejection` 과 같은 꼴.)
 */
export function rejectionText(r: { readonly file: string; readonly reason: string }): string {
  return `${r.file}: ${r.reason}`;
}
