import { appUrl } from '@forgestead/contract/base.ts';
import type { MouseEvent } from 'react';

export interface SettingsSection<T extends string | number = string> {
  readonly id: T;
  readonly label: string;
  /** 같은 묶음끼리 이어 둔다. 묶음이 바뀌는 자리에 이름을 적는다 */
  readonly group?: string;
  /** 이 구획에서 확인할 것. 이름 뒤에 점을 찍는다 */
  readonly alert?: string | null;
}

/** 설정 화면 왼쪽의 구획 목록. 고른 구획은 주소에 있고, 어디에 적을지는 화면이 정한다(`href`). */
export function SettingsNav<T extends string | number>({
  href,
  sections,
  active,
  onLink,
}: {
  /** 구획의 플랫폼 안 경로 */
  readonly href: (id: T) => string;
  readonly sections: readonly SettingsSection<T>[];
  readonly active: T;
  readonly onLink?: (e: MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <nav className="snav" aria-label="설정 구획">
      {sections.map((s, i) => [
        s.group !== undefined && s.group !== sections[i - 1]?.group ? (
          <span key={`group-${s.group}`} className="sg">
            {s.group}
          </span>
        ) : null,
        <a
          key={s.id}
          href={appUrl(href(s.id))}
          data-sec={s.id}
          className={s.id === active ? 'on' : undefined}
          aria-current={s.id === active ? 'page' : undefined}
          onClick={onLink}
        >
          <span className="sl">{s.label}</span>
          {s.alert == null ? null : <span className="sdot" role="img" aria-label={s.alert} title={s.alert} />}
        </a>,
      ])}
    </nav>
  );
}
