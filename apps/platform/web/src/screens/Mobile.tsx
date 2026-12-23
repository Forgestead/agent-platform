import type { DeviceView, MobileStatus, PairingStarted, TailscaleResult } from '@api/mobile.ts';
import type { OverviewView } from '@api/overview.ts';
import { type FormEvent, useState } from 'react';

import { api } from '../lib/api.ts';
import { ago, PLAIN_ICON } from '../lib/overview.ts';
import { usePolled } from '../lib/use-polled.ts';
import { Empty, Head, Icon } from '../ui/bits.tsx';
import { useAction } from '../ui/use-action.ts';

const PHONE_ICON = 'M8 3h8a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 16 21H8a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 8 3zM11 18h2';

interface PartProps {
  readonly status: MobileStatus;
  readonly reload: () => Promise<void>;
}

export function Mobile({ view, now }: { readonly view: OverviewView; readonly now: number }) {
  // 폰이 등록을 청하는 것을 알아채야 해서 자주 읽는다
  const { value: status, error, reload } = usePolled(api.mobile.status, 2_000);
  return (
    <>
      <Head title="모바일 연동" sub="폰에서 작업을 승인하고 새 작업을 맡길 수 있습니다. 설치된 플랫폼만 폰에 표시됩니다." />
      {error === null ? null : <p className="callout err">{error}</p>}
      {status === null ? null : (
        <>
          {status.problem === null ? null : <p className="callout err">{status.problem}</p>}
          {status.appBuilt ? null : (
            <p className="callout warn">폰 화면이 빌드되지 않았습니다. bun run start로 Forgestead를 다시 실행하세요.</p>
          )}
          <div className="cols">
            <div className="stack">
              <Address status={status} reload={reload} />
              <Phones status={status} reload={reload} now={now} />
            </div>
            <div className="side">
              <OnPhone view={view} status={status} />
              <Confirm status={status} reload={reload} />
            </div>
          </div>
        </>
      )}
    </>
  );
}

function Address({ status, reload }: PartProps) {
  const { busy, error, run } = useAction(reload);
  const [answer, setAnswer] = useState<TailscaleResult | null>(null);
  const [url, setUrl] = useState('');
  const connect = async (): Promise<void> => {
    setAnswer(null);
    setAnswer(await api.mobile.tailscale());
  };
  const save = (e: FormEvent): void => {
    e.preventDefault();
    run(() => api.mobile.settings({ publicUrl: url }).then(() => setUrl('')));
  };
  return (
    <section className="card">
      <h2>연결</h2>
      {status.publicUrl === null ? (
        <p className="m">
          PC와 폰에 <a href="https://tailscale.com/download">Tailscale</a>을 설치하고 같은 계정으로 로그인한 뒤 연결하세요. 내 기기에서만
          열리는 주소가 만들어집니다.
        </p>
      ) : (
        <p className="addr">{status.publicUrl}</p>
      )}
      <div className="acts">
        <button type="button" className={`btn ${status.publicUrl === null ? 'primary' : ''}`} disabled={busy} onClick={() => run(connect)}>
          {status.publicUrl === null ? 'Tailscale로 연결' : '다시 연결'}
        </button>
      </div>
      {answer === null || answer.ok ? null : (
        <p className="err-text">
          {answer.result}{' '}
          {answer.link === undefined ? null : (
            <a href={answer.link} target="_blank" rel="noreferrer">
              링크 열기
            </a>
          )}
        </p>
      )}
      <details>
        <summary>주소 직접 입력</summary>
        <form className="acts" onSubmit={save}>
          <input
            type="url"
            required
            aria-label="폰에서 여는 주소"
            placeholder="https://my-mac.tail1234.ts.net"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <button type="submit" className="btn" disabled={busy}>
            저장
          </button>
        </form>
      </details>
      {error === null ? null : <p className="err-text">{error}</p>}
    </section>
  );
}

function Phones({ status, reload, now }: PartProps & { readonly now: number }) {
  const { busy, error, run } = useAction(reload);
  const [pairing, setPairing] = useState<(PairingStarted & { readonly known: readonly string[] }) | null>(null);
  const known = status.devices.map((d) => d.id);
  // 폰이 코드를 쓰면 QR 은 할 일을 다했다. 이제 볼 것은 아래의 확인 숫자다
  if (pairing !== null && (pairing.expiresAt <= Date.now() || known.some((id) => !pairing.known.includes(id)))) {
    setPairing(null);
  }
  const ready = status.publicUrl !== null && status.problem === null;
  return (
    <section className="card">
      <h2>
        폰 {known.length === 0 ? null : <span className="c">{known.length}</span>}
        <button
          type="button"
          className={`btn ${ready && known.length === 0 ? 'primary' : ''}`}
          disabled={busy || !ready}
          title={ready ? undefined : '먼저 위에서 연결하세요'}
          onClick={() => run(async () => setPairing({ ...(await api.mobile.pair()), known }))}
        >
          폰 추가
        </button>
      </h2>
      {pairing === null ? null : <Pairing p={pairing} />}
      {known.length === 0 && pairing === null ? (
        <Empty>{ready ? '「폰 추가」를 누르면 폰으로 스캔할 QR 코드가 표시됩니다.' : '연결하면 폰을 등록할 수 있습니다.'}</Empty>
      ) : (
        <ul className="rows">
          {status.devices.map((d) => (
            <Phone key={d.id} d={d} now={now} reload={reload} />
          ))}
        </ul>
      )}
      {error === null ? null : <p className="err-text">{error}</p>}
    </section>
  );
}

function Pairing({ p }: { readonly p: PairingStarted }) {
  const until = new Date(p.expiresAt).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  return (
    <div className="pair">
      {/* 틀의 서버가 만든 SVG 다 */}
      {p.svg === null ? null : <div className="qr" role="img" aria-label="등록 QR" dangerouslySetInnerHTML={{ __html: p.svg }} />}
      <ol>
        <li>폰 카메라로 QR 코드를 스캔해 주소를 엽니다.</li>
        <li>공유 메뉴의 「홈 화면에 추가」를 누르고, 홈 화면의 아이콘으로 엽니다.</li>
        <li>
          이 코드를 입력합니다. {until}까지 한 번만 쓸 수 있습니다.
          <b className="code">
            {p.code.slice(0, 4)}-{p.code.slice(4)}
          </b>
        </li>
      </ol>
    </div>
  );
}

function Phone({ d, now, reload }: { readonly d: DeviceView; readonly now: number; readonly reload: () => Promise<void> }) {
  const { busy, error, run } = useAction(reload);
  const ask = (question: string, work: () => Promise<unknown>): void => {
    if (window.confirm(question)) {
      run(work);
    }
  };
  const failed = error === null ? null : <p className="err-text">{error}</p>;
  if (d.status === 'pending') {
    return (
      <li className="plat">
        <div className="line">
          <span className="mark">
            <Icon d={PHONE_ICON} />
          </span>
          <span className="b">
            <span className="t">{d.name}</span>
            <span className="m">폰에 표시된 숫자와 같을 때만 승인하세요.</span>
          </span>
          <b className="code">{d.verifyCode}</b>
          <span className="acts">
            <button type="button" className="btn" disabled={busy} onClick={() => run(() => api.mobile.remove(d.id))}>
              거부
            </button>
            <button type="button" className="btn primary" disabled={busy} onClick={() => run(() => api.mobile.approve(d.id))}>
              승인
            </button>
          </span>
        </div>
        {failed}
      </li>
    );
  }
  const seen = d.lastSeenAt === null ? '접속 기록 없음' : `${ago(new Date(d.lastSeenAt).toISOString(), now)} 접속`;
  return (
    <li className="plat">
      <div className="line">
        <span className="mark">
          <Icon d={PHONE_ICON} />
        </span>
        <span className="b">
          <span className="t">{d.name}</span>
          <span className="m">
            {[seen, d.push ? '알림 켜짐' : '알림 꺼짐', d.passkey ? null : '본인 확인 미등록'].filter(Boolean).join(', ')}
          </span>
        </span>
        <span className="acts">
          {d.passkey ? (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => ask('폰에서 본인 확인을 다시 등록하게 할까요?', () => api.mobile.resetPasskey(d.id))}
            >
              본인 확인 초기화
            </button>
          ) : null}
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => ask(`${d.name} 등록을 해제할까요? 연결이 바로 끊어집니다.`, () => api.mobile.remove(d.id))}
          >
            해제
          </button>
        </span>
      </div>
      {failed}
    </li>
  );
}

function OnPhone({ view, status }: { readonly view: OverviewView; readonly status: MobileStatus }) {
  return (
    <section className="card">
      <h2>폰에 표시되는 플랫폼</h2>
      {status.platforms.length === 0 ? <Empty>설치된 플랫폼이 없습니다.</Empty> : null}
      <ul className="rows">
        {status.platforms.map((p) => (
          <li key={p.id} className="r">
            <span className="who">
              <Icon d={view.platforms.find((x) => x.id === p.id)?.icon ?? PLAIN_ICON} />
              {p.label}
            </span>
            <span className="b" />
            <span className={`badge ${p.running ? 'ok' : ''}`}>{p.running ? '실행 중' : '중지됨'}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Confirm({ status, reload }: PartProps) {
  const { busy, error, run } = useAction(reload);
  const change = (on: boolean): void => {
    if (on || window.confirm('끄면 잠금이 풀린 폰을 가진 사람이 확인 없이 승인하거나 작업을 실행할 수 있습니다. 끌까요?')) {
      run(() => api.mobile.settings({ confirmRequired: on }));
    }
  };
  return (
    <section className="card">
      <h2>
        본인 확인
        <span className="sw">
          <input
            type="checkbox"
            aria-label="본인 확인"
            checked={status.confirmRequired}
            disabled={busy}
            onChange={(e) => change(e.target.checked)}
          />
          <i />
        </span>
      </h2>
      <p className="m">폰에서 승인하거나 작업을 실행할 때 Face ID나 지문으로 확인합니다. 한 번 확인하면 10분 동안 유지됩니다.</p>
      {error === null ? null : <p className="err-text">{error}</p>}
    </section>
  );
}
