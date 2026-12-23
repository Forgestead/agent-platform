import type { MaintainStatus } from '@api/maintain.ts';

import { Branch } from './icons.tsx';

export function RepoLine({ status }: { readonly status: MaintainStatus | null }) {
  if (status === null || !status.enabled) {
    return <span className="mrepo">저장소 상태 확인 중…</span>;
  }
  const s = status;
  if (s.error) {
    return <span className="mrepo err">저장소 상태를 불러오지 못했습니다: {s.error}</span>;
  }
  if (s.branch === undefined) {
    return <span className="mrepo">저장소 상태 확인 중…</span>;
  }
  const files = s.files ?? [];
  const unpushed = s.unpushed ?? [];
  const tip =
    (s.head ? `최근 커밋: ${s.head}\n` : '') +
    (unpushed.length ? `\n올리지 않은 커밋\n${unpushed.join('\n')}\n` : '') +
    (files.length ? `\n변경 파일\n${files.join('\n')}${(s.dirty ?? 0) > files.length ? '\n…' : ''}` : '');
  return (
    <span className="mrepo" title={tip}>
      <Branch />
      <b>{s.branch}</b>
      {s.dirty ? ` · 변경 ${s.dirty}개` : ''}
      {s.ahead ? ` · 올리지 않은 커밋 ${s.ahead}건` : ''}
      {s.behind ? ` · 원격보다 ${s.behind}건 뒤` : ''}
      {!s.dirty && !s.ahead ? ' · 변경 없음' : ''}
    </span>
  );
}
