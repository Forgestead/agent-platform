import { useState } from 'react';

import { errorText, pair } from '../lib/hub.ts';
import { type Identity, saveIdentity } from '../lib/identity.ts';
import { isInstalled, isIos } from '../lib/push.ts';
import { pairCodeOf } from '../lib/route.ts';
import { newDeviceKey, normalizeCode, verifyCodeOf } from '../lib/signing.ts';

const CODE_LENGTH = 8;

/** 폰 등록: PC 화면의 코드를 넣는다. 아이폰은 홈 화면에 추가한 앱의 저장소가 Safari 와 따로라서, 추가한 뒤에 등록한다. */
export function Pair({ onPaired }: { readonly onPaired: (identity: Identity) => void }) {
  const [code, setCode] = useState(() => pairCodeOf(window.location.hash));
  const [name, setName] = useState(() =>
    /iPhone/.test(navigator.userAgent) ? '내 iPhone' : /Android/.test(navigator.userAgent) ? '내 Android' : '내 기기',
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inBrowser, setInBrowser] = useState(false);
  const clean = normalizeCode(code);

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      let key;
      try {
        key = await newDeviceKey();
      } catch {
        throw new Error('이 브라우저는 오래되어 쓸 수 없습니다. iOS 17 이상, 또는 최신 Chrome으로 여세요.');
      }
      const os = isIos() ? 'ios' : /Android/.test(navigator.userAgent) ? 'android' : 'other';
      const res = await pair((url, init) => fetch(url, init), { code: clean, name: name.trim(), os, publicKey: key.publicKey });
      const identity: Identity = { deviceId: res.deviceId, key, verifyCode: await verifyCodeOf(clean, key.publicKey) };
      await saveIdentity(identity);
      window.location.hash = '#/';
      onPaired(identity);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!isInstalled() && !inBrowser) {
    return (
      <div className="center">
        <img src="/icon-192.png" alt="" width="64" height="64" />
        <h1>먼저 홈 화면에 추가하세요</h1>
        <ol className="steps">
          {isIos() ? (
            <>
              <li>Safari 아래쪽의 공유 단추를 누릅니다.</li>
              <li>「홈 화면에 추가」를 누릅니다.</li>
            </>
          ) : (
            <>
              <li>브라우저 메뉴(점 세 개)를 누릅니다.</li>
              <li>「홈 화면에 추가」나 「앱 설치」를 누릅니다.</li>
            </>
          )}
          <li>홈 화면의 Forgestead를 열고 PC에 보이는 코드를 넣습니다.</li>
        </ol>
        {code !== '' && <p className="big-code">{code}</p>}
        <p className="muted">추가한 앱에서만 알림을 받고, 등록도 앱마다 따로입니다.</p>
        <button className="btn plain wide" onClick={() => setInBrowser(true)}>
          이 브라우저에서 그냥 쓰기
        </button>
      </div>
    );
  }
  return (
    <form
      className="center"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <img src="/icon-192.png" alt="" width="64" height="64" />
      <h1>모바일 등록</h1>
      <p>PC의 「모바일 연동」 화면에서 「모바일 추가」를 누르고, 거기 보이는 코드를 넣으세요.</p>
      <label className="field">
        코드
        <input
          className="code-input"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="ABCD-EFGH"
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
        />
      </label>
      <label className="field">
        이 기기의 이름
        <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      </label>
      {error !== null && <p className="error">{error}</p>}
      <button className="btn main wide" disabled={busy || clean.length !== CODE_LENGTH || name.trim() === ''}>
        {busy ? '등록하는 중' : '등록'}
      </button>
    </form>
  );
}
