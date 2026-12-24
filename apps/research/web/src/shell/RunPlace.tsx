import type { ServerView } from '@api/harness.ts';
import { useState } from 'react';

import { api, errorText } from '../lib/api.ts';
import { ago } from '../lib/format.ts';
import { useResource } from '../lib/resource.ts';
import { machineText, placeOf } from '../screens/experiments/rows.ts';
import { X } from '../ui/icons.tsx';
import { toast } from '../ui/toast.tsx';

/**
 * 프로젝트 설정의 「실험 실행 위치」: 이 PC 나 등록한 서버. 서버는 한 번 등록하면 모든 연구에서 선택하고, 연구마다 그 서버의 저장소 경로를
 * 적는다. 비밀번호는 받지 않는다(이 PC 에 설정된 SSH 키를 쓴다).
 */
export function RunPlace({ value, onChange }: { readonly value: string; readonly onChange: (value: string) => void }) {
  const servers = useResource('servers', (signal) => api.servers.list(signal), { projectId: null });
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [host, setHost] = useState('');
  const list = servers.data ?? [];
  const place = placeOf(value);
  const picked = list.find((s) => s.host === place?.host);
  const pick = (to: string) => onChange(to === '' ? 'local' : `ssh:${to}:${place?.dir ?? '~/'}`);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
      servers.reload();
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  const add = () =>
    run(async () => {
      const made = await api.servers.add(name, host);
      pick(made.host);
      setAdding(false);
      setName('');
      setHost('');
    });

  return (
    <div className="field">
      <label className="lb" htmlFor="ps-place">
        실험 실행 위치
      </label>
      <div className="row">
        <select id="ps-place" className="in sm" value={place?.host ?? ''} onChange={(e) => pick(e.target.value)}>
          <option value="">이 PC</option>
          {list.map((s) => (
            <option key={s.id} value={s.host}>
              {s.name}
            </option>
          ))}
          {place !== null && picked === undefined ? <option value={place.host}>{place.host}(등록하지 않은 서버)</option> : null}
        </select>
        <button type="button" className="btn sm" aria-expanded={adding} onClick={() => setAdding((v) => !v)}>
          서버 추가
        </button>
      </div>
      {adding ? (
        <div className="row">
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
          <button type="button" className="btn sm" disabled={busy || name.trim() === '' || host.trim() === ''} onClick={() => void add()}>
            추가
          </button>
        </div>
      ) : null}
      {place === null ? null : (
        <>
          <label className="lb" htmlFor="ps-place-dir">
            서버의 연구 저장소 경로
          </label>
          <div className="row">
            <input
              id="ps-place-dir"
              className="in sm mono"
              value={place.dir}
              onChange={(e) => onChange(`ssh:${place.host}:${e.target.value.trim()}`)}
              placeholder="~/my-study"
              autoComplete="off"
              spellCheck={false}
            />
            {picked === undefined ? null : (
              <>
                <button
                  type="button"
                  className="btn sm"
                  disabled={busy}
                  onClick={() => void run(async () => void (await api.servers.check(picked.id, place.dir)))}
                >
                  {busy ? <span className="spin" aria-hidden="true" /> : null} 연결 확인
                </button>
                <button
                  type="button"
                  className="btn sm ghost"
                  disabled={busy}
                  title="서버 등록 해제"
                  aria-label={`서버 ${picked.name} 등록 해제`}
                  onClick={() =>
                    void run(async () => {
                      await api.servers.remove(picked.id);
                      onChange('local');
                    })
                  }
                >
                  <X size={11} />
                </button>
              </>
            )}
          </div>
          {picked === undefined ? null : <Checked s={picked} />}
        </>
      )}
      <div className="hint">
        서버는 이 PC에 설정된 SSH 키로 접속하고, 비밀번호는 저장하지 않습니다. 서버가 Windows면 WSL2에서 접속을 받아야 합니다. 서버에 연결할
        수 없으면 기다리며, 이 PC로 바꿔 실행하지 않습니다. 실행 중인 실험은 바뀌지 않습니다.
      </div>
    </div>
  );
}

function Checked({ s }: { readonly s: ServerView }) {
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
