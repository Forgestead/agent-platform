import { YT_TITLE_MAX } from '@api/lecture.ts';
import { KIT_DESCRIPTION_MAX, tagsProblem } from '@api/publish-kit.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { tagsOf } from '../../lib/kit.ts';
import type { KitParts } from './Publish.tsx';

/** 제목 후보: 선택하면 바로 저장한다. */
export function Titles({ ep, kit, locked, act }: KitParts) {
  const [editing, setEditing] = useState<{ readonly index: number; readonly text: string } | null>(null);
  const save = (index: number, text: string) =>
    void act(async () => {
      await api.patchKit(ep.id, { title: index, titles: kit.titles.map((t, i) => (i === index ? text : t.title)) });
      setEditing(null);
    });
  return (
    <section className="card">
      <div className="pub-hd">
        <h2>제목</h2>
        <span className="sp" />
        <button className="btn sm" disabled={locked} onClick={() => void act(() => api.makeKit(ep.id, 'titles'))}>
          다시 만들기
        </button>
      </div>
      {kit.titles.map((t, i) =>
        editing?.index === i ? (
          <form
            key={i}
            className="pub-title"
            onSubmit={(e) => {
              e.preventDefault();
              save(i, editing.text);
            }}
          >
            <input
              className="in"
              aria-label="제목"
              autoFocus
              maxLength={YT_TITLE_MAX}
              value={editing.text}
              onChange={(e) => setEditing({ index: i, text: e.target.value })}
            />
            <button className="btn sm primary" disabled={locked || editing.text.trim() === ''}>
              저장
            </button>
            <button type="button" className="btn sm" onClick={() => setEditing(null)}>
              취소
            </button>
          </form>
        ) : (
          <div key={i} className="pub-title">
            <label>
              <input
                type="radio"
                name={`title-${ep.id}`}
                checked={kit.title === i}
                disabled={locked}
                onChange={() => void act(() => api.patchKit(ep.id, { title: i }))}
              />
              <span>
                <b>{t.title}</b>
                <span className="hint">{t.why}</span>
              </span>
            </label>
            <button className="btn sm" disabled={locked} onClick={() => setEditing({ index: i, text: t.title })}>
              수정
            </button>
          </div>
        ),
      )}
    </section>
  );
}

/** 설명의 본문과 태그. */
export function TextCard({ ep, kit, locked, act }: KitParts) {
  const [draft, setDraft] = useState<{ readonly description: string; readonly tags: string } | null>(null);
  const problem = draft === null ? null : tagsProblem(tagsOf(draft.tags));
  return (
    <section className="card">
      <div className="pub-hd">
        <h2>설명과 태그</h2>
        <span className="sp" />
        {draft === null && (
          <button
            className="btn sm"
            disabled={locked}
            onClick={() => setDraft({ description: kit.description, tags: kit.tags.join(', ') })}
          >
            수정
          </button>
        )}
      </div>
      {draft === null ? (
        <>
          <div className="pub-desc">{kit.description}</div>
          <div className="pub-tags">
            {kit.tags.map((t) => (
              <span key={t}>{t}</span>
            ))}
          </div>
          <p className="hint">
            {ep.ownVideo ? '과목과 편 이름은' : '챕터, 과목과 편 이름, AI 제작 표시는'} 업로드할 때 설명 뒤에 붙습니다.
          </p>
        </>
      ) : (
        <div className="pub-form">
          <label className="fld">
            <span>설명</span>
            <textarea
              className="in"
              rows={5}
              maxLength={KIT_DESCRIPTION_MAX}
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            />
          </label>
          <label className="fld">
            <span>태그(쉼표로 구분)</span>
            <input className="in" value={draft.tags} onChange={(e) => setDraft({ ...draft, tags: e.target.value })} />
          </label>
          {problem !== null && <span className="hint">{problem}</span>}
          <div className="row" style={{ gap: 8 }}>
            <button
              className="btn sm primary"
              disabled={locked || problem !== null}
              onClick={() =>
                void act(async () => {
                  await api.patchKit(ep.id, { description: draft.description, tags: tagsOf(draft.tags) });
                  setDraft(null);
                })
              }
            >
              저장
            </button>
            <button className="btn sm" onClick={() => setDraft(null)}>
              취소
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
