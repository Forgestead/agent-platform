import type { TailscaleView } from '@api/mobile.ts';

/** 폰을 테일넷에 넣는 안내. 폰이 들어오면 화면이 등록 QR 로 바꾼다. */
export function PhoneGuide({ view, onSkip }: { readonly view: TailscaleView; readonly onSkip: () => void }) {
  return (
    <div className="pair">
      <img className="qr" src="/api/mobile/tailscale/app.svg" alt="모바일용 Tailscale 앱을 받는 QR 코드" />
      <div className="b">
        <ol>
          <li>모바일 카메라로 QR 코드를 스캔해 Tailscale 앱을 설치합니다. 이미 있으면 앱을 엽니다.</li>
          <li>
            이 PC와 같은 계정으로 로그인합니다.
            {view.account === null ? null : <b className="account">{view.account}</b>}
          </li>
          <li>VPN 구성을 허용하고 연결을 켭니다. 모바일은 자동으로 등록됩니다.</li>
        </ol>
        <p className="m wait" role="status">
          모바일을 기다리는 중입니다. 연결되면 등록 QR 코드가 자동으로 표시됩니다.{' '}
          <button type="button" className="link" onClick={onSkip}>
            바로 표시
          </button>
        </p>
      </div>
    </div>
  );
}

const OS: Readonly<Record<string, string>> = { ios: 'iPhone, iPad', android: 'Android', macos: 'Mac', windows: 'Windows', linux: 'Linux' };

/** 테일넷에 들어온 기기와 상태 */
export function TailnetDevices({ view }: { readonly view: TailscaleView }) {
  return (
    <section className="card">
      <h2>
        Tailscale 기기 <span className="c">{view.devices.length}</span>
      </h2>
      {view.account === null ? null : <p className="m">{view.account}</p>}
      <ul className="rows">
        {view.devices.map((d) => (
          <li key={`${d.name}-${d.os}`} className="r">
            <span className="b">
              <span className="t">{d.name}</span>
              <span className="m">{[OS[d.os.toLowerCase()] ?? d.os, d.self ? '이 PC' : ''].filter(Boolean).join(', ')}</span>
            </span>
            <span className={`badge ${d.online ? 'ok' : ''}`}>{d.online ? '온라인' : '오프라인'}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
