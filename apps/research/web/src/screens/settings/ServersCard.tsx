import type { ServerView } from '@api/harness.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago } from '../../lib/format.ts';
import type { Resource } from '../../lib/resource.ts';
import { confirmAsk } from '../../ui/Modal.tsx';
import { toast } from '../../ui/toast.tsx';
import { machineText } from '../experiments/rows.ts';

/**
 * 실험을 실행할 서버. 한 번 등록하면 모든 연구에서 고르고, 연구마다 그 서버의 저장소 경로를 적는다(`RunPlace`).
 * 비밀번호는 받지 않는다(이 PC 에 설정된 SSH 키를 쓴다).
 */
export function ServersCard({ servers }: { readonly servers: Resource<ServerView[]> }) {
  const [busy, setBusy] = useState<number | 'add' | null>(null);
  const [name, setName] = useState('');
  const [host, setHost] = useState('');

  const run = async (what: number | 'add', work: () => Promise<unknown>) => {
    setBusy(what);
    try {
      await work();
      servers.reload();
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(null);
    }
  };
  const add = () =>
    run('add', async () => {
      await api.servers.add(name, host);
      setName('');
      setHost('');
    });
  const remove = async (s: ServerView) => {
    const yes = await confirmAsk({
      title: '서버 등록을 해제할까요?',
      body: <p>「{s.name}」을 실험 실행 위치로 선택한 연구의 설정은 바뀌지 않습니다. 필요하면 그 연구의 설정에서 직접 바꾸세요.</p>,
      ok: '등록 해제',
      danger: true,
    });
    if (yes) {
      await run(s.id, () => api.servers.remove(s.id));
    }
  };

  return (
    <section className="card st-card">
      <h2>실험 서버</h2>
      <p className="hint">
        등록한 서버는 모든 연구의 「실험 실행 위치」에서 선택할 수 있습니다. 이 PC에 설정된 SSH 키로 접속하고, 비밀번호는 저장하지 않습니다.
        서버가 Windows면 WSL2에서 접속을 받아야 합니다.
      </p>
      {servers.error === null ? null : <div className="form-err">{servers.error}</div>}
      {servers.data?.length === 0 ? <p className="hint">등록한 서버가 없습니다. 실험은 이 PC에서 실행합니다.</p> : null}
      {(servers.data ?? []).map((s) => (
        <div key={s.id} className="st-server">
          <div className="row wraps">
            <b>{s.name}</b>
            <span className="mono muted">{s.host}</span>
            <span className="sp" />
            <button
              type="button"
              className="btn sm"
              disabled={busy !== null}
              onClick={() => void run(s.id, () => api.servers.check(s.id, ''))}
            >
              {busy === s.id ? <span className="spin" aria-hidden="true" /> : null} 연결 확인
            </button>
            <button type="button" className="btn sm" disabled={busy !== null} onClick={() => void remove(s)}>
              등록 해제
            </button>
          </div>
          <Checked s={s} />
        </div>
      ))}
      <form
        className="row wraps st-add"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input
          className="in sm"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="이름(예: 연구실 PC)"
          aria-label="서버 이름"
          autoComplete="off"
        />
        <input
          className="in sm mono"
          value={host}
          onChange={(e) => setHost(e.target.value)}
          placeholder="접속 주소(예: lab-pc, me@10.0.0.5)"
          aria-label="서버 접속 주소"
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" className="btn sm" disabled={busy !== null || name.trim() === '' || host.trim() === ''}>
          서버 추가
        </button>
      </form>
    </section>
  );
}

/** 마지막 「연결 확인」의 결과. */
export function Checked({ s }: { readonly s: ServerView }) {
  const c = s.checked;
  if (c === null) {
    return <div className="hint">아직 연결을 확인하지 않았습니다.</div>;
  }
  return (
    <div className={c.problems.length > 0 ? 'form-err' : 'callout ok'}>
      {c.problems.length > 0 ? c.problems.join(' ') : `연결되었습니다. ${c.machine === null ? '' : machineText(c.machine)}`}
      {c.notes.length === 0 ? null : <div>지금 측정하기에는 바쁩니다. {c.notes.join(' ')}</div>}
      <div className="hint">{ago(c.at)} 확인</div>
    </div>
  );
}
