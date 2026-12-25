import type { OverviewView, TodoView } from '@api/views.ts';
import { SendButton } from '@forgestead/ui/send/SendButton.tsx';
import { type FormEvent, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useFlash } from '../../lib/flash.ts';
import { Empty } from '../../ui/bits.tsx';
import { ListCheck, Plus, Send, Sparkle, Trash } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { TODO_LIMIT, visibleTodos } from './todo-list.ts';

const MAX = 200;

/** 다음 할 일: 체크, 직접 추가, 지우기. Claude 가 남긴 것과 사람이 적은 것을 칩으로 가른다. 끝낸 일은 접어 둔다. */
export function TodosCard({
  projectId,
  projectName,
  todos,
  onChange,
}: {
  readonly projectId: number;
  readonly projectName: string;
  readonly todos: readonly TodoView[];
  readonly onChange: (fn: (d: OverviewView) => OverviewView) => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [added, setAdded] = useState<ReadonlySet<number>>(new Set());
  const flashOn = useFlash(['todo']);
  const open = todos.filter((t) => !t.done);
  const done = todos.filter((t) => t.done);
  const { shown, hidden } = visibleTodos(open, expanded, added);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const v = text.trim();
    if (v === '') {
      return;
    }
    setBusy(true);
    try {
      const t = await api.todos.add(projectId, v);
      onChange((d) => ({ ...d, todos: [...d.todos.filter((x) => !x.done), t, ...d.todos.filter((x) => x.done)] }));
      setAdded((s) => new Set([...s, t.id]));
      setText('');
    } catch (e2) {
      toast(errorText(e2), 'err');
    } finally {
      setBusy(false);
    }
  };

  const setDone = async (t: TodoView, v: boolean) => {
    onChange((d) => ({ ...d, todos: d.todos.map((x) => (x.id === t.id ? { ...x, done: v } : x)) }));
    try {
      await api.todos.setDone(t.id, v);
    } catch (e) {
      onChange((d) => ({ ...d, todos: d.todos.map((x) => (x.id === t.id ? { ...x, done: !v } : x)) }));
      toast(errorText(e), 'err');
    }
  };

  const remove = async (t: TodoView) => {
    onChange((d) => ({ ...d, todos: d.todos.filter((x) => x.id !== t.id) }));
    try {
      await api.todos.remove(t.id);
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };

  return (
    <section className={`card${flashOn ? ' flash' : ''}`} aria-labelledby="ov-todo-h">
      <h2 className="card-h" id="ov-todo-h">
        <span className="ic">
          <ListCheck size={14} />
        </span>
        다음 할 일<span className="n">{open.length}</span>
      </h2>
      <form className="todo-add" onSubmit={(e) => void add(e)}>
        <label className="sr-only" htmlFor={`todo-in-${projectId}`}>
          할 일 추가
        </label>
        <input
          id={`todo-in-${projectId}`}
          className="in sm"
          value={text}
          maxLength={MAX}
          onChange={(e) => setText(e.target.value)}
          placeholder="할 일 직접 추가(Enter)"
          autoComplete="off"
        />
        <button type="submit" className="btn sm" disabled={busy || text.trim() === ''} aria-label="할 일 추가">
          <Plus size={13} /> 추가
        </button>
      </form>
      {todos.length === 0 ? (
        <Empty small title="할 일이 없습니다">
          <p>직접 적거나, 「현황 정리」를 누르면 Claude가 다음 할 일을 제안합니다.</p>
        </Empty>
      ) : (
        <>
          <ul className="todos" id={`todos-open-${projectId}`}>
            {shown.map((t) => (
              <TodoItem
                key={t.id}
                t={t}
                from={`연구 「${projectName}」`}
                onDone={(v) => void setDone(t, v)}
                onRemove={() => void remove(t)}
              />
            ))}
          </ul>
          {hidden > 0 || (expanded && open.length > TODO_LIMIT) ? (
            <button
              type="button"
              className="more-btn todo-more"
              aria-expanded={expanded}
              aria-controls={`todos-open-${projectId}`}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? '접기' : `더 보기 (${hidden}개)`}
            </button>
          ) : null}
          {open.length === 0 ? <div className="hint todo-all">열린 할 일을 모두 끝냈습니다.</div> : null}
          {done.length > 0 ? (
            <details className="fold todo-done">
              <summary>끝낸 일 {done.length}개</summary>
              <ul className="todos fold-body">
                {done.map((t) => (
                  <TodoItem key={t.id} t={t} from={null} onDone={(v) => void setDone(t, v)} onRemove={() => void remove(t)} />
                ))}
              </ul>
            </details>
          ) : null}
        </>
      )}
    </section>
  );
}

function TodoItem({
  t,
  from,
  onDone,
  onRemove,
}: {
  readonly t: TodoView;
  /** 이슈 후보로 보낼 때 적을 곳. 끝낸 일이면 null */ readonly from: string | null;
  readonly onDone: (v: boolean) => void;
  readonly onRemove: () => void;
}) {
  const flashOn = useFlash([`todo:${t.id}`]);
  return (
    <li className={`todo${t.done ? ' done' : ''}${flashOn ? ' flash-row' : ''}`}>
      <label className="todo-l">
        <input type="checkbox" checked={t.done} onChange={(e) => onDone(e.target.checked)} />
        <span className="todo-t">{t.text}</span>
      </label>
      {t.origin === 'CLAUDE' ? (
        <span className="chip sm accent" title="Claude가 남긴 할 일">
          <Sparkle size={11} /> Claude
        </span>
      ) : (
        <span className="chip sm" title="직접 적은 할 일">
          나
        </span>
      )}
      {from === null ? null : (
        <SendButton
          kind="issue"
          label="이슈 후보로 보내기"
          className="icon-btn bare sm"
          describe={`할 일 「${t.text}」 이슈 후보로 보내기`}
          draft={() => ({ title: t.text, body: t.text, from })}
        >
          <Send size={13} />
        </SendButton>
      )}
      <button type="button" className="icon-btn bare sm danger" aria-label={`할 일 「${t.text}」 삭제`} onClick={onRemove}>
        <Trash size={13} />
      </button>
    </li>
  );
}
