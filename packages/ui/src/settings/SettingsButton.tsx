import { appUrl } from '@forgestead/contract/base.ts';
import type { MouseEvent } from 'react';

import { Gear } from '../icons.tsx';

export interface SettingsButtonProps {
  /** 설정 화면의 플랫폼 안 경로 */
  readonly href: string;
  /** 설정 화면을 보고 있는가 */
  readonly on: boolean;
  /** Alt+숫자 */
  readonly shortcut: string;
  /** 설정에서 확인할 것이 있으면 그 이유. 단추에 점을 찍는다 */
  readonly alert?: string | null;
  readonly onLink?: (e: MouseEvent<HTMLAnchorElement>) => void;
}

/** 상단바 오른쪽의 톱니바퀴. 누르면 플랫폼의 설정 화면을 연다. */
export function SettingsButton({ href, on, shortcut, alert = null, onLink }: SettingsButtonProps) {
  const label = alert === null ? '설정' : `설정: ${alert}`;
  return (
    <a
      className={`icon-btn${on ? ' on' : ''}${alert === null ? '' : ' alert'}`}
      id="settingsBtn"
      href={appUrl(href)}
      title={`${label} (Alt+${shortcut})`}
      aria-label={label}
      aria-current={on ? 'page' : undefined}
      onClick={onLink}
    >
      <Gear />
    </a>
  );
}
