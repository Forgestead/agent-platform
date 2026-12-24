import type { ResearchOverview } from '@api/lists.ts';
import type { ResearchJobView } from '@api/research.ts';
import { type KeyboardEvent, useMemo, useRef, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useNow } from '../../lib/awake.tsx';
import { dur, fmt, kfmt } from '../../lib/format.ts';
import { AttachBar, ImageIcon, useAttachments } from '../../ui/attachments.tsx';
import { Send, X } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { ActivityLog, LogBar } from './ActivityLog.tsx';
import { Item, type ItemHandlers, Runner } from './Item.tsx';
import { isActive, type LogFilter, logVisible, parseEntry, STATE_CLS, STATE_KO, type ThreadData, threadTotals } from './view.ts';

/**
 * 오른쪽 본문: 고른 스레드의 머리(프로젝트·상태·질문·합계·실행 중인 모델) · 「결과」(질문과 답 · 이어서 질문) · 「활동 로그」.
 * 이어서 질문 칸·로그 거르기·고른 탭은 스레드를 바꿔도 그대로 둔다(옛 화면과 같다).
 */

const DRAFT_QUESTION = '지금까지 조사한 내용을 바탕으로 이슈 초안을 작성해 주세요.';

export interface DetailActions {
  /** 접수 뒤(목록·스레드를 다시 읽는다) */
  readonly afterSubmit: () => Promise<void>;
  /** 중단 뒤(잠시 뒤 다시 읽는다) */
  readonly afterAbort: () => void;
  readonly onRegister: (j: ResearchJobView) => void;
  readonly onWorkspace: (j: ResearchJobView) => void;
}

export function Detail({
  data,
  ready,
  overview,
  issued,
  actions,
}: {
  readonly data: ThreadData;
  /** 보이는 것이 고른 스레드인가(다른 스레드로 바꾸는 중이면 false — 버튼이 옛 스레드에 닿지 않게) */
  readonly ready: boolean;
  readonly overview: ResearchOverview | null;
  readonly issued: Readonly<Record<string, string>>;
  readonly actions: DetailActions;
}) {
  const [tab, setTab] = useState<'res' | 'log'>('res');
  const [filter, setFilter] = useState<LogFilter>({ tool: true, result: false, text: true });
  const [follow, setFollow] = useState(true);
  const [fuText, setFuText] = useState('');
  const [sending, setSending] = useState(false);
  const [verifyOpen, setVerifyOpen] = useState<ReadonlySet<number>>(new Set());
  const fuAtts = useAttachments(api.research.attach);
  const handlerRef = useRef<ItemHandlers | null>(null);
  const handlers = useMemo<ItemHandlers>(
    () => ({
      toggleVerify: (id) => handlerRef.current?.toggleVerify(id),
      register: (j) => handlerRef.current?.register(j),
      draft: (id) => handlerRef.current?.draft(id),
      workspace: (j) => handlerRef.current?.workspace(j),
      copy: (j) => handlerRef.current?.copy(j),
    }),
    [],
  );

  const items = data.items;
  const root = items[0];
  const last = items[items.length - 1];
  if (root === undefined || last === undefined) {
    return null;
  }
  const active = isActive(last.state);
  const projs = root.projects.split(',').filter(Boolean);
  const logCount = data.events.filter((e) => logVisible(e, filter)).length;

  const submitFollowup = async () => {
    if (!ready) {
      return;
    }
    const q = fuText.trim();
    if (q === '') {
      toast('질문을 입력하세요', 'err');
      return;
    }
    if (fuAtts.pending) {
      toast('이미지를 올리는 중입니다. 잠시 뒤 다시 보내세요', 'warn');
      return;
    }
    setSending(true);
    try {
      const r = await api.research.submit({ question: q, parentId: last.id, attachments: fuAtts.names });
      toast(r.result, r.ok ? 'ok' : 'err');
      if (r.ok) {
        setFuText('');
        fuAtts.clear();
        await actions.afterSubmit();
      }
    } catch (e) {
      toast(`접수 실패: ${errorText(e)}`, 'err');
    } finally {
      setSending(false);
    }
  };

  /** 같은 세션에 이어서 이슈 초안만 다시 쓴다(입력칸의 글은 초안에 반영할 요청으로 함께) */
  const toIssueDraft = async (id: number) => {
    if (!ready) {
      return;
    }
    const extra = fuText.trim();
    try {
      const r = await api.research.submit({ question: DRAFT_QUESTION + (extra ? `\n${extra}` : ''), parentId: id, kind: 'issue' });
      toast(r.result, r.ok ? 'ok' : 'err');
      if (r.ok) {
        setFuText('');
        await actions.afterSubmit();
      }
    } catch (e) {
      toast(`접수 실패: ${errorText(e)}`, 'err');
    }
  };

  const abort = async () => {
    if (!ready || !confirm(`#${last.id} 조사를 중단할까요?`)) {
      return;
    }
    try {
      const r = await api.research.abort(last.id);
      toast(r.result);
      actions.afterAbort();
    } catch (e) {
      toast(`중단 실패: ${errorText(e)}`, 'err');
    }
  };

  const copy = (j: ResearchJobView) => {
    const done = () => toast('마크다운을 복사했습니다', 'ok');
    const fail = () => toast('복사 실패', 'err');
    if (navigator.clipboard === undefined) {
      fail();
      return;
    }
    navigator.clipboard.writeText(j.resultMd ?? '').then(done, fail);
  };

  const onFuKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitFollowup();
    }
  };

  const toggleVerify = (id: number) => {
    const next = new Set(verifyOpen);
    if (!next.delete(id)) {
      next.add(id);
    }
    setVerifyOpen(next);
  };

  handlerRef.current = {
    toggleVerify,
    register: actions.onRegister,
    draft: (id) => void toIssueDraft(id),
    workspace: actions.onWorkspace,
    copy,
  };

  return (
    <>
      <section className="hero">
        <div className="crumbs" id="dCrumbs">
          {projs.map((p, i) => {
            const e = parseEntry(p);
            return (
              <span key={i} className="proj">
                {e.p}
                {e.b !== null ? (
                  <>
                    {' '}
                    <b style={{ color: 'var(--accent)' }}>@{e.b}</b>
                  </>
                ) : null}
              </span>
            );
          })}
          <span className={`badge ${STATE_CLS[last.state] ?? 'gray'}`}>{STATE_KO[last.state] ?? last.state}</span>
          {root.requester === 'messenger' ? (
            <span className="badge gray">메신저 접수</span>
          ) : root.requester === 'routine' ? (
            <span className="badge gray">루틴 실행</span>
          ) : null}
        </div>
        <h1 id="dTitle">{root.question}</h1>
        <Stats items={items} />
        <Runner rootId={data.rootId} last={last} overview={overview} />
      </section>
      <div className="seg tabs">
        <button type="button" className={`tab ${tab === 'res' ? 'sel' : ''}`} data-p="res" onClick={() => setTab('res')}>
          결과{' '}
          <span className="cnt" id="cntRes">
            {items.length}
          </span>
        </button>
        <button type="button" className={`tab ${tab === 'log' ? 'sel' : ''}`} data-p="log" onClick={() => setTab('log')}>
          활동 로그{' '}
          <span className="cnt" id="cntLog">
            {logCount}
          </span>
        </button>
      </div>
      <div className={`pane ${tab === 'res' ? 'sel' : ''}`} id="p-res">
        <div id="items">
          {items.map((j, i) => (
            <Item
              key={j.id}
              j={j}
              index={i}
              isLast={i === items.length - 1}
              verifyShown={verifyOpen.has(j.id)}
              issuedUrl={issued[String(j.id)]}
              h={handlers}
            />
          ))}
        </div>
        <div className={`follow ${active ? '' : 'on'}`} id="follow">
          <div className="in">
            <div className="q" id="fuQ">
              {active
                ? '진행 중인 질문이 끝나면 이어서 질문할 수 있습니다.'
                : last.state === 'DONE'
                  ? '같은 세션을 이어서 질문합니다 — 이미 읽은 코드 맥락을 재사용하므로 빠르고 토큰도 적게 듭니다.'
                  : '실패한 스레드도 세션이 남아 있으면 이어서 질문할 수 있습니다.'}
            </div>
            <textarea
              className={`in ${fuAtts.dropping ? 'drop' : ''}`}
              id="fuIn"
              placeholder="이어서 질문… 예) stat 계열만 cron과 함께 표로. Enter 보내기 · Shift+Enter 줄바꿈 · 이미지는 붙여넣기나 끌어놓기"
              value={fuText}
              disabled={active}
              onChange={(e) => setFuText(e.target.value)}
              onKeyDown={onFuKey}
              {...fuAtts.textareaProps}
            />
            <AttachBar id="fuAtt" atts={fuAtts} style={{ marginTop: 8 }} />
            <div className="btns">
              <button type="button" className="btn primary" id="fuBtn" disabled={active || sending} onClick={() => void submitFollowup()}>
                <Send />
                이어서 질문 <span className="kbd">⏎</span>
              </button>
              <button
                type="button"
                className="btn clip"
                id="fuClip"
                disabled={active}
                onClick={fuAtts.pick}
                title="이미지 첨부(최대 6장). 입력칸에 붙여넣기·끌어놓기도 됩니다."
              >
                <ImageIcon />
              </button>
              {active ? (
                <button type="button" className="btn danger" id="abBtn" onClick={() => void abort()}>
                  <X />
                  중단
                </button>
              ) : null}
              <span className="note" id="fuNote">
                {active ? `#${last.id} ${STATE_KO[last.state] ?? last.state}` : ''}
              </span>
            </div>
          </div>
        </div>
      </div>
      <div className={`pane ${tab === 'log' ? 'sel' : ''}`} id="p-log">
        <LogBar filter={filter} setFilter={setFilter} follow={follow} setFollow={setFollow} />
        <ActivityLog events={data.events} filter={filter} follow={follow} shown={tab === 'log'} />
      </div>
    </>
  );
}

function Stat({
  label,
  value,
  unit,
  title,
}: {
  readonly label: string;
  readonly value: string | number;
  readonly unit?: string;
  readonly title?: string;
}) {
  return (
    <div className="stat" title={title}>
      <div className="l">{label}</div>
      <div className="v">
        {value}
        {unit ? <small>{unit}</small> : null}
      </div>
    </div>
  );
}

/** 합계 칸(진행 중이면 1초마다 걸린 시간을 다시 센다) */
function Stats({ items }: { readonly items: readonly ResearchJobView[] }) {
  const root = items[0];
  const last = items[items.length - 1];
  const now = useNow(1000, last !== undefined && isActive(last.state));
  if (root === undefined) {
    return null;
  }
  const t = threadTotals(items, now);
  return (
    <div className="stats" id="dStats">
      <Stat label="질문" value={items.length} unit="건" />
      <Stat label="소요" value={dur(t.elapsed)} />
      <Stat label="턴" value={t.turns} />
      <Stat label="토큰" value={t.tokIn || t.tokOut ? `↑${kfmt(t.tokIn)} ↓${kfmt(t.tokOut)}` : '—'} title="입력(캐시 포함) ↑ · 출력 ↓" />
      <Stat label="모델" value={`${root.model ?? ''} / ${root.effort ?? ''}`} />
      <Stat label="시작" value={fmt(root.createdAt)} />
    </div>
  );
}
