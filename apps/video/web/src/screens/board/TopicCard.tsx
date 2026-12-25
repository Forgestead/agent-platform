import { PROJECT_NAME_MAX_CHARS } from '@api/limits.ts';
import { TOPIC_HINT_MAX_CHARS, TOPIC_NOTE_MAX_CHARS, type TopicView } from '@api/topic.ts';
import { type FormEvent, useState } from 'react';

import { api } from '../../lib/api.ts';
import { useLoad } from '../../lib/use-load.ts';
import { drawer } from '../../shell/drawer-store.ts';
import { projectDialog } from '../../shell/ProjectDialog.tsx';
import { confirmAsk } from '../../ui/confirm.tsx';
import { More, Plus } from '../../ui/icons.tsx';
import { Menu } from '../../ui/Menu.tsx';
import { toastError } from '../../ui/toast.tsx';

/** 처음에 보이는 후보의 수. */
const SHOWN = 4;

/** 보드의 맨 앞: 앞으로 만들 영상의 주제 후보를 쌓아 두고, 고르면 프로젝트가 된다. */
export function TopicCard() {
  const topics = useLoad(
    'topics',
    () => api.topics(),
    (e) => e.type === 'record' && e.change.what === 'topic',
  );
  // 추천은 프로젝트에 속하지 않는 작업이다(묶음 0)
  const jobs = useLoad(
    'topic-jobs',
    () => api.jobs({ projectId: 0, active: true }),
    (e) => e.type === 'job' && e.job.kind === 'IDEAS',
  );
  const finding = (jobs.data ?? []).length > 0;
  const [all, setAll] = useState(false);
  /** 고치는 후보의 id, 새 후보면 'new', 추천 요청이면 'suggest'. */
  const [editing, setEditing] = useState<number | 'new' | 'suggest' | null>(null);
  const list = topics.data ?? [];
  const done = () => setEditing(null);
  const remove = async (t: TopicView) => {
    if (!(await confirmAsk('주제 후보를 삭제할까요?', t.title, '삭제'))) {
      return;
    }
    try {
      await api.deleteTopic(t.id);
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <section className="card topics">
      <div className="row lec-bar">
        <h2>주제 후보</h2>
        <span className="hint">{list.length === 0 ? '만들고 싶은 영상의 주제를 모아 두세요' : `${list.length}개`}</span>
        <span className="sp" />
        {finding ? (
          <button type="button" className="btn sm" onClick={() => drawer.open(jobs.data![0]!.id)}>
            <span className="spin" /> 후보 찾는 중
          </button>
        ) : (
          editing !== 'suggest' && (
            <button type="button" className="btn sm" onClick={() => setEditing('suggest')}>
              후보 추천받기
            </button>
          )
        )}
        {editing !== 'new' && (
          <button type="button" className="btn sm" onClick={() => setEditing('new')}>
            <Plus /> 후보 추가
          </button>
        )}
      </div>
      {topics.error !== null && <div className="callout err">{topics.error}</div>}
      {editing === 'suggest' && !finding && <SuggestForm onDone={done} />}
      {editing === 'new' && <TopicForm topic={null} onDone={done} />}
      {list.length > 0 && (
        <ul className="topic-list">
          {(all ? list : list.slice(0, SHOWN)).map((t) =>
            editing === t.id ? (
              <li key={t.id}>
                <TopicForm topic={t} onDone={done} />
              </li>
            ) : (
              <li key={t.id}>
                <div className="topic-text">
                  <b>{t.title}</b> {t.source === 'CLAUDE' && <span className="badge gray">추천</span>}
                  {t.note !== '' && <p className="hint">{t.note}</p>}
                </div>
                <button type="button" className="btn sm" onClick={() => projectDialog.create(t)}>
                  프로젝트로 만들기
                </button>
                <Menu
                  label={<More />}
                  iconOnly
                  title={`「${t.title}」 메뉴`}
                  className="icon-btn"
                  items={[
                    { key: 'edit', label: '수정', onSelect: () => setEditing(t.id) },
                    { key: 'remove', label: '삭제', danger: true, onSelect: () => void remove(t) },
                  ]}
                />
              </li>
            ),
          )}
        </ul>
      )}
      {list.length > SHOWN && (
        <button type="button" className="link-btn" onClick={() => setAll((x) => !x)}>
          {all ? '접기' : `모두 보기(${list.length}개)`}
        </button>
      )}
    </section>
  );
}

/** 채널의 성과와 웹 검색을 근거로 다음 주제를 추천받는다. */
function SuggestForm({ onDone }: { readonly onDone: () => void }) {
  const [hint, setHint] = useState('');
  const [busy, setBusy] = useState(false);
  const ask = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.suggestTopics(hint);
      onDone();
    } catch (err) {
      toastError(err);
      setBusy(false);
    }
  };
  return (
    <form className="topic-form" onSubmit={(e) => void ask(e)}>
      <p className="hint">공개한 영상의 성과와 웹 검색을 근거로 다음 주제를 3~5개 추천합니다. 선택은 직접 합니다.</p>
      <input
        className="in"
        value={hint}
        maxLength={TOPIC_HINT_MAX_CHARS}
        onChange={(e) => setHint(e.target.value)}
        placeholder="원하는 방향(선택): 예) 지난 RAID 영상에서 이어지는 주제"
        aria-label="원하는 방향"
        autoFocus
      />
      <div className="row">
        <span className="sp" />
        <button type="button" className="btn sm" onClick={onDone}>
          취소
        </button>
        <button type="submit" className="btn sm primary" disabled={busy}>
          추천받기
        </button>
      </div>
    </form>
  );
}

function TopicForm({ topic, onDone }: { readonly topic: TopicView | null; readonly onDone: () => void }) {
  const [title, setTitle] = useState(topic?.title ?? '');
  const [note, setNote] = useState(topic?.note ?? '');
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await (topic === null ? api.addTopic(title, note) : api.updateTopic(topic.id, title, note));
      onDone();
    } catch (err) {
      toastError(err);
      setBusy(false);
    }
  };
  return (
    <form className="topic-form" onSubmit={(e) => void save(e)}>
      <input
        className="in"
        value={title}
        maxLength={PROJECT_NAME_MAX_CHARS}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="주제 (예: RAID-0과 RAID-1 비교)"
        aria-label="주제"
        autoFocus
      />
      <textarea
        className="in"
        value={note}
        maxLength={TOPIC_NOTE_MAX_CHARS}
        rows={2}
        onChange={(e) => setNote(e.target.value)}
        placeholder="메모(선택): 다룰 내용, 대상, 떠오른 이유"
        aria-label="메모"
      />
      <div className="row">
        <span className="sp" />
        <button type="button" className="btn sm" onClick={onDone}>
          취소
        </button>
        <button type="submit" className="btn sm primary" disabled={busy || title.trim() === ''}>
          {topic === null ? '추가' : '저장'}
        </button>
      </div>
    </form>
  );
}
