import type { WorkspaceCheckResult, WorkspaceChecks } from '@api/workspace.ts';
import { useEffect, useRef, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useEvery } from '../../lib/awake.tsx';
import { toast } from '../../ui/toast.tsx';

const STATUS = { ok: '통과', fail: '실패', skip: '실행하지 못함' } as const;

/** 작업 공간의 검사 창: 폴더에서 찾은 검사를 골라 실행하고, 결과를 대화 입력칸에 넣는다. 닫아도 검사는 계속된다. */
export function ChecksDialog({
  ws,
  onClose,
  onReport,
}: {
  readonly ws: number;
  readonly onClose: () => void;
  readonly onReport: (text: string) => void;
}) {
  const dlg = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<WorkspaceChecks | null>(null);
  const [err, setErr] = useState('');
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  const load = async () => {
    const my = ++seq.current;
    try {
      const d = await api.workspace.checks(ws);
      if (my !== seq.current) {
        return;
      }
      if ('ok' in d) {
        setErr(d.result);
      } else {
        setErr('');
        setData(d);
      }
    } catch (e) {
      if (my === seq.current) {
        setErr(`검사를 불러오지 못했습니다: ${errorText(e)}`);
      }
    }
  };
  useEffect(() => {
    dlg.current?.showModal();
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 열 때만(작업 공간이 바뀌면 새로 그린다)
  }, []);
  const run = data?.run ?? null;
  const running = run?.running === true;
  useEvery(() => load(), 1000, running);

  const act = async (call: () => Promise<{ readonly ok: boolean; readonly result: string }>) => {
    setBusy(true);
    try {
      const r = await call();
      if (!r.ok) {
        toast(r.result, 'err');
      }
      await load();
    } catch (e) {
      toast(`요청 실패: ${errorText(e)}`, 'err');
    } finally {
      setBusy(false);
    }
  };
  const chosen = (data?.checks ?? []).filter((c) => !off.has(c.id)).map((c) => c.id);

  return (
    <dialog className="wdlg" id="wsChecks" ref={dlg} onClose={onClose}>
      <h3>검사</h3>
      <p className="sub">
        이 폴더에서 찾은 명령을 그대로 실행합니다. 의존성은 설치하지 않습니다. 실행하는 동안에는 이 작업 공간에 요청을 보낼 수 없습니다.
      </p>
      {err !== '' ? <div className="derr">{err}</div> : null}
      {data === null ? (
        err === '' ? (
          <div className="sub">불러오는 중</div>
        ) : null
      ) : data.checks.length === 0 ? (
        <div className="sub">실행할 검사를 찾지 못했습니다. pom.xml, build.gradle, package.json의 스크립트를 봅니다.</div>
      ) : (
        <div className="wchecks">
          {data.checks.map((c) => (
            <label key={c.id}>
              <input
                type="checkbox"
                checked={!off.has(c.id)}
                disabled={running}
                onChange={() => setOff((s) => (s.has(c.id) ? new Set([...s].filter((x) => x !== c.id)) : new Set([...s, c.id])))}
              />
              <b>{c.label}</b>
              <code>{c.command}</code>
              {c.dir === '' ? null : <span>{c.dir}</span>}
            </label>
          ))}
        </div>
      )}
      {(data?.notes ?? []).map((n) => (
        <div className="sub" key={n}>
          {n}
        </div>
      ))}
      {running ? <div className="wcheckNow">실행 중: {run.current ?? '준비'}</div> : null}
      {run !== null && !running ? (
        <div className="wresults">
          <div className="sub">
            {run.aborted ? '중단한 검사' : '마지막 검사'} {new Date(run.startedAt).toLocaleString('ko-KR')}
          </div>
          {run.results.map((r) => (
            <Result key={r.name} r={r} />
          ))}
        </div>
      ) : null}
      <div className="btns">
        {run?.report != null ? (
          <button
            type="button"
            className="btn"
            onClick={() => {
              onReport(run.report ?? '');
              dlg.current?.close();
            }}
          >
            대화에 넣기
          </button>
        ) : null}
        <span className="sp" />
        <button type="button" className="btn" onClick={() => dlg.current?.close()}>
          닫기
        </button>
        {running ? (
          <button type="button" className="btn danger" disabled={busy} onClick={() => void act(() => api.workspace.abortChecks(ws))}>
            중단
          </button>
        ) : (
          <button
            type="button"
            className="btn primary"
            disabled={busy || chosen.length === 0}
            onClick={() => void act(() => api.workspace.startChecks(ws, chosen))}
          >
            검사 실행
          </button>
        )}
      </div>
    </dialog>
  );
}

function Result({ r }: { readonly r: WorkspaceCheckResult }) {
  return (
    <details open={r.status === 'fail'}>
      <summary>
        <span className={`badge ${{ ok: 'ok', fail: 'err', skip: 'gray' }[r.status]}`}>{STATUS[r.status]}</span> {r.name}{' '}
        <small>{Math.max(1, Math.round(r.elapsedMs / 1000))}초</small>
      </summary>
      <pre>{r.output}</pre>
    </details>
  );
}
