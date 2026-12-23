import type { EventKind, JobEventView } from '@api/views.ts';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { api, errorText, isAbort } from '../lib/api.ts';
import { useLiveMessage, useReconnect } from '../lib/events.ts';
import { clockSec } from '../lib/format.ts';

/**
 * 작업 하나의 실시간 활동: 처음에 `/api/jobs/:id/events` 로 지난 것을 읽고, 그 뒤는 SSE `activity` 로 붙인다.
 * 다시 연결되면 마지막 id 뒤의 것을 채운다. 줄을 누르면 긴 본문(도구 입력, 결과)을 편다.
 */
const KIND: Readonly<Record<EventKind, { readonly label: string; readonly cls: string }>> = {
  TOOL: { label: '도구', cls: 'k-tool' },
  TOOL_RESULT: { label: '결과', cls: 'k-res' },
  TEXT: { label: '글', cls: 'k-text' },
  ERROR: { label: '오류', cls: 'k-err' },
  INFO: { label: '안내', cls: 'k-info' },
};
const MAX_LINES = 400;

export function ActivityLog({ jobId, maxHeight = 280 }: { readonly jobId: number; readonly maxHeight?: number }) {
  const [events, setEvents] = useState<readonly JobEventView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const lastId = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const merge = useCallback((more: readonly JobEventView[]) => {
    if (more.length === 0) {
      return;
    }
    setEvents((cur) => {
      const known = new Map(cur.map((e) => [e.id, e]));
      for (const e of more) {
        const had = known.get(e.id);
        // 조회 값(본문 포함)이 실시간 값(본문 없음)보다 낫다
        known.set(e.id, had !== undefined && e.detail === undefined ? had : e);
      }
      const all = [...known.values()].sort((a, b) => a.id - b.id);
      lastId.current = Math.max(lastId.current, all[all.length - 1]?.id ?? 0);
      return all.slice(-MAX_LINES);
    });
  }, []);

  const fetchAfter = useCallback(
    async (after: number, signal?: AbortSignal) => {
      try {
        merge(await api.jobs.events(jobId, after, signal));
        setError(null);
      } catch (e) {
        if (!isAbort(e)) {
          setError(errorText(e));
        }
      } finally {
        setLoaded(true);
      }
    },
    [jobId, merge],
  );

  useEffect(() => {
    setEvents([]);
    setLoaded(false);
    lastId.current = 0;
    const c = new AbortController();
    void fetchAfter(0, c.signal);
    return () => c.abort();
  }, [fetchAfter]);

  useLiveMessage((m) => {
    if (m.type === 'activity' && m.event.jobId === jobId) {
      merge([m.event]);
    }
  });
  useReconnect(() => void fetchAfter(lastId.current));

  // 맨 아래를 보고 있었으면 새 줄을 따라 내려간다
  useLayoutEffect(() => {
    const el = box.current;
    if (el !== null && stick.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [events]);

  const toggle = async (e: JobEventView) => {
    const next = new Set(open);
    if (next.has(e.id)) {
      next.delete(e.id);
    } else {
      next.add(e.id);
      if (e.detail === undefined) {
        await fetchAfter(e.id - 1);
      }
    }
    setOpen(next);
  };

  return (
    <div
      className="alog"
      ref={box}
      style={{ maxHeight }}
      onScroll={(ev) => {
        const el = ev.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
      role="log"
      aria-live="polite"
      aria-label="실시간 활동"
    >
      {!loaded ? <div className="alog-empty">불러오는 중…</div> : null}
      {loaded && events.length === 0 ? <div className="alog-empty">{error ?? '아직 활동이 없습니다.'}</div> : null}
      {events.map((e) => {
        const k = KIND[e.kind];
        const hasMore = e.detail !== null;
        const shown = open.has(e.id);
        return (
          <div key={e.id} className={`aline ${k.cls}`}>
            <button
              type="button"
              className="ahead"
              onClick={() => void toggle(e)}
              aria-expanded={hasMore ? shown : undefined}
              disabled={!hasMore}
            >
              <span className="at">{clockSec(e.at)}</span>
              <span className="ak">{k.label}</span>
              <span className="am">{e.message}</span>
            </button>
            {shown && typeof e.detail === 'string' ? <pre className="term adetail">{e.detail}</pre> : null}
          </div>
        );
      })}
    </div>
  );
}
