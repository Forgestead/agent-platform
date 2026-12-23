import { useEffect, useRef, useState } from 'react';

import { errorText } from '../lib/hub.ts';
import { type EventLine, mergeEvents, type RawEvent, visibleEvents } from '../lib/timeline.ts';

/** 이어 받은 활동 기록을 모은다. `take` 는 받은 것을 붙이고, `last` 는 다음에 이어 받을 자리다. */
export function useEvents(key: string): {
  readonly lines: readonly EventLine[];
  readonly last: () => number;
  readonly take: (fresh: readonly RawEvent[]) => void;
} {
  const all = useRef<{ key: string; lines: readonly EventLine[] }>({ key, lines: [] });
  const [, draw] = useState(0);
  if (all.current.key !== key) {
    all.current = { key, lines: [] };
  }
  return {
    lines: all.current.lines,
    last: () => all.current.lines.at(-1)?.id ?? 0,
    take: (fresh) => {
      if (all.current.key !== key) {
        return;
      }
      const lines = mergeEvents(all.current.lines, fresh);
      if (lines !== all.current.lines) {
        all.current = { key, lines };
        draw((n) => n + 1);
      }
    },
  };
}

const LABELS: Readonly<Record<string, string>> = {
  TOOL: '도구',
  TOOL_RESULT: '결과',
  ERROR: '오류',
  GIT: 'Git',
  REPLY: '답',
  STATE: '단계',
};

/** 작업이 한 일. 도구 줄은 접어 두고, 누르면 본문을 편다. */
export function Timeline({
  lines,
  live,
  detail,
}: {
  readonly lines: readonly EventLine[];
  readonly live: boolean;
  /** 본문을 따로 읽는다(dev) */
  readonly detail?: (id: number) => Promise<string>;
}) {
  const [tools, setTools] = useState(false);
  const shown = visibleEvents(lines, tools);
  const hasTools = lines.some((l) => l.kind === 'TOOL');
  const latest = lines.at(-1);
  return (
    <div className="timeline">
      {hasTools && (
        <label className="check small">
          <input type="checkbox" checked={tools} onChange={(e) => setTools(e.target.checked)} /> 도구 사용도 보기
        </label>
      )}
      <ol>
        {shown.map((l) => (
          <Line key={l.id} line={l} {...(detail === undefined ? {} : { detail })} />
        ))}
      </ol>
      {live && <p className="working">{!tools && latest !== undefined && latest.kind.startsWith('TOOL') ? latest.text : '작업하는 중'}</p>}
      {!live && lines.length === 0 && <p className="empty">기록이 없습니다.</p>}
    </div>
  );
}

function Line({ line, detail }: { readonly line: EventLine; readonly detail?: (id: number) => Promise<string> }) {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState<string | null>(line.detail);
  const can = line.detail !== null || (line.more && detail !== undefined);
  useEffect(() => {
    if (!open || body !== null || detail === undefined) {
      return;
    }
    let live = true;
    detail(line.id).then(
      (t) => live && setBody(t),
      (e: unknown) => live && setBody(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [open, body, detail, line.id]);
  const label = LABELS[line.kind];
  const text = (
    <>
      <time>{line.time}</time>
      <span>
        {label !== undefined && <b>{label} </b>}
        {line.text}
      </span>
    </>
  );
  return (
    <li className={`line ${line.kind.toLowerCase()}`}>
      {can ? (
        <button className="line-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {text}
        </button>
      ) : (
        <div className="line-head">{text}</div>
      )}
      {open && <pre>{body ?? '불러오는 중'}</pre>}
    </li>
  );
}
