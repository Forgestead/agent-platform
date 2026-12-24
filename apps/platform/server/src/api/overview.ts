import type { Accent, Shortcut } from '@forgestead/contract/manifest.ts';
import type { Notice, Status } from '@forgestead/contract/status.ts';

import type { PlatformView } from './platforms.ts';

/** 홈과 왼쪽 메뉴가 그리는 플랫폼 하나. 주소(`home`, 상태의 `href`)는 모두 틀의 주소(`/dev/…`)다. */
export interface PlatformOverview extends PlatformView {
  /** SVG path 의 `d`. 틀이 뜬 뒤로 한 번도 켜지지 않았으면 null. */
  readonly icon: string | null;
  /** 포인트 색. 알려 주지 않는 플랫폼이면 null. */
  readonly accent: Accent | null;
  readonly home: string;
  /** 홈의 카드에 놓을 바로 가기. 꺼져 있거나 알려 주지 않으면 빈 목록 */
  readonly shortcuts: readonly Shortcut[];
  /** 전체 검색이 이 플랫폼에서 찾는 것. 꺼져 있거나 검색에 답하지 않는 버전이면 null */
  readonly search: string | null;
  readonly status: Status | null;
  /** 플랫폼의 알림과 틀이 남긴 알림(활성화, 설치, 비정상 종료). 새것부터. 꺼져 있으면 마지막으로 받은 것까지 */
  readonly notices: readonly Notice[];
  /** 켜져 있는데 상태를 보일 수 없는 까닭 */
  readonly problem: string | null;
}

export interface OverviewView {
  readonly platforms: readonly PlatformOverview[];
}
