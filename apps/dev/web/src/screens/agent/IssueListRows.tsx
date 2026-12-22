import type { OpenIssueItem, OpenIssueList } from '@api/agent.ts';

import { stateClass } from '../../lib/format.ts';
import { issueAction, type RepoEntry, repoEntryName, stateName } from './view.ts';

export type IssueListOk = Extract<OpenIssueList, { ok: true }>;

export function RepoButton({
  e,
  index,
  on,
  onPick,
}: {
  readonly e: RepoEntry;
  readonly index: number;
  readonly on: boolean;
  readonly onPick: (path: string) => void;
}) {
  return (
    <button
      type="button"
      className={`ilx-repo ${on ? 'on' : ''}`}
      data-i={index}
      title={e.path}
      aria-current={on ? 'true' : undefined}
      onClick={() => onPick(e.path)}
    >
      <span className="mk">{on ? '▸' : ''}</span>
      <span className="star">{e.target ? '★' : ''}</span>
      <span className="nm">{repoEntryName(e)}</span>
      {e.isPrivate ? <span className="badge gray">비공개</span> : null}
      {e.archived ? <span className="badge wait">보관됨</span> : null}
    </button>
  );
}

export function IssueRow({
  it,
  d,
  archived,
  busy,
  onGo,
  onStart,
}: {
  readonly it: OpenIssueItem;
  readonly d: IssueListOk;
  readonly archived: boolean;
  readonly busy: boolean;
  readonly onGo: () => void;
  readonly onStart: () => void;
}) {
  const act = issueAction(it, archived);
  const url = String(it.webUrl || '');
  const title = it.title || '(제목 없음)';
  return (
    <div className="irow">
      <span className="no">#{it.iid}</span>
      <div style={{ minWidth: 0 }}>
        <div className="tt" title={it.title}>
          {url.startsWith('https://github.com/') ? (
            <a href={url} target="_blank" rel="noopener">
              {title}
            </a>
          ) : (
            title
          )}
        </div>
        <div className="meta">
          {it.state ? <span className={`badge ${stateClass(it.state)}`}>{stateName(it.state)}</span> : null}
          {it.blocked ? (
            <span className="badge err" title={it.blocked}>
              처리 안 함
            </span>
          ) : null}
          {it.labels.map((l) => (
            <span key={l} className={`lb ${l === d.label ? 'on' : ''}`}>
              {l}
            </span>
          ))}
          <span>{it.author}</span>
        </div>
        {it.blocked ? <div className="why">{it.blocked}</div> : null}
      </div>
      {act.kind === 'go' ? (
        <button type="button" className="btn sm" onClick={onGo}>
          {act.label}
        </button>
      ) : act.kind === 'start' ? (
        <button
          type="button"
          className={`btn sm ${act.primary ? 'primary' : ''}`}
          disabled={act.disabled || busy}
          title={act.disabled ? '보관된 저장소는 시작할 수 없습니다' : undefined}
          onClick={onStart}
        >
          {act.label}
        </button>
      ) : null}
    </div>
  );
}
