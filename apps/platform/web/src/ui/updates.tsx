import type { UpdatesView } from '@api/updates.ts';

import { api } from '../lib/api.ts';
import { ago } from '../lib/overview.ts';
import { Icon, RefreshButton } from './bits.tsx';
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

/** 업데이트를 언제 확인했는지와 다시 확인하는 단추 */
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
  return (
    <span className="checked">
      <span role="status">
        {busy ? (
          '확인 중'
        ) : why !== null ? (
          <span className="err-text">{why}</span>
        ) : view.checkedAt === null ? (
          '아직 확인하지 않음'
        ) : (
          <>
            <span className="tick">
              <Icon d="M5 12.5l4.5 4.5L19 7.5" size={13} />
            </span>
            {ago(new Date(view.checkedAt).toISOString(), now)} 확인함
          </>
        )}
      </span>
      <RefreshButton label="업데이트 확인" busy={busy} onClick={() => run(api.updates.check)} />
    </span>
  );
}
