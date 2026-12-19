import type { ExperimentStatus } from '@api/research.ts';
import type { CommandView, JobStatus } from '@api/views.ts';
import { useState } from 'react';

import { clock, fullTime } from '../../lib/format.ts';
import { Empty } from '../../ui/bits.tsx';
import { Check, X } from '../../ui/icons.tsx';
import { commandLabel, commandsLive, type CommandState, commandState, commandTook } from './command-state.ts';

/**
 * 실행한 명령 타임라인: 명령, 설명, 성공/실패(아이콘 + 글), 걸린 시간, 출력 끝 20줄(접기)과 그 위에 더 있던 줄 수.
 * 셸은 실험 실행에서만 열리므로 Claude 가 돌린 명령은 모두 여기에 남는다.
 */
export function Commands({
  commands,
  status,
  runJob,
  now,
}: {
  readonly commands: readonly CommandView[];
  readonly status: ExperimentStatus;
  readonly runJob: JobStatus | null;
  readonly now: number;
}) {
  if (commands.length === 0) {
    return (
      <Empty small title="아직 실행한 명령이 없습니다">
        <p>
          {status === 'PLANNED' || status === 'APPROVED'
            ? '승인해 실행하면 Claude 가 돌린 명령과 출력이 차례로 여기에 쌓입니다.'
            : '이 실험에서 셸 명령을 돌리지 않았습니다.'}
        </p>
      </Empty>
    );
  }
  const live = commandsLive(status, runJob);
  return (
    <ol className="cmds">
      {commands.map((c, i) => (
        <CommandItem key={c.id} c={c} n={i + 1} now={now} live={live} status={status} />
      ))}
    </ol>
  );
}

const BADGE: Readonly<Record<CommandState, string>> = { run: 'run', ok: 'ok', fail: 'err', lost: 'gray' };

function CommandItem({
  c,
  n,
  now,
  live,
  status,
}: {
  readonly c: CommandView;
  readonly n: number;
  readonly now: number;
  readonly live: boolean;
  readonly status: ExperimentStatus;
}) {
  const [wide, setWide] = useState(false);
  const state = commandState(c, live);
  const label = commandLabel(state, status);
  const long = c.command.length > 160 || c.command.includes('\n');
  const took = commandTook(c, state, now);
  return (
    <li className={`cmd ${state}`}>
      <span className="cmd-dot" aria-hidden="true">
        {state === 'run' ? <span className="spin" /> : state === 'ok' ? <Check size={11} /> : state === 'fail' ? <X size={11} /> : '–'}
      </span>
      <div className="cmd-body">
        <div className="cmd-h">
          <span className="cmd-n mono">{n}</span>
          <span className={`badge ${BADGE[state]}`}>{label}</span>
          {c.description === null ? null : <span className="cmd-desc">{c.description}</span>}
          <span className="sp" />
          <span className="cmd-t" title={fullTime(c.startedAt)}>
            {clock(c.startedAt)} · {took}
          </span>
        </div>
        <pre className={`cmd-c${long && !wide ? ' cut' : ''}`}>
          <span className="cmd-ps" aria-hidden="true">
            ${' '}
          </span>
          {c.command}
        </pre>
        {long ? (
          <button type="button" className="more-btn" onClick={() => setWide(!wide)} aria-expanded={wide}>
            {wide ? '명령 접기' : '명령 전체 보기'}
          </button>
        ) : null}
        {c.outputTail.trim() === '' ? (
          state === 'run' ? null : (
            <div className="hint">{state === 'lost' ? '실행이 끝나 이 명령의 결과를 받지 못했습니다.' : '출력 없음'}</div>
          )
        ) : (
          <details className="fold cmd-out" open={state === 'fail'}>
            <summary>
              출력 끝 {Math.min(20, c.outputTail.split('\n').length)}줄
              {c.moreLines > 0 ? <span className="muted"> · 위에 {c.moreLines}줄 더 있었음</span> : null}
            </summary>
            <pre className="term fold-body">{c.outputTail}</pre>
          </details>
        )}
      </div>
    </li>
  );
}
