import type { UpdatesView } from '@api/updates.ts';

import { api } from '../lib/api.ts';
import { ago } from '../lib/overview.ts';
import { Icon, REFRESH_ICON } from './bits.tsx';
import { useAction } from './use-action.ts';

export const DOWNLOAD_ICON = 'M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14';

/** 새 버전의 Forgestead 가 나왔을 때만. 스스로 바꾸지 않고 받을 곳을 연다. */
export function NewShell({ shell }: { readonly shell: UpdatesView['shell'] }) {
  return shell.newer === null ? null : (
    <div className="callout info">
      <span>Forgestead {shell.newer.version} 업데이트가 있습니다.</span>
      <a className="btn sm" href={shell.newer.url} target="_blank" rel="noreferrer">
        <Icon d={DOWNLOAD_ICON} size={15} />
        다운로드
      </a>
    </div>
  );
}

/** 새 버전이 있는지, 언제 확인했는지와 다시 확인하는 단추 */
export function UpdateCheck({
  view,
  reload,
  now,
}: {
  readonly view: UpdatesView;
  readonly reload: () => Promise<void>;
  readonly now: number;
}) {
  const { busy, error, run } = useAction(reload);
  if (!view.managed) {
    return null;
  }
  const why = error ?? view.problem;
  const count = view.platforms.filter((p) => p.outdated).length + (view.shell.newer === null ? 0 : 1);
  return (
    <span className="checked">
      <span role="status">
        {busy ? (
          '새 버전을 확인하는 중'
        ) : why !== null ? (
          <span className="err-text">{why}</span>
        ) : view.checkedAt === null ? (
          '업데이트를 아직 확인하지 않음'
        ) : (
          <>
            {count > 0 ? (
              <b>업데이트 {count}개 있음</b>
            ) : (
              <>
                <span className="tick">
                  <Icon d="M5 12.5l4.5 4.5L19 7.5" size={13} />
                </span>
                <b>모두 최신 버전</b>
              </>
            )}
            <span className="when">{ago(new Date(view.checkedAt).toISOString(), now)} 확인</span>
          </>
        )}
      </span>
      <button type="button" className={`btn sm ${busy ? 'spin' : ''}`} disabled={busy} onClick={() => run(api.updates.check)}>
        <Icon d={REFRESH_ICON} size={15} />
        업데이트 확인
      </button>
    </span>
  );
}
