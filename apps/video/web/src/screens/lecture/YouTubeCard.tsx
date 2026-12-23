import type { YouTubeStatus } from '@api/lecture.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useEffect } from 'react';

import { api } from '../../lib/api.ts';
import { onLink } from '../../lib/router.ts';
import { confirmAsk } from '../../ui/confirm.tsx';
import { toast, toastError } from '../../ui/toast.tsx';

/**
 * 유튜브 연결 카드. 연결은 새 창의 Google 동의 화면에서 끝나므로, 이 창으로 돌아오면(창 초점) 상태를 다시 읽는다.
 */
export function YouTubeCard({
  status,
  reload,
  inSettings = false,
}: {
  readonly status: YouTubeStatus | null;
  readonly reload: () => void;
  /** 설정 화면 안이면 「설정」 길잡이를 보이지 않는다. */
  readonly inSettings?: boolean;
}) {
  useEffect(() => {
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [reload]);

  if (status === null) {
    return (
      <section className="card lec-yt">
        <div className="skel" style={{ width: '35%' }} />
      </section>
    );
  }
  if (!status.configured) {
    return (
      <section className="card lec-yt">
        <h2>유튜브</h2>
        <p className="hint">
          유튜브에 올리려면 Google Cloud 의 OAuth 클라이언트(종류 「데스크톱 앱」)가 필요합니다. 홈 폴더의 <code>.env</code> 에{' '}
          <code>VIDEO_AGENT_GOOGLE_CLIENT_ID</code>, <code>VIDEO_AGENT_GOOGLE_CLIENT_SECRET</code> 를 넣고 Video Agent 를 다시 시작하세요.
          그 전에도 영상은 만들어집니다.
        </p>
      </section>
    );
  }
  const connect = async () => {
    try {
      const { url } = await api.connectYouTube();
      window.open(url, '_blank', 'noopener');
      toast('새 창에서 Google 계정을 고르고 허용하세요. 끝나면 이 창으로 돌아오세요.');
    } catch (e) {
      toastError(e);
    }
  };
  const disconnect = async () => {
    if (
      !(await confirmAsk('유튜브 연결을 끊을까요?', '올린 영상은 유튜브에 그대로 남습니다. 다시 올리려면 다시 연결해야 합니다.', '끊기'))
    ) {
      return;
    }
    try {
      await api.disconnectYouTube();
      reload();
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <section className="card lec-yt">
      <h2>유튜브</h2>
      {status.connected ? (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span className="badge ok">연결됨</span>
          <b>{status.channelTitle}</b>
          <span className="sp" />
          <button className="btn sm" onClick={() => void disconnect()}>
            연결 끊기
          </button>
        </div>
      ) : (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span className="hint">연결하면 영상이 나올 때마다 비공개로 올리고, 확인한 뒤 공개로 바꿉니다.</span>
          <span className="sp" />
          {!inSettings && (
            <a className="btn sm" href={appUrl('/settings')} onClick={onLink}>
              설정
            </a>
          )}
          <button className="btn primary sm" onClick={() => void connect()}>
            유튜브 연결
          </button>
        </div>
      )}
    </section>
  );
}
