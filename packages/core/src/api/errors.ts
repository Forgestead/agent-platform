/**
 * 오류 응답 본문. core 접근 거부(403, `http/access-control.ts`)와 제품 API 의 오류(`http/respond.ts` 의 `errorBody`)가
 * 같은 모양이다. 화면은 `result` 를 그대로 보여 준다.
 */
export interface ErrorBody {
  readonly ok: false;
  readonly result: string;
}
