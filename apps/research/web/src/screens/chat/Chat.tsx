import type { FlowItem } from '@api/flow.ts';
import { stripMarkdown } from '@api/plain-text.ts';
import { CHAT_KINDS, type ChatMode } from '@api/research.ts';
import { useEffect, useRef, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useResource, useVisible } from '../../lib/resource.ts';
import { queryId, useRoute } from '../../lib/router.ts';
import { KEYS, readText, writeText } from '../../lib/storage.ts';
import { app, useApp, useProject } from '../../lib/store.ts';
import { Empty, Skeleton } from '../../ui/bits.tsx';
import { Chat as ChatIcon, Folder, Plus, Warn } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { SetupBand } from '../start/SetupBand.tsx';
import { Composer, type TeamTarget } from './Composer.tsx';
import { FilePanel, useFilePanel } from './FilePanel.tsx';
import { HandoffCard } from './HandoffCard.tsx';
import { chatModeOf } from './mode.ts';
import { Notes, SayItem, TaskItem, TeamItem } from './TeamItems.tsx';
import { Turn } from './Turn.tsx';

const EXAMPLES = [
  '지금까지 읽은 논문들의 공통 한계를 정리해 줘',
  '내 연구 질문을 더 좁히려면 어떻게 해야 할까?',
  '다음에 해 볼 만한 실험을 제안해 줘',
  '관련 연구 절의 뼈대를 잡아 줘',
];

/** 끝에서 이만큼 안에 있으면 끝을 보고 있는 것으로 본다(픽셀). 맡기기 제안 카드가 붙는 높이보다 크다 */
const NEAR_END = 700;
/** 답하는 상대로 적을 글의 앞부분(글자). */
const ABOUT_CHARS = 60;

/**
 * ④ 대화: 말하는 곳은 여기 하나다. 프로젝트마다 하나의 Claude 대화와 연구팀의 글, 맡긴 작업을 시각순으로 한 줄에 보인다.
 * 답은 짧게 오고, 길면 접는다. 답 아래에 「이번에 남긴 기록」 칩, 도는 대화는 실시간 활동을 펼쳐 볼 수 있다.
 * 차례마다 모드를 고른다: 「실행」(명령, 웹 없음) / 「웹」(웹, 명령 없음). 프로젝트마다 마지막 선택을 기억한다.
 * 일을 맡기는 길은 둘이다: 입력 칸의 「연구팀에 맡기기」와 답 안의 제안 카드. 오른쪽에는 연구 파일을 펴 둔다.
 */
export function Chat({ projectId }: { readonly projectId: number }) {
  const route = useRoute();
  const visible = useVisible();
  const project = useProject();
  const jobIds = useRef<ReadonlySet<number>>(new Set());
  const flow = useResource(`flow:${projectId}`, (signal) => api.flow(projectId, signal), {
    projectId,
    kinds: ['h-message', 'h-task', 'h-handoff'],
    jobKinds: CHAT_KINDS,
    delay: 150,
    // 대화가 남긴 기록이 생기면 칩 수를 다시 센다
    match: (m) => m.type === 'record' && m.jobId !== null && jobIds.current.has(m.jobId),
  });
  const team = useResource(`h-status:${projectId}`, (signal) => api.harness.status(projectId, signal), {
    projectId,
    kinds: ['h-project', 'h-message', 'h-task', 'setup'],
    match: (m) => m.type === 'job' && m.job.projectId === projectId && m.job.kind === 'H_MANAGER',
  });
  const items = flow.data?.items ?? [];
  const turns = items.flatMap((i) => (i.type === 'turn' ? [i.turn] : []));
  jobIds.current = new Set(turns.map((t) => t.jobId));
  // 「실행」을 못 쓰는 이유(Windows, Linux 에 bubblewrap·socat 없음). 입력 칸 아래에 적고 단추가 그 글을 가리킨다
  const runBlockedReason = useApp((s) => s.system?.chatRunBlocked ?? null);
  const runBlocked = runBlockedReason !== null;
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
  const [target, setTarget] = useState<TeamTarget | null>(null);
  const [filesOpen, setFilesOpen] = useFilePanel();
  const [focusJob, setFocusJob] = useState<number | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);
  const wanted = route.tab === 'chat' ? queryId(route.query, 'job') : null;
  const file = route.tab === 'chat' ? route.query.get('file') : null;
  // 「결과 파일」처럼 파일을 가리킨 링크로 오면 접어 두었어도 편다(접은 선택은 바꾸지 않는다)
  const [shownFile, setShownFile] = useState(file);
  useEffect(() => {
    if (file !== null) {
      setShownFile(file);
    }
  }, [file]);
  const panel = filesOpen || (file !== null && shownFile === file);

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
    if (items.length > lastCount.current && lastCount.current > 0 && wanted === null && visible) {
      bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
    lastCount.current = items.length;
  }, [items.length, wanted, visible]);

  // 마지막 답이 늦게 오거나 맡기기 제안이 붙어 길어지면, 끝을 보고 있던 때만 따라 내려간다
  const last = items[items.length - 1];
  const grown = last?.type === 'turn' ? `${last.key}:${last.turn.status}:${last.handoff?.state ?? ''}` : '';
  useEffect(() => {
    const below = document.documentElement.scrollHeight - window.scrollY - window.innerHeight;
    if (grown !== '' && visible && wanted === null && below < NEAR_END) {
      bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [grown]);

  // 처음 열 때 맨 아래(최근 대화)로
  const firstShown = useRef(false);
  useEffect(() => {
    if (visible && flow.data !== null && !firstShown.current && wanted === null) {
      firstShown.current = true;
      requestAnimationFrame(() => bottom.current?.scrollIntoView({ block: 'end' }));
    }
  }, [visible, flow.data, wanted]);

  const missing = project?.missing === true;
  /** 보내는 일 하나: 성공하면 입력 칸을 비우고 흐름을 다시 읽는다. */
  const submit = async (work: (msg: string) => Promise<void>) => {
    const msg = text.trim();
    if (msg === '' || sending || missing) {
      return;
    }
    setSending(true);
    try {
      await work(msg);
      setText('');
      setTarget(null);
      flow.reload();
      void app.loadActive();
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setSending(false);
      input.current?.focus();
    }
  };
  const send = () =>
    submit(async (msg) => {
      if (target !== null) {
        await api.harness.say(projectId, msg);
        return;
      }
      const turn = await api.chat.send(projectId, msg, mode);
      const item: FlowItem = { type: 'turn', key: `turn-${turn.jobId}`, at: turn.createdAt, turn, handoff: null };
      flow.mutate((d) => ({ items: [...d.items.filter((i) => i.key !== item.key), item] }));
    });
  const handOff = () =>
    submit(async (msg) => {
      await api.harness.handOff(projectId, msg);
      toast('연구팀에 맡겼습니다. 작업을 나누면 여기에 진행 카드가 나옵니다.', 'ok');
    });

  const reset = async () => {
    try {
      await api.chat.reset(projectId);
      setTarget(null);
      flow.reload();
      toast('다음 메시지부터 새 대화로 시작합니다. 앞 대화의 맥락은 이어지지 않습니다(기록은 그대로).', 'ok');
      input.current?.focus();
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };
  const talkTo = (about: string) => {
    const chars = [...stripMarkdown(about).replace(/\s+/g, ' ').trim()];
    setTarget({ about: chars.length <= ABOUT_CHARS ? chars.join('') : `${chars.slice(0, ABOUT_CHARS).join('')}…` });
    input.current?.focus();
  };
  const closeFiles = () => {
    setShownFile(null);
    setFilesOpen(false);
  };

  const render = (item: FlowItem, last: boolean) => {
    switch (item.type) {
      case 'turn': {
        const h = item.handoff;
        return (
          <Turn t={item.turn} projectId={projectId} highlight={focusJob === item.turn.jobId}>
            {h === null ? null : (
              <HandoffCard
                key={h.id}
                projectId={projectId}
                h={h}
                team={team.data}
                onChange={(next) =>
                  flow.mutate((d) => ({
                    items: d.items.map((i) => (i.type === 'turn' && i.handoff?.id === next.id ? { ...i, handoff: next } : i)),
                  }))
                }
              />
            )}
          </Turn>
        );
      }
      case 'say':
        return <SayItem item={item} />;
      case 'team':
        return <TeamItem item={item} onReply={() => talkTo(item.message.text)} />;
      case 'task':
        return <TaskItem item={item} onSay={() => talkTo(item.task.title)} />;
      case 'notes':
        return <Notes notes={item.notes} />;
      case 'alert':
        return (
          <div className="callout warn" role="note">
            <span className="ic">
              <Warn />
            </span>
            <span className="pre-wrap">{item.message.text}</span>
          </div>
        );
      case 'new':
        return <NewChatDivider pending={last} />;
    }
  };

  return (
    <div className={`chat-lay${panel ? ' with-files' : ''}`}>
      <div className="wrap chat">
        <div className="screen-h">
          <h1>대화</h1>
          <span className="sp" />
          {panel ? null : (
            <button type="button" className="btn sm" onClick={() => setFilesOpen(true)}>
              <Folder size={13} /> 연구 파일
            </button>
          )}
          <button
            type="button"
            className="btn sm"
            onClick={() => void reset()}
            disabled={items.length === 0 || items[items.length - 1]?.type === 'new'}
            title="다음 메시지부터 앞 대화의 맥락 없이 새로 시작합니다"
          >
            <Plus size={13} /> 새 대화
          </button>
        </div>
        {team.data?.enabled === true ? <SetupBand projectId={projectId} /> : null}

        <div className="turns" aria-live="polite">
          {flow.data === null ? (
            <div className="card">
              {flow.error === null ? <Skeleton lines={4} /> : <div className="callout err">대화를 불러오지 못했습니다: {flow.error}</div>}
            </div>
          ) : items.length === 0 ? (
            <div className="card">
              <Empty icon={<ChatIcon size={22} />} title="대화를 시작해 보세요">
                <p>
                  RESEARCH.md, 서재의 논문 노트, 실험 기록을 바탕으로 답합니다. 검증이 필요한 큰 일은 「연구팀에 맡기기」로 맡기면
                  에이전트가 나눠 진행합니다.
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
            items.map((item, i) => <div key={item.key}>{render(item, i === items.length - 1)}</div>)
          )}
          {team.data?.managerBusy === true ? (
            <div className="a-wait" role="status">
              <span className="spin" aria-hidden="true" /> 연구팀이 답을 쓰는 중
            </div>
          ) : null}
          <div ref={bottom} className="turns-end" />
        </div>

        <Composer
          id={`chat-in-${projectId}`}
          inputRef={input}
          text={text}
          onText={setText}
          mode={mode}
          onMode={pickMode}
          runBlocked={runBlockedReason}
          missing={missing}
          busy={sending}
          target={target}
          onCancelTarget={() => setTarget(null)}
          team={team.data}
          onSend={() => void send()}
          onHandOff={() => void handOff()}
        />
      </div>
      {panel ? <FilePanel projectId={projectId} file={file} onClose={closeFiles} /> : null}
    </div>
  );
}

function NewChatDivider({ pending }: { readonly pending: boolean }) {
  return (
    <div className="newchat" role="separator" aria-label="새 대화">
      <span>{pending ? '새 대화: 다음 메시지부터' : '새 대화'}</span>
    </div>
  );
}
