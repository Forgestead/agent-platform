/**
 * 보내기: 한 플랫폼의 화면이 다른 플랫폼에 글과 그림을 넘긴다. 받는 플랫폼은 소개서의 `receives` 에 받을 수 있는 것을 적고
 * {@link RECEIVE_PATH} 를 연다. 화면은 틀의 `/api/receivers` 로 받을 곳을 찾으므로, 틀 없이 띄웠거나 받을 플랫폼이 없으면
 * 보내기 단추가 없다.
 */

/**
 * - `issue`: 개발할 일. 받는 쪽은 후보로만 두고, 등록과 시작은 사람이 정한다.
 * - `video`: 영상으로 만들 내용(설명 글과 그림)
 */
export type TransferKind = 'issue' | 'video';

/** `GET ?kind=<종류>` 로 {@link ReceiveOptions} 를, `POST`(multipart)로 {@link Received} 를 준다. */
export const RECEIVE_PATH = '/api/shell/receive';
/** 틀의 주소. `GET ?kind=<종류>` 로 {@link ReceiversView} 를 준다. */
export const RECEIVERS_PATH = '/api/receivers';

export const TRANSFER_TITLE_MAX = 200;
export const TRANSFER_BODY_MAX = 60_000;
export const TRANSFER_FILES_MAX = 10;

export interface ReceiveOptions {
  /** 받는 쪽에서 고를 자리(저장소). null 이면 고를 것이 없다. */
  readonly places: readonly string[] | null;
  /** 지금 받을 수 없는 이유. 받을 수 있으면 null. */
  readonly blocked: string | null;
}

export interface Receiver extends ReceiveOptions {
  readonly id: string;
  /** 짧은 이름(`개발`) */
  readonly label: string;
}

export interface ReceiversView {
  readonly receivers: readonly Receiver[];
}

/** multipart 의 `data` 칸(JSON). 그림은 `file` 칸에 여럿. */
export interface Transfer {
  readonly kind: TransferKind;
  readonly title: string;
  /** 마크다운 */
  readonly body: string;
  /** {@link ReceiveOptions.places} 에서 고른 것 */
  readonly place: string | null;
  /** 보낸 곳(`연구 「캐시 정책」`). 받은 글에 적는다. */
  readonly from: string;
}

export type Received =
  | {
      readonly ok: true;
      readonly result: string;
      /** 받은 것을 볼 화면(플랫폼 안의 경로) */
      readonly href: string;
    }
  | { readonly ok: false; readonly result: string };

const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= max;

/** 받은 `data`. 꼴이 다르면 이유를 글로 준다. */
export function parseTransfer(raw: string): Transfer | string {
  let v: Partial<Record<keyof Transfer, unknown>> | null;
  try {
    v = JSON.parse(raw) as typeof v;
  } catch {
    v = null;
  }
  if (typeof v !== 'object' || v === null || (v.kind !== 'issue' && v.kind !== 'video')) {
    return '보낸 내용을 읽지 못했습니다.';
  }
  const { kind, title, body, place = null, from } = v;
  if (!isText(title, TRANSFER_TITLE_MAX)) {
    return `제목은 1~${TRANSFER_TITLE_MAX}자여야 합니다.`;
  }
  if (!isText(body, TRANSFER_BODY_MAX)) {
    return `내용은 1~${TRANSFER_BODY_MAX.toLocaleString('ko-KR')}자여야 합니다.`;
  }
  if (!isText(from, TRANSFER_TITLE_MAX) || !(place === null || isText(place, TRANSFER_TITLE_MAX))) {
    return '보낸 내용을 읽지 못했습니다.';
  }
  return { kind, title: title.trim(), body: body.trim(), place, from: from.trim() };
}
