import {
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser';
import { useEffect, useState } from 'react';

import { type ConfirmKind, errorText, type HubClient } from '../lib/hub.ts';

interface Ask {
  readonly hub: HubClient;
  readonly kind: ConfirmKind;
  readonly done: (ok: boolean) => void;
}

let open: ((ask: Ask) => void) | null = null;
let current: Promise<boolean> | null = null;

/** 본인 확인을 받는다. 여러 요청이 한꺼번에 물으면 한 번만 확인한다. */
export function requestConfirm(hub: HubClient, kind: ConfirmKind): Promise<boolean> {
  current ??= new Promise<boolean>((resolve) => {
    if (open === null) {
      resolve(false);
    } else {
      open({ hub, kind, done: resolve });
    }
  }).finally(() => {
    current = null;
  });
  return current;
}

/**
 * 본인 확인 창. 패스키 창은 단추를 누른 흐름에서 바로 열어야 하므로(iOS), 물음(options)을 먼저 받아 두고 단추로 연다.
 */
export function ConfirmSheet() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [options, setOptions] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    open = (a) => {
      setError(null);
      setOptions(null);
      setAsk(a);
    };
    return () => {
      open = null;
    };
  }, []);

  useEffect(() => {
    if (ask === null) {
      return;
    }
    let live = true;
    setOptions(null);
    ask.hub.json('POST', `/device/confirm/${ask.kind}/options`).then(
      (o) => live && setOptions(o),
      (e: unknown) => live && setError(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [ask, round]);

  if (ask === null) {
    return null;
  }
  const finish = (ok: boolean): void => {
    setAsk(null);
    ask.done(ok);
  };
  const run = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const answer =
        ask.kind === 'register'
          ? await startRegistration({ optionsJSON: options as PublicKeyCredentialCreationOptionsJSON })
          : await startAuthentication({ optionsJSON: options as PublicKeyCredentialRequestOptionsJSON });
      await ask.hub.json('POST', `/device/confirm/${ask.kind}`, answer);
      finish(true);
    } catch (e) {
      setError(e instanceof Error && e.name === 'NotAllowedError' ? '확인을 취소했거나 시간이 지났습니다.' : errorText(e));
      setRound((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };
  const register = ask.kind === 'register';
  return (
    <div className="sheet-back">
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
        <h2 id="confirm-title">{register ? '본인 확인을 등록합니다' : '본인인지 확인합니다'}</h2>
        <p>
          {register
            ? '승인하거나 작업을 요청할 때 Face ID나 지문으로 확인합니다. 이 기기에 패스키를 하나 만듭니다. 얼굴과 지문 정보는 이 기기 밖으로 나가지 않습니다.'
            : '확인하면 10분 동안 다시 묻지 않습니다.'}
        </p>
        {error !== null && <p className="error">{error}</p>}
        <button className="btn main wide" disabled={options === null || busy} onClick={() => void run()}>
          {register ? 'Face ID나 지문 등록' : 'Face ID나 지문으로 확인'}
        </button>
        <button className="btn plain wide" disabled={busy} onClick={() => finish(false)}>
          취소
        </button>
      </div>
    </div>
  );
}
