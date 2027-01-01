/**
 * 소개서: 플랫폼이 자기를 틀에 알리는 것. 켜져 있는 동안 바뀌지 않는다.
 * 틀은 플랫폼의 이름을 코드에 적지 않고 이것만 보고 메뉴, 주소, 폰에서 막을 것을 정한다.
 */
import type { PhoneRules } from './phone.ts';
import type { TransferKind } from './transfer.ts';

/** 약속의 번호. 읽는 쪽이 모르면 안 되는 것을 바꿀 때만 올린다(칸을 더하는 것은 올리지 않는다). */
export const CONTRACT_VERSION = 1;

/** `GET` 으로 {@link Manifest} 를 준다. */
export const MANIFEST_PATH = '/api/shell/manifest';
/** `GET` 으로 `Status`(status.ts)를 준다. */
export const STATUS_PATH = '/api/shell/status';

/** 플랫폼의 포인트 색(`#rrggbb`). 테마마다 하나다. */
export interface Accent {
  readonly dark: string;
  readonly light: string;
}

/** 홈의 플랫폼 카드에서 바로 여는 화면 */
export interface Shortcut {
  readonly label: string;
  /** 플랫폼 안의 경로, `/` 로 시작 */
  readonly href: string;
}

export const SHORTCUT_MAX = 4;

export interface Manifest {
  readonly contract: number;
  /** 주소(`/<id>/`)와 폴더 이름에 쓴다. 영문 소문자, 숫자, `-`. */
  readonly id: string;
  /** 제품 이름(`Dev Agent`) */
  readonly name: string;
  /** 메뉴에 보일 짧은 이름(`개발`) */
  readonly label: string;
  /** 플랫폼의 판(`3.11.1`) */
  readonly version: string;
  /** 메뉴 아이콘: 24x24 칸에 선으로 그리는 SVG path 의 `d`. 그림 파일이나 태그는 받지 않는다. */
  readonly icon: string;
  /** 메뉴와 홈에서 이 플랫폼을 가려 볼 색. 플랫폼 화면의 `--accent` 와 같은 값이다. 없으면 틀이 색을 입히지 않는다. */
  readonly accent?: Accent;
  /** 메뉴에서 눌렀을 때 여는 화면(플랫폼 안의 경로, `/` 로 시작) */
  readonly home: string;
  /** 홈의 카드에 놓을 바로 가기, {@link SHORTCUT_MAX}개까지. 없으면 카드는 첫 화면만 연다. */
  readonly shortcuts?: readonly Shortcut[];
  /** 전체 검색(search.ts)이 찾는 것(`이슈, 리서치, 작업 공간 대화`). 없으면 이 플랫폼은 검색에 답하지 않는다. */
  readonly search?: string;
  /** 다른 플랫폼에서 받을 수 있는 것(transfer.ts). 없으면 받지 않는다. 틀은 모르는 종류를 지나친다. */
  readonly receives?: readonly TransferKind[];
  /** 스킬과 MCP 의 목록(harness.ts)을 준다. */
  readonly harness?: boolean;
  readonly phone: PhoneRules;
}

/** 플랫폼 id 로 쓸 수 있는가. 틀이 스스로 쓰는 주소와 겹치는 이름은 받지 않는다. */
export function validPlatformId(id: string): boolean {
  return /^[a-z][a-z0-9-]{0,30}$/.test(id) && !RESERVED_IDS.has(id);
}

/** 틀의 화면과 API 가 쓰는 첫 조각 */
export const RESERVED_IDS: ReadonlySet<string> = new Set([
  'api',
  'app',
  'home',
  'mobile',
  'notices',
  'search',
  'settings',
  'shell',
  'static',
]);

/** 틀이 아는 약속과 플랫폼의 약속을 맞춰 본다. 맞지 않으면 어느 쪽을 올려야 하는지 알려 준다. */
export function compatibility(platform: number, shell: number = CONTRACT_VERSION): 'ok' | 'update-platform' | 'update-shell' {
  if (platform === shell) {
    return 'ok';
  }
  return platform < shell ? 'update-platform' : 'update-shell';
}
