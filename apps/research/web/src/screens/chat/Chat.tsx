import { CHAT_KINDS, CHAT_MODES, type ChatMode } from '@api/research.ts';
import type { ChatTurn } from '@api/views.ts';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useResource, useVisible } from '../../lib/resource.ts';
import { queryId, useRoute } from '../../lib/router.ts';
import { KEYS, readText, writeText } from '../../lib/storage.ts';
import { app, useApp, useProject } from '../../lib/store.ts';
import { Empty, Skeleton } from '../../ui/bits.tsx';
import { Chat as ChatIcon, Plus, Send } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { chatModeOf, MODE_HINTS, MODE_LABELS } from './mode.ts';
import { Turn } from './Turn.tsx';

const EXAMPLES = [
  '지금까지 읽은 논문들의 공통 한계를 정리해 줘',
  '내 연구 질문을 더 좁히려면 어떻게 해야 할까?',
  '다음에 해 볼 만한 실험을 제안해 줘',
  '관련 연구 절의 뼈대를 잡아 줘',
];

/**
 * ④ 대화: 프로젝트마다 하나의 Claude 대화를 이어 쓴다(세션이 바뀐 곳에 「새 대화」 구분선). 답은 짧게 오고, 길면 접는다.
 * 답 아래에 「이번에 남긴 기록」 칩(기록, 고친 파일, 돌린 명령), 도는 대화는 실시간 활동을 펼쳐 볼 수 있다.
 * 차례마다 모드를 고른다: 「실행」(명령, 웹 없음) / 「웹」(웹, 명령 없음). 프로젝트마다 마지막 선택을 기억한다.
 * Enter 보내기, Shift+Enter 줄바꿈.
 */
export function Chat({ projectId }: { readonly projectId: number }) {
  const route = useRoute();
  const visible = useVisible();
  const project = useProject();
  const jobIds = useRef<ReadonlySet<number>>(new Set());
  const chat = useResource(`chat:${projectId}`, (signal) => api.chat.list(projectId, signal), {
    projectId,
    jobKinds: CHAT_KINDS,
    // 대화가 남긴 기록이 생기면 칩 수를 다시 센다
    match: (m) => m.type === 'record' && m.jobId !== null && jobIds.current.has(m.jobId),
  });
  const turns = chat.data ?? [];
  jobIds.current = new Set(turns.map((t) => t.jobId));
  // 「실행」을 못 쓰는 이유(Windows, Linux 에 bubblewrap·socat 없음). 고르기 칸 위에 글로 보이고 단추가 그 글을 가리킨다
  const runBlockedReason = useApp((s) => s.system?.chatRunBlocked ?? null);
  const runBlocked = runBlockedReason !== null;
  const runNoteId = `chat-run-off-${projectId}`;
  const modeKey = `${KEYS.chatModePrefix}${projectId}`;
  const [mode, setMode] = useState<ChatMode>(() => chatModeOf(readText(modeKey), runBlocked));
  // 프로젝트를 바꾸거나 이 PC 정보(「실행」을 못 쓰는지)가 늦게 오면 다시 읽는다
  useEffect(() => setMode(chatModeOf(readText(modeKey), runBlocked)), [modeKey, runBlocked]);
  const pickMode = (m: ChatMode) => {
    setMode(m);
    writeText(modeKey, m);
  };
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [resetAfter, setResetAfter] = useState<number | null>(null);
  const [focusJob, setFocusJob] = useState<number | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);
  const wanted = route.tab === 'chat' ? queryId(route.query, 'job') : null;

  // 발견 카드에서 `?job=` 으로 오면 그 대화로 내려가 잠깐 표시
  useEffect(() => {
    if (wanted === null || !turns.some((t) => t.jobId === wanted)) {
      return;
    }
    setFocusJob(wanted);
    requestAnimationFrame(() => document.getElementById(`turn-${wanted}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    const t = setTimeout(() => setFocusJob(null), 2400);
    return () => clearTimeout(t);
  }, [wanted, turns.length]);

  // 새 대화가 붙으면(보낸 직후 등) 맨 아래로
  useEffect(() => {
    if (turns.length > lastCount.current && lastCount.current > 0 && wanted === null && visible) {
      bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
    lastCount.current = turns.length;
  }, [turns.length, wanted, visible]);

  // 처음 열 때 맨 아래(최근 대화)로
  const firstShown = useRef(false);
  useEffect(() => {
    if (visible && chat.data !== null && !firstShown.current && wanted === null) {
      firstShown.current = true;
      requestAnimationFrame(() => bottom.current?.scrollIntoView({ block: 'end' }));
    }
  }, [visible, chat.data, wanted]);

  const missing = project?.missing === true;
  const send = async () => {
    const msg = text.trim();
    if (msg === '' || sending || missing) {
      return;
    }
    setSending(true);
    try {
      const turn = await api.chat.send(projectId, msg, mode);
      chat.mutate((d) => [...d, turn]);
      setText('');
      void app.loadActive();
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setSending(false);
      input.current?.focus();
    }
  };

  const reset = async () => {
    try {
      await api.chat.reset(projectId);
      setResetAfter(turns[turns.length - 1]?.jobId ?? null);
      toast('다음 메시지부터 새 대화로 시작합니다. 앞 대화의 맥락은 이어지지 않습니다(기록은 그대로).', 'ok');
      input.current?.focus();
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !e.altKey) {
      e.preventDefault();
      void send();
    }
  };

  const dividers = dividerFlags(turns, resetAfter);
  return (
    <div className="wrap chat">
      <div className="screen-h">
        <h1>대화</h1>
        <span className="hint">
          연구 폴더와 기록을 아는 Claude와 이야기합니다. 「실행」은 명령을 실행하고(웹 없음), 「웹」은 웹을 검색합니다(명령 없음).
        </span>
        <span className="sp" />
        <button
          type="button"
          className="btn sm"
          onClick={() => void reset()}
          disabled={turns.length === 0}
          title="다음 메시지부터 앞 대화의 맥락 없이 새로 시작합니다"
        >
          <Plus size={13} /> 새 대화
        </button>
      </div>

      <div className="turns" aria-live="polite">
        {chat.data === null ? (
          <div className="card">
            {chat.error === null ? <Skeleton lines={4} /> : <div className="callout err">대화를 불러오지 못했습니다: {chat.error}</div>}
          </div>
        ) : turns.length === 0 ? (
          <div className="card">
            <Empty icon={<ChatIcon size={22} />} title="대화를 시작해 보세요">
              <p>
                RESEARCH.md, 서재의 논문 노트, 실험 기록을 바탕으로 답합니다. 답은 짧게 하고, 중요한 것은 발견·할 일·실험 계획 같은 기록으로
                남깁니다.
              </p>
              <div className="chips" style={{ justifyContent: 'center' }}>
                {EXAMPLES.map((x) => (
                  <button
                    key={x}
                    type="button"
                    className="chip"
                    onClick={() => {
                      setText(x);
                      input.current?.focus();
                    }}
                  >
                    {x}
                  </button>
                ))}
              </div>
            </Empty>
          </div>
        ) : (
          turns.map((t, i) => (
            <div key={t.jobId}>
              {dividers[i] ? <NewChatDivider /> : null}
              <Turn t={t} projectId={projectId} highlight={focusJob === t.jobId} />
            </div>
          ))
        )}
        {resetAfter !== null && turns[turns.length - 1]?.jobId === resetAfter ? <NewChatDivider pending /> : null}
        <div ref={bottom} className="turns-end" />
      </div>

      {/* 아래에 붙는 입력 칸. 「실행」을 못 쓰면 그 이유를 칸 위에 글로 둔다(붙은 채 흐르는 글에 가리지 않게 같은 칸 안) */}
      <div className="composer">
        {runBlockedReason === null ? null : (
          <p id={runNoteId} className="hint chat-run-note">
            {runBlockedReason}
          </p>
        )}
        <div className="composer-row">
          <div className="seg sm chat-mode" role="group" aria-label="이번 차례의 모드">
            {CHAT_MODES.map((m) => {
              const off = m === 'RUN' && runBlocked;
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  disabled={off}
                  onClick={() => pickMode(m)}
                  title={off ? undefined : MODE_HINTS[m]}
                  aria-describedby={off ? runNoteId : undefined}
                >
                  {MODE_LABELS[m]}
                </button>
              );
            })}
          </div>
          <label className="sr-only" htmlFor={`chat-in-${projectId}`}>
            메시지
          </label>
          <textarea
            id={`chat-in-${projectId}`}
            ref={input}
            className="in"
            rows={Math.min(8, Math.max(2, text.split('\n').length))}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            disabled={missing}
            placeholder={
              missing
                ? '프로젝트 폴더가 없어 대화할 수 없습니다'
                : `${mode === 'RUN' ? '명령도 실행합니다(웹 없음)' : '웹을 검색합니다(명령 없음)'} · Enter 보내기`
            }
          />
          <button
            type="button"
            className="btn primary send"
            onClick={() => void send()}
            disabled={missing || sending || text.trim() === ''}
            aria-label="보내기"
          >
            {sending ? <span className="spin" aria-hidden="true" /> : <Send />}
          </button>
        </div>
      </div>
    </div>
  );
}

function NewChatDivider({ pending = false }: { readonly pending?: boolean }) {
  return (
    <div className="newchat" role="separator" aria-label="새 대화">
      <span>{pending ? '새 대화 · 다음 메시지부터' : '새 대화'}</span>
    </div>
  );
}

/** 각 대화 앞에 「새 대화」 구분선을 그을지: 세션이 바뀐 곳, 또는 「새 대화」를 누른 바로 다음. */
export function dividerFlags(turns: readonly ChatTurn[], resetAfter: number | null): boolean[] {
  let prev: string | null = null;
  return turns.map((t, i) => {
    const before = turns[i - 1];
    const bySession = t.sessionId !== null && prev !== null && t.sessionId !== prev;
    const byReset = before !== undefined && resetAfter !== null && before.jobId === resetAfter;
    if (t.sessionId !== null) {
      prev = t.sessionId;
    }
    return bySession || byReset;
  });
}
