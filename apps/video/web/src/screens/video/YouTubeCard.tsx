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
          {inSettings ? (
            '아래에서 Google OAuth 클라이언트(종류 「데스크톱 앱」)를 저장하면 여기서 유튜브를 연결할 수 있습니다.'
          ) : (
            <>
              아직 유튜브를 설정하지 않았습니다. 영상은 지금도 만들 수 있고, 업로드하려면{' '}
              <a href={appUrl('/settings#s=youtube')} onClick={onLink}>
                설정
              </a>
              에서 Google 클라이언트를 등록하세요.
            </>
          )}
        </p>
      </section>
    );
  }
  const connect = async () => {
    try {
      const { url } = await api.connectYouTube();
      window.open(url, '_blank', 'noopener');
      toast('새 창에서 Google 계정을 선택하고 허용한 뒤 이 창으로 돌아오세요.');
    } catch (e) {
      toastError(e);
    }
  };
  const disconnect = async () => {
    if (
      !(await confirmAsk(
        '유튜브 연결을 끊을까요?',
        '이미 업로드한 영상은 그대로 남습니다. 다시 업로드하려면 새로 연결해야 합니다.',
        '끊기',
      ))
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
          {status.lost && <span className="badge err">연결 끊김</span>}
          <span className="hint">
            {status.lost
              ? '유튜브 연결이 끊겨 업로드와 통계를 사용할 수 없습니다. 다시 연결하세요.'
              : '연결하면 완성된 영상을 비공개로 업로드합니다. 확인한 뒤 공개로 전환하세요.'}
          </span>
          <span className="sp" />
          {!inSettings && (
            <a className="btn sm" href={appUrl('/settings#s=youtube')} onClick={onLink}>
              설정
            </a>
          )}
          <button className="btn primary sm" onClick={() => void connect()}>
            {status.lost ? '다시 연결' : '유튜브 연결'}
          </button>
        </div>
      )}
    </section>
  );
}
