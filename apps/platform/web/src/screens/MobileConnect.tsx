import type { MobileStatus, TailscaleResult, TailscaleStep, TailscaleStepId, TailscaleView } from '@api/mobile.ts';
import { type FormEvent, useEffect, useState } from 'react';

import { api } from '../lib/api.ts';
import type { Polled } from '../lib/use-polled.ts';
import { Icon } from '../ui/bits.tsx';
import { useAction } from '../ui/use-action.ts';

const CHECK = 'M5 12.5l4.5 4.5L19 7.5';
const STEP: Readonly<Record<TailscaleStepId, string>> = {
  install: 'Tailscale 설치',
  login: '로그인과 연결',
  https: 'HTTPS 인증서',
  address: '모바일에서 여는 주소',
  phone: '모바일의 Tailscale',
};

interface MobileConnectProps {
  readonly status: MobileStatus;
  readonly reload: () => Promise<void>;
  readonly tail: Polled<TailscaleView>;
}

/** Tailscale 이 아닌 주소를 직접 넣어 쓴다. 그러면 Tailscale 의 단계와 기기를 보이지 않는다 */
export function ownAddress(status: MobileStatus): boolean {
  return status.publicUrl !== null && !status.publicUrl.includes('.ts.net');
}

/** 폰에서 열리는 주소를 만든다. 어느 단계에서 막혔는지, 무엇을 할지, 무엇을 했는지 보여 준다. */
export function MobileConnect({ status, reload, tail }: MobileConnectProps) {
  const { value: view, error: unread, reload: look } = tail;
  const { busy, error, run } = useAction(() => Promise.all([reload(), look()]));
  const [answer, setAnswer] = useState<TailscaleResult | null>(null);
  const [connecting, setConnecting] = useState(false);
  const connect = async (): Promise<void> => {
    setAnswer(null);
    setConnecting(true);
    try {
      setAnswer(await api.mobile.connect());
    } finally {
      setConnecting(false);
    }
  };
  // HTTPS 를 허용하러 갔다 오면 다시 누르지 않아도 이어서 연결한다
  const allowed =
    answer?.ok === false && answer.link !== undefined && view?.steps.some((s) => s.id === 'https' && s.state === 'ok') === true;
  const [asked, setAsked] = useState(false);
  const resume = asked && allowed && !busy;
  useEffect(() => {
    if (resume) {
      setAsked(false);
      run(connect);
    }
    // 허용된 것을 알아챈 때 한 번만 돈다
  }, [resume]);
  return (
    <section className="card">
      <h2>연결</h2>
      {status.publicUrl === null ? (
        <p className="m">PC와 모바일을 Tailscale로 연결하면 내 기기에서만 열리는 주소가 만들어집니다.</p>
      ) : (
        <p className="addr">{status.publicUrl}</p>
      )}
      {ownAddress(status) || view === null ? null : <Steps view={view} />}
      <div className="acts">
        <button
          type="button"
          className={`btn ${status.publicUrl === null ? 'primary' : ''}`}
          disabled={busy}
          onClick={() => {
            setAsked(true);
            run(connect);
          }}
        >
          {connecting ? '연결 중…' : status.publicUrl === null ? 'Tailscale로 연결' : '다시 연결'}
        </button>
      </div>
      {answer === null || answer.ok ? null : (
        <p className="err-text" role="alert">
          {answer.result} {answer.link === undefined ? null : <Link to={answer.link} />}
        </p>
      )}
      {error === null && unread === null ? null : <p className="err-text">{error ?? unread}</p>}
      {view === null || view.log.length === 0 ? null : (
        <details>
          <summary>연결 기록</summary>
          <pre className="out">
            {view.log
              .map((l) => `${new Date(l.at).toLocaleTimeString('ko-KR', { hour12: false })}  ${l.error ? '[오류] ' : ''}${l.text}`)
              .join('\n')}
          </pre>
        </details>
      )}
      <OwnAddress reload={reload} />
    </section>
  );
}

function Steps({ view }: { readonly view: TailscaleView }) {
  return (
    <>
      <ol className="steps">
        {view.steps.map((s) => (
          <Step key={s.id} s={s} />
        ))}
      </ol>
      {view.health.map((h) => (
        <p key={h} className="err-text">
          Tailscale 알림: {h}
        </p>
      ))}
    </>
  );
}

const STATE: Readonly<Record<TailscaleStep['state'], string>> = { ok: '완료', todo: '확인 필요', waiting: '대기 중' };

function Step({ s }: { readonly s: TailscaleStep }) {
  return (
    <li className={s.state}>
      {s.state === 'ok' ? (
        <span className="tick">
          <Icon d={CHECK} size={12} />
        </span>
      ) : (
        <span className="dot" />
      )}
      <span className="b">
        <span className="t">{STEP[s.id]}</span>
        {s.detail === undefined ? null : (
          <span className="m">
            {s.detail} {s.link === undefined ? null : <Link to={s.link} />}
          </span>
        )}
      </span>
      <span className={`badge ${s.state === 'ok' ? 'ok' : s.state === 'todo' ? 'warn' : ''}`}>{STATE[s.state]}</span>
    </li>
  );
}

function Link({ to }: { readonly to: string }) {
  return (
    <a href={to} target="_blank" rel="noreferrer">
      링크 열기
    </a>
  );
}

function OwnAddress({ reload }: { readonly reload: () => Promise<void> }) {
  const { busy, error, run } = useAction(reload);
  const [url, setUrl] = useState('');
  const save = (e: FormEvent): void => {
    e.preventDefault();
    run(() => api.mobile.settings({ publicUrl: url }).then(() => setUrl('')));
  };
  return (
    <details>
      <summary>주소 직접 입력</summary>
      <form className="acts" onSubmit={save}>
        <input
          type="url"
          required
          aria-label="모바일에서 여는 주소"
          placeholder="https://my-mac.tail1234.ts.net"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <button type="submit" className="btn" disabled={busy}>
          저장
        </button>
      </form>
      {error === null ? null : <p className="err-text">{error}</p>}
    </details>
  );
}
