import type { DeviceView, MobileStatus, PairingStarted, TailscaleView } from '@api/mobile.ts';
import type { OverviewView } from '@api/overview.ts';
import { useEffect, useState } from 'react';

import { api } from '../lib/api.ts';
import { ago } from '../lib/overview.ts';
import { usePolled } from '../lib/use-polled.ts';
import { Empty, Head, Icon, PlatformIcon } from '../ui/bits.tsx';
import { useAction } from '../ui/use-action.ts';
import { MobileConnect, ownAddress } from './MobileConnect.tsx';
import { PhoneGuide, TailnetDevices } from './MobileTailnet.tsx';

const PHONE_ICON = 'M8 3h8a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 16 21H8a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 8 3zM11 18h2';

interface PartProps {
  readonly status: MobileStatus;
  readonly reload: () => Promise<void>;
}

export function Mobile({ view, now }: { readonly view: OverviewView; readonly now: number }) {
  // 폰이 등록을 청하는 것을 알아채야 해서 자주 읽는다
  const { value: status, error, reload } = usePolled(api.mobile.status, 2_000);
  const tail = usePolled(api.mobile.tailscale, 4_000);
  const tailnet = status === null || ownAddress(status) ? null : tail.value;
  return (
    <>
      <Head title="모바일 연동" sub="모바일에서 작업을 승인하고 새 작업을 시작할 수 있습니다. 설치된 플랫폼만 모바일에 표시됩니다." />
      {error === null ? null : <p className="callout err">{error}</p>}
      {status === null ? null : (
        <>
          {status.problem === null ? null : <p className="callout err">{status.problem}</p>}
          {status.appBuilt ? null : (
            <p className="callout warn">모바일 화면이 빌드되지 않았습니다. bun run start로 Forgestead를 다시 실행하세요.</p>
          )}
          <div className="cols">
            <div className="stack">
              <MobileConnect status={status} reload={reload} tail={tail} />
              <Phones status={status} reload={reload} now={now} tailnet={tailnet} />
            </div>
            <div className="side">
              <OnPhone view={view} status={status} />
              {tailnet === null || tailnet.devices.length === 0 ? null : <TailnetDevices view={tailnet} />}
              <section className="card">
                <h2>모바일 알림</h2>
                <p className="m">
                  확인할 일, 완료되거나 실패한 작업, 사용량 한도 같은 안내를 보냅니다. 플랫폼 활성화와 업데이트는 PC에만 표시됩니다.
                </p>
              </section>
              <Confirm status={status} reload={reload} />
            </div>
          </div>
        </>
      )}
    </>
  );
}

interface PhonesProps extends PartProps {
  readonly now: number;
  /** 직접 넣은 주소를 쓰거나 아직 읽지 못했으면 null */
  readonly tailnet: TailscaleView | null;
}

function Phones({ status, reload, now, tailnet }: PhonesProps) {
  const { busy, error, run } = useAction(reload);
  const [pairing, setPairing] = useState<(PairingStarted & { readonly known: readonly string[] }) | null>(null);
  const known = status.devices.map((d) => d.id);
  // 폰이 코드를 쓰면 QR 은 할 일을 다했다. 이제 볼 것은 아래의 확인 숫자다
  if (pairing !== null && (pairing.expiresAt <= Date.now() || known.some((id) => !pairing.known.includes(id)))) {
    setPairing(null);
  }
  const ready = status.publicUrl !== null && status.problem === null;
  const pair = (): void => run(async () => setPairing({ ...(await api.mobile.pair()), known }));
  // 폰이 테일넷에 없으면 등록 QR 을 스캔해도 열리지 않는다. 먼저 폰을 연결하게 하고, 들어오면 등록 QR 로 넘어간다
  const phoneIn = tailnet?.steps.some((s) => s.id === 'phone' && s.state === 'ok') === true;
  const [adding, setAdding] = useState(false);
  const guide = ready && pairing === null && tailnet !== null && !phoneIn && (adding || known.length === 0);
  useEffect(() => {
    if (guide) {
      setAdding(true);
    } else if (adding && phoneIn && ready && pairing === null) {
      setAdding(false);
      pair();
    }
    // 폰이 들어온 때 한 번만 넘어간다
  }, [guide, phoneIn]);
  return (
    <section className="card">
      <h2>
        모바일 {known.length === 0 ? null : <span className="c">{known.length}</span>}
        <button
          type="button"
          className={`btn ${ready && known.length === 0 ? 'primary' : ''}`}
          disabled={busy || !ready}
          title={ready ? undefined : '먼저 위에서 연결하세요'}
          onClick={() => (tailnet === null || phoneIn ? pair() : setAdding(true))}
        >
          모바일 추가
        </button>
      </h2>
      {pairing === null ? null : <Pairing p={pairing} />}
      {guide ? (
        <PhoneGuide
          view={tailnet}
          onSkip={() => {
            setAdding(false);
            pair();
          }}
        />
      ) : null}
      {known.length === 0 && (pairing !== null || guide) ? null : known.length === 0 ? (
        <Empty>{ready ? '「모바일 추가」를 누르면 모바일로 스캔할 QR 코드가 표시됩니다.' : '연결하면 모바일을 등록할 수 있습니다.'}</Empty>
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
        <li>모바일 카메라로 QR 코드를 스캔해 주소를 엽니다. 열리지 않으면 모바일의 Tailscale이 켜져 있는지 확인하세요.</li>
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
            <span className="m">모바일에 표시된 숫자와 같을 때만 승인하세요.</span>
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
          {d.push ? (
            <button type="button" className="btn" disabled={busy} onClick={() => run(() => api.mobile.testPush(d.id))}>
              테스트 알림
            </button>
          ) : null}
          {d.passkey ? (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => ask('모바일에서 본인 확인을 다시 등록하게 할까요?', () => api.mobile.resetPasskey(d.id))}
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
      <PushState d={d} now={now} />
      {/* 알림을 보내지 못한 이유는 바로 위 줄에 있다 */}
      {d.lastPush !== null && d.lastPush.error !== null && error?.includes(d.lastPush.error) === true ? null : failed}
    </li>
  );
}

/** 알림이 꺼졌으면 켜는 법, 켜졌으면 마지막으로 보낸 결과 */
function PushState({ d, now }: { readonly d: DeviceView; readonly now: number }) {
  const last = d.lastPush;
  if (last !== null && last.error !== null) {
    return (
      <p className="err-text">
        마지막 알림을 보내지 못했습니다({ago(new Date(last.at).toISOString(), now)}). {last.error}
      </p>
    );
  }
  if (!d.push) {
    return <p className="push-state">알림을 받으려면 모바일의 「설정」에서 「알림 켜기」를 누르세요.</p>;
  }
  return (
    <p className="push-state">
      {last === null
        ? '아직 보낸 알림이 없습니다. 「테스트 알림」으로 도착하는지 확인할 수 있습니다.'
        : `마지막 알림을 보냈습니다(${ago(new Date(last.at).toISOString(), now)}). 모바일에 보이지 않으면 모바일 설정에서 이 앱의 알림과 집중 모드를 확인하세요.`}
    </p>
  );
}

function OnPhone({ view, status }: { readonly view: OverviewView; readonly status: MobileStatus }) {
  return (
    <section className="card">
      <h2>모바일에 표시되는 플랫폼</h2>
      {status.platforms.length === 0 ? <Empty>설치된 플랫폼이 없습니다.</Empty> : null}
      <ul className="rows">
        {status.platforms.map((p) => (
          <li key={p.id} className="r">
            <span className="who">
              <PlatformIcon p={view.platforms.find((x) => x.id === p.id)} />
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
    if (on || window.confirm('끄면 잠금이 풀린 모바일을 가진 사람이 확인 없이 승인하거나 작업을 실행할 수 있습니다. 끌까요?')) {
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
      <p className="m">모바일에서 승인하거나 작업을 실행할 때 Face ID나 지문으로 확인합니다. 한 번 확인하면 10분 동안 유지됩니다.</p>
      {error === null ? null : <p className="err-text">{error}</p>}
    </section>
  );
}
