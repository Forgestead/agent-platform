import { CHAT_MESSAGE_MAX_CHARS, type ChatChange, type ChatTurn } from '@api/chat.ts';
import { type ProjectRoute, screenPath } from '@api/screens.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { api } from '../lib/api.ts';
import { useServerEvents } from '../lib/events.ts';
import { clock } from '../lib/format.ts';
import { onLink } from '../lib/router.ts';
import { KEYS, readText, writeText } from '../lib/storage.ts';
import { aboutProject, useLoad } from '../lib/use-load.ts';
import { MdView } from '../review/MdView.tsx';
import { describeEvent } from '../shell/JobDrawer.tsx';
import { Chat, Close } from '../ui/icons.tsx';
import { toast, toastError } from '../ui/toast.tsx';
import { chatPanel, useChatOpen } from './chat-store.ts';
import { examples, startsNewSession, turnState } from './chat-view.ts';

/**
 * 프로젝트 채팅: 화면을 가리지 않는 오른쪽 패널. 도는 작업과 결과물을 묻고 일부만 고치라고 시킨다.
 * 보고 있는 화면을 함께 보내 「3번째 장면」이 무엇인지 가리게 한다. 닫혀 있으면 오른쪽 아래 단추만 보인다.
 */
export function ChatDock({ route }: { readonly route: ProjectRoute }) {
  return useChatOpen() ? (
    <ChatPanel key={route.projectId} route={route} />
  ) : (
    <button type="button" className="btn primary chat-fab" onClick={chatPanel.open} title="채팅으로 묻고 수정 (Alt+C)">
      <Chat />
      채팅
    </button>
  );
}

/** 고친 것을 보는 화면. 영상이면 대본과 화면을 고친 것이라 대본 단계다. */
function changeRoute(projectId: number, { screen, episodeId }: ChatChange): ProjectRoute {
  return screen !== 'video'
    ? { screen, projectId }
    : episodeId === undefined
      ? { screen: 'playlist', projectId }
      : { screen, projectId, episodeId, step: 'script' };
}

function ChatPanel({ route }: { readonly route: ProjectRoute }) {
  const { projectId } = route;
  const turns = useLoad(
    `chat:${projectId}`,
    () => api.chat(projectId),
    (e) => aboutProject(projectId)(e) && (e.type === 'job' || (e.type === 'record' && e.change.what === 'chat')),
  );
  const draftKey = `${KEYS.chatDraftPrefix}${projectId}`;
  const [draft, setDraft] = useState(() => readText(draftKey, 'session') ?? '');
  const [sending, setSending] = useState(false);
  const [activity, setActivity] = useState<ReadonlyMap<number, string>>(new Map());
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const list = turns.data ?? [];

  useEffect(() => input.current?.focus(), []);
  useEffect(() => writeText(draftKey, draft === '' ? null : draft, 'session'), [draftKey, draft]);
  useLayoutEffect(() => {
    if (stick.current && log.current !== null) {
      log.current.scrollTop = log.current.scrollHeight;
    }
  }, [turns.data, activity]);

  // 도는 답이 지금 무엇을 하는지 한 줄(읽는 중, 고치는 중)
  useServerEvents((e) => {
    if (e.type === 'activity' && list.some((t) => t.jobId === e.event.jobId)) {
      const { tool, text } = describeEvent(e.event);
      setActivity((m) => new Map(m).set(e.event.jobId, [tool, text].filter(Boolean).join(' ')));
    }
  });

  const attempt = async (work: () => Promise<unknown>) => {
    try {
      await work();
      turns.reload();
      return true;
    } catch (e) {
      toastError(e);
      return false;
    }
  };
  const send = async () => {
    const message = draft.trim();
    if (message === '' || sending) {
      return;
    }
    setSending(true);
    stick.current = true;
    if (
      await attempt(() =>
        api.sendChat(projectId, message, { screen: route.screen, episodeId: route.screen === 'video' ? route.episodeId : null }),
      )
    ) {
      setDraft('');
    }
    setSending(false);
    input.current?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    // 한글 조합 중의 Enter 는 글자를 맺는 것이다
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  return (
    <aside className="chat" aria-label="채팅" onKeyDown={(e) => e.key === 'Escape' && !e.nativeEvent.isComposing && chatPanel.close()}>
      <div className="ch">
        <b>채팅</b>
        <span className="sp" />
        <button
          className="btn sm"
          disabled={list.length === 0}
          title="지금까지의 대화를 잊고 새로 시작합니다. 이전 메시지는 남습니다."
          onClick={() =>
            void attempt(() => api.resetChat(projectId)).then(
              (ok) => ok && toast('새 대화를 시작합니다. 다음 메시지부터 이전 대화를 잊습니다.'),
            )
          }
        >
          새 대화
        </button>
        <button className="icon-btn" onClick={chatPanel.close} aria-label="채팅 닫기" title="닫기 (Alt+C)">
          <Close />
        </button>
      </div>
      <div
        className="clog"
        ref={log}
        aria-live="polite"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {turns.data === null && turns.error !== null && <div className="callout err">{turns.error}</div>}
        {turns.data !== null && list.length === 0 && (
          <div className="cempty">
            <p>실행 중인 작업과 결과물을 묻거나, 수정할 곳만 말해 주세요. 말하지 않은 곳은 그대로 둡니다.</p>
            {examples(route.screen).map((x) => (
              <button
                key={x}
                type="button"
                className="btn sm"
                onClick={() => {
                  setDraft(x);
                  input.current?.focus();
                }}
              >
                {x}
              </button>
            ))}
          </div>
        )}
        {list.map((t, i) => (
          <div key={t.jobId} className="cturn">
            {startsNewSession(list, i) && <div className="csep">새 대화</div>}
            <Turn
              turn={t}
              projectId={projectId}
              activity={activity.get(t.jobId) ?? null}
              onStop={() => void attempt(() => api.abortJob(t.jobId))}
              onCancelWait={() => void attempt(() => api.cancelChatWait(projectId, t.jobId))}
            />
          </div>
        ))}
      </div>
      <div className="cform">
        <textarea
          ref={input}
          className="in"
          rows={3}
          value={draft}
          maxLength={CHAT_MESSAGE_MAX_CHARS}
          placeholder="예: 3번째 장면만 이렇게 바꿔 줘"
          aria-label="채팅 메시지"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
        />
        <div className="row">
          <span className="hint">Enter 보내기, Shift+Enter 줄 바꿈</span>
          <span className="sp" />
          <button className="btn sm primary" disabled={draft.trim() === '' || sending} onClick={() => void send()}>
            보내기
          </button>
        </div>
      </div>
    </aside>
  );
}

function Turn({
  turn: t,
  projectId,
  activity,
  onStop,
  onCancelWait,
}: {
  readonly turn: ChatTurn;
  readonly projectId: number;
  readonly activity: string | null;
  readonly onStop: () => void;
  readonly onCancelWait: () => void;
}) {
  const state = turnState(t);
  const active = state === 'running' || state === 'queued';
  return (
    <>
      {t.resumeOf === null ? (
        <div className="cme" title={clock(t.createdAt)}>
          {t.message}
        </div>
      ) : (
        <div className="csep">기다리던 작업이 끝나 이어서 합니다</div>
      )}
      <div className="cai">
        {active && (
          <div className="cwork">
            <span className="spin" aria-hidden />
            <span className="cact">{state === 'queued' ? '대기 중입니다' : (activity ?? '생각하는 중')}</span>
            <button className="btn sm" onClick={onStop}>
              멈추기
            </button>
          </div>
        )}
        {t.answer !== null && t.answer !== '' && <MdView text={t.answer} />}
        {state === 'failed' && <div className="callout err">답하지 못했습니다: {t.error ?? '알 수 없는 오류'}</div>}
        {state === 'stopped' && <span className="hint">멈췄습니다. 멈추기 전에 수정한 것은 남아 있습니다.</span>}
        {t.changes.map((c) => (
          <a key={c.label} className="cchg" href={appUrl(screenPath(changeRoute(projectId, c)))} onClick={onLink}>
            <b>수정됨: {c.label}</b>
            <span>{c.items.join(', ')}</span>
          </a>
        ))}
        {t.waitingFor !== null && (
          <div className="cwork">
            <span className="cact">「{t.waitingFor.title}」이 끝나면 이어서 합니다</span>
            <button className="btn sm" onClick={onCancelWait}>
              기다리기 취소
            </button>
          </div>
        )}
      </div>
    </>
  );
}
