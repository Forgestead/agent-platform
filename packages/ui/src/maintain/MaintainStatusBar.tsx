import { type MaintainStatus, repoDetail, repoSummary } from '@forgestead/agent-core/api/maintain.ts';

import { Branch, Refresh } from '../icons.tsx';

/** 플랫폼 관리 창 아래 줄: 저장소 상태, 「푸시」, 「재시작 적용」. 감시자가 없이 띄웠으면 단추 대신 안내를 적는다. */
export function MaintainStatusBar({
  status,
  locked,
  onPush,
  onRestart,
}: {
  readonly status: MaintainStatus | null;
  /** 요청을 처리하는 중이면 단추를 잠근다. */
  readonly locked: boolean;
  readonly onPush: () => void;
  readonly onRestart: () => void;
}) {
  if (status?.enabled !== true) {
    return (
      <div className="mstat">
        <span className="mrepo">{status === null ? '저장소 상태 확인 중…' : status.reason}</span>
      </div>
    );
  }
  const wait = '작업이 끝난 뒤에 누를 수 있습니다';
  return (
    <div className="mstat">
      {status.error === null ? (
        <span className="mrepo" title={repoDetail(status)}>
          <Branch />
          <b>{status.branch}</b>
          <span className="mrs">{repoSummary(status)}</span>
        </span>
      ) : (
        <span className="mrepo err">저장소 상태를 불러오지 못했습니다: {status.error}</span>
      )}
      <span className="sp" />
      {status.restart === 'manual' ? <span className="mhint">소스가 바뀌었습니다. 플랫폼을 껐다 켜면 반영됩니다.</span> : null}
      {status.canPush ? (
        <button type="button" className="btn sm" disabled={locked} title={locked ? wait : undefined} onClick={onPush}>
          푸시{status.ahead > 0 ? ` ${status.ahead}건` : ''}
        </button>
      ) : null}
      {status.restart === 'button' ? (
        <button
          type="button"
          className="btn sm primary"
          disabled={locked}
          title={locked ? wait : '프로그램이 바뀌었습니다. 재시작해야 반영됩니다'}
          onClick={onRestart}
        >
          <Refresh />
          재시작 적용
        </button>
      ) : null}
    </div>
  );
}
