import type { GoogleSettingsPatch, GoogleSettingsView, SettingSource } from '@api/lecture.ts';
import type { AutoLimits } from '@api/types.ts';
import { AutoLimitFields } from '@forgestead/ui/AutoLimitFields.tsx';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { sourceLabel } from '../../lib/lecture.ts';
import { useLoad } from '../../lib/use-load.ts';
import { confirmAsk } from '../../ui/confirm.tsx';
import { toast, toastError } from '../../ui/toast.tsx';
import { YouTubeCard } from '../lecture/YouTubeCard.tsx';

/**
 * 설정: 자동 진행의 한도, 영상 제작에 쓰는 Google 값(목소리 키, 유튜브 OAuth 클라이언트)과 유튜브 연결. 화면에서 넣은 값이 `.env` 보다 먼저다.
 * 비밀 값(목소리 키, 보안 비밀)은 서버가 돌려주지 않으므로 칸은 늘 비어 있고, 저장 여부와 출처만 보인다.
 */
export function Settings() {
  const google = useLoad(
    'google-settings',
    () => api.googleSettings(),
    () => false,
  );
  const youtube = useLoad(
    'youtube',
    () => api.youtube(),
    () => false,
  );
  const save = async (patch: GoogleSettingsPatch, done: string) => {
    try {
      await api.updateGoogleSettings(patch);
      toast(done, 'ok');
      google.reload();
      youtube.reload();
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <>
      <div className="head">
        <h1>설정</h1>
        <span className="sub">자동 진행, AI 목소리와 유튜브 업로드에 쓰는 Google 값</span>
      </div>
      <AutoCard />
      {google.error !== null && <div className="callout err">{google.error}</div>}
      {google.data === null ? (
        <div className="card">
          <div className="skel" style={{ width: '40%' }} />
        </div>
      ) : (
        <>
          <TtsCard view={google.data} save={save} />
          <ClientCard view={google.data} save={save} connected={youtube.data?.connected === true} />
        </>
      )}
      <YouTubeCard status={youtube.data} reload={youtube.reload} inSettings />
      <p className="hint set-note">
        넣은 값은 이 PC의 Video Agent DB에만 저장되고, Claude와 다른 프로그램에 넘기지 않습니다. 저장한 비밀 값은 다시 보이지 않습니다.
        바꾸려면 새 값을 넣고, 삭제하면 <code>.env</code> 값(있으면)으로 돌아갑니다.
      </p>
    </>
  );
}

/** 자동으로 이어지는 작업의 시간대와 하루에 새로 쓰는 편의 수. */
function AutoCard() {
  const limits = useLoad(
    'auto-limits',
    () => api.autoLimits(),
    (e) => e.type === 'queue',
  );
  const [busy, setBusy] = useState(false);
  const save = async (next: AutoLimits) => {
    setBusy(true);
    try {
      await api.saveAutoLimits(next);
      toast('저장했습니다.', 'ok');
      limits.reload();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return limits.data === null ? null : (
    <section className="card set-card">
      <h2>자동 진행</h2>
      <p className="hint">
        앞 작업에 이어 자동으로 시작하는 작업에 적용합니다. 한도를 채워도 이미 쓴 편은 업로드까지 이어 갑니다. 직접 시작한 작업은 막지
        않지만, 직접 쓰기 시작한 편도 오늘 수에 포함됩니다.
      </p>
      <AutoLimitFields view={limits.data} dailyLabel="하루에 쓸 편" unit="편" busy={busy} onChange={(next) => void save(next)} />
    </section>
  );
}

type Save = (patch: GoogleSettingsPatch, done: string) => Promise<void>;

function SourceBadge({ source }: { readonly source: SettingSource }) {
  return <span className={`badge ${source === null ? 'gray' : 'ok'}`}>{sourceLabel(source)}</span>;
}

/** 비밀 값 하나: 비어 있는 칸에 새 값을 넣어 저장하거나, 화면 값을 지운다. */
function SecretField({
  label,
  source,
  placeholder,
  onSave,
  onClear,
}: {
  readonly label: string;
  readonly source: SettingSource;
  readonly placeholder: string;
  readonly onSave: (value: string) => Promise<void>;
  readonly onClear: () => Promise<void>;
}) {
  const [value, setValue] = useState('');
  return (
    <div className="fld">
      <span className="row set-label">
        {label} <SourceBadge source={source} />
      </span>
      <div className="row set-row">
        <input
          className="in"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={value}
          placeholder={source === null ? placeholder : '새 값으로 바꾸려면 넣으세요'}
          onChange={(e) => setValue(e.target.value)}
          aria-label={label}
        />
        <button
          className="btn sm primary"
          disabled={value.trim() === ''}
          onClick={() => void onSave(value.trim()).then(() => setValue(''))}
        >
          저장
        </button>
        {source === 'screen' && (
          <button className="btn sm danger" onClick={() => void onClear()}>
            삭제
          </button>
        )}
      </div>
    </div>
  );
}

function TtsCard({ view, save }: { readonly view: GoogleSettingsView; readonly save: Save }) {
  const [testing, setTesting] = useState(false);
  const test = async () => {
    setTesting(true);
    try {
      const r = await api.testTts();
      toast(`목소리 키가 됩니다(${r.voice}, ${r.seconds}초 읽음).`, 'ok');
    } catch (e) {
      toastError(e);
    } finally {
      setTesting(false);
    }
  };
  return (
    <section className="card set-card">
      <h2>AI 목소리(Google Cloud Text-to-Speech)</h2>
      <p className="hint">Google Cloud 콘솔에서 Cloud Text-to-Speech API를 켜고 만든 API 키입니다. 없으면 소리 없는 영상을 만듭니다.</p>
      <SecretField
        label="API 키"
        source={view.ttsKey}
        placeholder="AIza로 시작하는 키"
        onSave={(v) => save({ ttsKey: v }, '목소리 키를 저장했습니다.')}
        onClear={() => save({ ttsKey: null }, '화면에서 넣은 목소리 키를 삭제했습니다.')}
      />
      <div className="row">
        <button className="btn sm" disabled={view.ttsKey === null || testing} onClick={() => void test()}>
          {testing ? '읽어 보는 중…' : '키 테스트'}
        </button>
      </div>
    </section>
  );
}

function ClientCard({ view, save, connected }: { readonly view: GoogleSettingsView; readonly save: Save; readonly connected: boolean }) {
  const [clientId, setClientId] = useState(view.clientIdSource === 'screen' ? (view.clientId ?? '') : '');
  const guard = async (patch: GoogleSettingsPatch, done: string) => {
    if (
      connected &&
      !(await confirmAsk(
        'OAuth 클라이언트를 바꿀까요?',
        '지금 유튜브 연결은 옛 클라이언트로 받은 것이라 끊깁니다. 바꾼 뒤 다시 연결하세요.',
        '바꾸기',
      ))
    ) {
      return;
    }
    await save(patch, done);
  };
  return (
    <section className="card set-card">
      <h2>유튜브 OAuth 클라이언트</h2>
      <p className="hint">
        Google 인증 플랫폼에서 만든 클라이언트(종류 「데스크톱 앱」)의 ID와 보안 비밀입니다. 넣은 뒤 아래 「유튜브 연결」을 누르세요.
      </p>
      <div className="fld">
        <span className="row set-label">
          클라이언트 ID <SourceBadge source={view.clientIdSource} />
        </span>
        {view.clientIdSource === 'env' && <span className="hint">.env 값: {view.clientId}</span>}
        <div className="row set-row">
          <input
            className="in"
            autoComplete="off"
            spellCheck={false}
            value={clientId}
            placeholder="….apps.googleusercontent.com"
            onChange={(e) => setClientId(e.target.value)}
            aria-label="클라이언트 ID"
          />
          <button
            className="btn sm primary"
            disabled={clientId.trim() === '' || clientId.trim() === (view.clientIdSource === 'screen' ? view.clientId : null)}
            onClick={() => void guard({ clientId: clientId.trim() }, '클라이언트 ID를 저장했습니다.')}
          >
            저장
          </button>
          {view.clientIdSource === 'screen' && (
            <button
              className="btn sm danger"
              onClick={() => void guard({ clientId: null }, '화면에서 넣은 클라이언트 ID를 삭제했습니다.').then(() => setClientId(''))}
            >
              삭제
            </button>
          )}
        </div>
      </div>
      <SecretField
        label="클라이언트 보안 비밀"
        source={view.clientSecret}
        placeholder="GOCSPX- 로 시작하는 값"
        onSave={(v) => guard({ clientSecret: v }, '보안 비밀을 저장했습니다.')}
        onClear={() => guard({ clientSecret: null }, '화면에서 넣은 보안 비밀을 삭제했습니다.')}
      />
    </section>
  );
}
