import type { GoogleSettingsPatch, GoogleSettingsView, SettingSource } from '@api/lecture.ts';
import type { AutoLimits } from '@api/types.ts';
import { AutoLimitFields } from '@forgestead/ui/AutoLimitFields.tsx';
import { sectionIn } from '@forgestead/ui/settings/sections.ts';
import { SettingsNav } from '@forgestead/ui/settings/SettingsNav.tsx';
import { type ReactNode, useState } from 'react';

import { api } from '../../lib/api.ts';
import { sourceLabel } from '../../lib/lecture.ts';
import { onLink, useHash } from '../../lib/router.ts';
import { useLoad } from '../../lib/use-load.ts';
import { useYouTube, youtubeAlert } from '../../lib/youtube.ts';
import { confirmAsk } from '../../ui/confirm.tsx';
import { toast, toastError } from '../../ui/toast.tsx';
import { YouTubeCard } from '../video/YouTubeCard.tsx';
import { TtsUsageFields } from './TtsUsageFields.tsx';

/** 키를 발급받는 Google Cloud 콘솔 화면. 콘솔에서 고른 프로젝트로 열린다. */
const CONSOLE = {
  ttsApi: 'https://console.cloud.google.com/apis/library/texttospeech.googleapis.com',
  youtubeApi: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com',
  analyticsApi: 'https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com',
  credentials: 'https://console.cloud.google.com/apis/credentials',
  clients: 'https://console.cloud.google.com/auth/clients',
  audience: 'https://console.cloud.google.com/auth/audience',
} as const;

const SECTION_IDS = ['auto', 'voice', 'youtube'] as const;

/**
 * 설정(왼쪽 목록, 오른쪽 고른 구획): 자동 진행의 한도, 영상 제작에 쓰는 Google 값(목소리 키, 유튜브 OAuth 클라이언트)과 유튜브 연결. 화면에서 넣은 값이 `.env` 보다 먼저다.
 * 비밀 값(목소리 키, 보안 비밀)은 서버가 돌려주지 않으므로 칸은 늘 비어 있고, 저장 여부와 출처만 보인다.
 */
export function Settings() {
  const google = useLoad(
    'google-settings',
    () => api.googleSettings(),
    () => false,
  );
  const youtube = useYouTube();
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
  // 구획은 가려 두기만 한다. 다른 구획을 보고 와도 넣던 값이 남는다
  const active = sectionIn(SECTION_IDS, useHash());
  const values =
    google.error !== null ? (
      <div className="callout err">{google.error}</div>
    ) : google.data === null ? (
      <div className="card">
        <div className="skel" style={{ width: '40%' }} />
      </div>
    ) : null;
  return (
    <>
      <div className="head">
        <h1>설정</h1>
      </div>
      <div className="sgrid">
        <SettingsNav
          href={(id) => `/settings#s=${id}`}
          sections={[
            { id: 'auto', label: '자동 진행' },
            { id: 'voice', label: 'AI 목소리' },
            { id: 'youtube', label: '유튜브', alert: youtubeAlert(youtube.data) },
          ]}
          active={active}
          onLink={onLink}
        />
        <div className="spane">
          <div className="ssec" hidden={active !== 'auto'}>
            <AutoCard />
          </div>
          <div className="ssec" hidden={active !== 'voice'}>
            {values}
            {google.data !== null && <TtsCard view={google.data} save={save} />}
            <SecretNote />
          </div>
          <div className="ssec" hidden={active !== 'youtube'}>
            <YouTubeCard status={youtube.data} reload={youtube.reload} inSettings />
            {values}
            {google.data !== null && <ClientCard view={google.data} save={save} connected={youtube.data?.connected === true} />}
            <SecretNote />
          </div>
        </div>
      </div>
    </>
  );
}

function SecretNote() {
  return (
    <p className="hint set-note">
      넣은 값은 이 PC의 Video Agent DB에만 저장되고, Claude와 다른 프로그램에 넘기지 않습니다. 저장한 비밀 값은 다시 보이지 않습니다.
      바꾸려면 새 값을 넣고, 삭제하면 <code>.env</code> 값(있으면)으로 돌아갑니다.
    </p>
  );
}

/** 자동으로 이어지는 작업의 시간대와 하루에 새로 만드는 영상의 수. */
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
        앞 작업에 이어 자동으로 시작하는 작업에 적용합니다. 한도를 채워도 이미 대본을 만든 영상은 업로드까지 이어 갑니다. 직접 시작한 작업은
        막지 않지만, 직접 시작한 영상도 오늘 수에 포함됩니다.
      </p>
      <AutoLimitFields view={limits.data} dailyLabel="하루에 만들 영상" unit="개" busy={busy} onChange={(next) => void save(next)} />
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

function Out({ to, children }: { readonly to: string; readonly children: ReactNode }) {
  return (
    <a href={to} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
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
      <p className="hint">Google Cloud에서 발급받은 API 키입니다. 없으면 목소리 없는 영상을 만듭니다.</p>
      <ol className="hint set-steps">
        <li>
          <Out to={CONSOLE.ttsApi}>Cloud Text-to-Speech API</Out>를 열고 <b>사용</b>을 누릅니다. 결제 계정을 연결해야 하지만 무료 한도
          안에서는 청구되지 않습니다.
        </li>
        <li>
          <Out to={CONSOLE.credentials}>API 키 발급</Out> 화면에서 <b>사용자 인증 정보 만들기 &gt; API 키</b>를 선택합니다. API 제한은{' '}
          <b>Cloud Text-to-Speech API</b>만 선택하세요.
        </li>
      </ol>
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
      {view.ttsKey !== null && <TtsUsageFields />}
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
      <p className="hint">Google 인증 플랫폼에서 만든 클라이언트의 ID와 보안 비밀입니다. 넣은 뒤 위의 「유튜브 연결」을 누르세요.</p>
      <ol className="hint set-steps">
        <li>
          <Out to={CONSOLE.youtubeApi}>YouTube Data API v3</Out>와 <Out to={CONSOLE.analyticsApi}>YouTube Analytics API</Out>를 각각 열고{' '}
          <b>사용</b>을 누릅니다.
        </li>
        <li>
          <Out to={CONSOLE.clients}>클라이언트 발급</Out> 화면에서 <b>클라이언트 만들기</b>를 누르고 유형으로 <b>데스크톱 앱</b>을
          선택합니다. 처음이면 앱 이름과 이메일부터 등록합니다. 보안 비밀은 만들 때 한 번만 보이니 바로 복사하세요.
        </li>
        <li>
          <Out to={CONSOLE.audience}>대상</Out> 화면에서 <b>앱 게시</b>를 누릅니다. 테스트 상태로 두면 유튜브 연결이 7일마다 끊깁니다.
        </li>
      </ol>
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
