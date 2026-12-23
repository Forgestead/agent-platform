import type { IssueSessionView, SessionChat, SessionChatItem } from '@api/agent.ts';
import type { IssueEventView } from '@api/common.ts';
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { fmt } from '../../lib/format.ts';
import { Send } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { mdCached } from './md.ts';
import { CHAT_STATUS, chatVersion } from './view.ts';

/**
 * 「대화」 탭(3.10.0): 작업이 도는 중에도 묻고 지시한다. 주고받은 말과, 지금 보내면 어떻게 전해지는지를 서버가 알려 준다
 * (`GET /api/agent/sessions/:id/chat`). 승인·병합·중단은 위 확인 카드의 버튼이다.
 * 탭이 보일 때만 읽고, 대화가 바뀔 만한 이벤트가 오면 다시 읽는다.
 */
export function ChatPane({
  s,
  events,
  shown,
  ready,
}: {
  readonly s: IssueSessionView;
  readonly events: readonly IssueEventView[];
  readonly shown: boolean;
  /** 보이는 것이 고른 세션인가 */
  readonly ready: boolean;
}) {
  const [chat, setChat] = useState<SessionChat | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  /** 보낸 뒤 다시 읽게 */
  const [sent, setSent] = useState(0);
  const seq = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const waiting = chat?.items.some((i) => i.status === 'waiting') ?? false;
  const version = `${s.state}:${chatVersion(events, waiting)}`;

  useEffect(() => {
    if (!shown) {
      return;
    }
    const my = ++seq.current;
    api.agent.chat(s.id).then(
      (c) => {
        if (my === seq.current) {
          setChat(c);
          setFailed(false);
        }
      },
      () => {
        if (my === seq.current) {
          setFailed(true);
        }
      },
    );
  }, [s.id, shown, version, sent]);

  const last = chat?.items.at(-1)?.id ?? 0;
  useLayoutEffect(() => {
    if (list.current !== null) {
      list.current.scrollTop = list.current.scrollHeight;
    }
  }, [last, shown]);

  const closed = chat !== null && chat.delivery === null;
  const send = async () => {
    const t = text.trim();
    if (t === '' || sending || !ready || closed) {
      return;
    }
    setSending(true);
    try {
      const r = await api.agent.message(s.id, t);
      toast(r.result, r.ok ? 'ok' : 'err');
      if (r.ok) {
        setText('');
      }
    } catch (e) {
      toast(`전송 실패: ${errorText(e)}`, 'err');
    }
    setSending(false);
    setSent((n) => n + 1);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  return (
    <div className="talk">
      <div className="talk-list" ref={list} aria-live="polite">
        {chat === null || chat.items.length === 0 ? (
          <div className="md-empty">
            {failed
              ? '대화를 불러오지 못했습니다. 잠시 뒤 다시 시도합니다.'
              : chat === null
                ? '불러오는 중입니다…'
                : '아직 주고받은 말이 없습니다. 작업이 도는 중에도 궁금한 것을 묻거나 지시할 수 있습니다.'}
          </div>
        ) : (
          chat.items.map((i) => <Line key={i.id} item={i} />)
        )}
      </div>
      <div className="talk-in">
        <textarea
          className="in"
          id="talkIn"
          aria-label="작업 중인 에이전트에게 보낼 말"
          placeholder="질문이나 지시. Enter 보내기 · Shift+Enter 줄바꿈"
          value={text}
          disabled={closed}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
        />
        <button
          type="button"
          className="btn primary"
          id="btnTalk"
          disabled={sending || !ready || closed || text.trim() === ''}
          onClick={() => void send()}
        >
          <Send />
          보내기
        </button>
      </div>
      <div className="talk-hint" id="talkHint">
        {chat?.hint ?? ''}
      </div>
    </div>
  );
}

function Line({ item }: { readonly item: SessionChatItem }) {
  const status = item.status === null ? null : CHAT_STATUS[item.status];
  return (
    <div className={`talk-line ${item.from}`}>
      {item.from === 'agent' ? (
        <div className="talk-text md" dangerouslySetInnerHTML={{ __html: mdCached(item.text) }} />
      ) : (
        <div className="talk-text">{item.text}</div>
      )}
      <div className="talk-meta">
        {item.from === 'agent' ? 'Claude' : '나'} · {fmt(item.at)}
        {status !== null ? ` · ${status}` : ''}
      </div>
    </div>
  );
}
