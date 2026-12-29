import { SettingsNav } from '@forgestead/ui/settings/SettingsNav.tsx';
import { type ReactNode, useState } from 'react';

import { api } from '../../lib/api.ts';
import { useResource, useVisible, VisibleContext } from '../../lib/resource.ts';
import { onLink, useRoute } from '../../lib/router.ts';
import { useApp } from '../../lib/store.ts';
import { Backup } from './Backup.tsx';
import { COMMON, type Section, sectionHref, sectionOf } from './sections.ts';
import { ServersCard } from './ServersCard.tsx';
import { StudySettings } from './StudySettings.tsx';

/**
 * 설정: 왼쪽 목록에서 연구 이름이나 공통 구획을 고르고 오른쪽에서 고친다. 톱니바퀴로 열면 보고 있던 연구가 골라져 있다.
 * 한 번 연 구획은 가려 두기만 한다. 다른 구획이나 화면을 보고 와도 고치던 값이 남는다.
 */
export function Settings({ projectId }: { readonly projectId: number }) {
  const route = useRoute();
  const visible = useVisible();
  const projects = useApp((s) => s.projects) ?? [];
  const servers = useResource('servers', (signal) => api.servers.list(signal), { projectId: null });
  // 가려진 동안의 주소는 다른 화면의 것이다
  const [last, setLast] = useState<Section>(projectId);
  const active = route.tab === 'settings' ? sectionOf(route.query, projects, projectId) : last;
  const [opened, setOpened] = useState<readonly Section[]>([]);
  if (active !== last) {
    setLast(active);
  }
  if (!opened.includes(active)) {
    setOpened([...opened, active]);
  }

  const studies = [...projects].sort((a, b) => Number(a.closed !== null) - Number(b.closed !== null));
  const section = (id: Section, body: ReactNode) =>
    opened.includes(id) || id === active ? (
      <VisibleContext.Provider key={id} value={visible && id === active}>
        <div className="ssec" hidden={id !== active}>
          {body}
        </div>
      </VisibleContext.Provider>
    ) : null;

  return (
    <div className="wrap">
      <div className="screen-h">
        <h1>설정</h1>
      </div>
      <div className="sgrid">
        <SettingsNav
          href={sectionHref}
          sections={[
            ...studies.map((p) => ({ id: p.id as Section, label: p.name, group: p.closed === null ? '연구' : '닫은 연구' })),
            ...COMMON.map((c) => ({ ...c, group: '공통' })),
          ]}
          active={active}
          onLink={onLink}
        />
        <div className="spane">
          {studies.map((p) => section(p.id, <StudySettings project={p} servers={servers} />))}
          {section('servers', <ServersCard servers={servers} />)}
          {section('backup', <Backup />)}
        </div>
      </div>
    </div>
  );
}
