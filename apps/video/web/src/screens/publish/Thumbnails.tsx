import { THUMB_LINE_CHARS, THUMB_LINES_MAX, type ThumbnailDesign, thumbTextProblem } from '@api/publish-kit.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { type ChangeEvent, useState } from 'react';

import { api } from '../../lib/api.ts';
import type { KitParts } from './Publish.tsx';

/** 썸네일 후보: 선택, 문구와 장면 수정, 다시 만들기, 직접 업로드. */
export function Thumbnails({ ep, kit, locked, act }: KitParts) {
  const [editing, setEditing] = useState(false);
  const chosen = kit.thumbnail === null ? undefined : kit.thumbnails[kit.thumbnail];
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file !== undefined) {
      void act(() => api.setKitImage(ep.id, file));
    }
  };
  const choose = (thumbnail: number | null) => void act(() => api.patchKit(ep.id, { thumbnail }));
  const option = (index: number | null, url: string, text: string, alt: string) => (
    <label key={index ?? 'own'} className="pub-thumb">
      <img src={appUrl(url)} alt={alt} />
      <span>
        <input
          type="radio"
          name={`thumb-${ep.id}`}
          checked={kit.thumbnail === index}
          disabled={locked}
          onChange={() => {
            setEditing(false);
            choose(index);
          }}
        />
        {text}
      </span>
    </label>
  );
  return (
    <section className="card">
      <div className="pub-hd">
        <h2>썸네일</h2>
        <span className="sp" />
        {chosen !== undefined && (
          <button className="btn sm" disabled={locked} aria-expanded={editing} onClick={() => setEditing((o) => !o)}>
            문구, 장면 수정
          </button>
        )}
        {!ep.ownVideo && (
          <button className="btn sm" disabled={locked} onClick={() => void act(() => api.makeKit(ep.id, 'thumbnails'))}>
            다시 만들기
          </button>
        )}
        <label className={`btn sm${locked ? ' off' : ''}`} title="JPEG, PNG, 2MB 이하">
          직접 업로드
          <input type="file" accept="image/jpeg,image/png" hidden disabled={locked} onChange={pick} />
        </label>
      </div>
      {kit.thumbnails.length === 0 && kit.ownImageUrl === null ? (
        <p className="hint">업로드한 영상은 영상의 첫 그림을 씁니다. 다른 그림을 쓰려면 직접 업로드하세요.</p>
      ) : (
        <div className="pub-thumbs">
          {kit.thumbnails.map((t, i) => option(i, t.url, t.why, t.text.replaceAll('**', '').replaceAll('\n', ' ')))}
          {kit.ownImageUrl !== null && option(null, kit.ownImageUrl, '직접 업로드한 그림', '직접 업로드한 썸네일')}
        </div>
      )}
      {editing && chosen !== undefined && kit.thumbnail !== null && (
        <DesignForm
          key={`${kit.thumbnail}-${chosen.file}`}
          design={chosen}
          scenes={ep.visual?.scenes ?? []}
          locked={locked}
          onSave={(d) =>
            void act(async () => {
              await api.redrawThumbnail(ep.id, kit.thumbnail!, d);
              setEditing(false);
            })
          }
          onClose={() => setEditing(false)}
        />
      )}
    </section>
  );
}

function DesignForm(props: {
  readonly design: ThumbnailDesign;
  readonly scenes: readonly { readonly id: string; readonly heading: string | null; readonly beats: readonly { readonly say: string }[] }[];
  readonly locked: boolean;
  readonly onSave: (design: ThumbnailDesign) => void;
  readonly onClose: () => void;
}) {
  const { design, scenes, locked } = props;
  const [text, setText] = useState(design.text);
  const [at, setAt] = useState(`${design.beat}:${design.sceneId}`);
  const problem = thumbTextProblem(text);
  const save = () => {
    const cut = at.indexOf(':');
    props.onSave({ text: text.trim(), sceneId: at.slice(cut + 1), beat: Number(at.slice(0, cut)) });
  };
  return (
    <div className="pub-form">
      <label className="fld">
        <span>
          문구({THUMB_LINES_MAX}줄까지, 한 줄 {THUMB_LINE_CHARS}자까지. **낱말**은 노란색)
        </span>
        <textarea className="in" rows={2} value={text} disabled={locked} onChange={(e) => setText(e.target.value)} />
      </label>
      <label className="fld">
        <span>바탕 장면</span>
        <select className="in" value={at} disabled={locked} onChange={(e) => setAt(e.target.value)}>
          {scenes.map((s, n) => (
            <optgroup key={s.id} label={`${n + 1}. ${s.heading ?? s.id}`}>
              {s.beats.map((b, i) => (
                <option key={i} value={`${i + 1}:${s.id}`}>
                  {b.say}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      {problem !== null && <span className="hint">{problem}</span>}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn sm primary" disabled={locked || problem !== null} onClick={save}>
          {locked ? '그리는 중' : '적용'}
        </button>
        <button className="btn sm" onClick={props.onClose}>
          닫기
        </button>
      </div>
    </div>
  );
}
