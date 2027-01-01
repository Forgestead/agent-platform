import type { EpisodeView, LectureSettings } from '@api/lecture.ts';
import { GROUP_NAME_MAX, type GroupView } from '@api/playlist.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { type FormEvent, type ReactNode, useState } from 'react';

import { api } from '../../lib/api.ts';
import { seconds } from '../../lib/format.ts';
import { isBusy } from '../../lib/lecture.ts';
import { onLink } from '../../lib/router.ts';
import { countsOf, countText, shownCount } from '../../lib/videos.ts';
import { confirmAsk } from '../../ui/confirm.tsx';
import { More } from '../../ui/icons.tsx';
import { Menu } from '../../ui/Menu.tsx';
import { toast, toastError } from '../../ui/toast.tsx';
import { VideoRow } from './VideoRow.tsx';

/** 재생목록에서의 차례를 함께 든 영상. */
export interface Numbered {
  readonly ep: EpisodeView;
  readonly no: number;
}

/** 묶음: 자료를 한 번 넣은 것과 거기서 나눈 영상들. 나눈 뒤 만들 영상을 여기서 선택한다. */
export function GroupCard(props: {
  readonly group: GroupView;
  readonly list: readonly Numbered[];
  readonly settings: LectureSettings;
  readonly projectId: number;
  readonly startOpen: boolean;
}) {
  const { group, list, settings, projectId } = props;
  // 사람이 접거나 펴기 전에는 볼 것이 있는 묶음만 편다
  const [picked, setPicked] = useState<boolean | null>(null);
  const open = picked ?? (props.startOpen || group.splitting || group.waiting || group.error !== null);
  const [naming, setNaming] = useState(false);
  const episodes = list.map((x) => x.ep);
  const counts = countsOf(episodes, settings);
  const act = async (run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (e) {
      toastError(e);
    }
  };
  const remove = () =>
    act(async () => {
      if (await confirmAsk(`「${group.name}」 묶음을 삭제할까요?`, '이 묶음의 자료와 영상을 모두 삭제합니다. 되돌릴 수 없습니다.')) {
        await api.deleteGroup(group.id);
        toast('묶음을 삭제했습니다.', 'ok');
      }
    });
  const resplit = () =>
    act(async () => {
      if (
        list.length === 0 ||
        (await confirmAsk('자료를 다시 나눌까요?', '이 묶음의 영상 목록을 삭제하고 새로 나눕니다.', '다시 나누기', 'plain'))
      ) {
        await api.splitGroup(group.id);
      }
    });
  const canSplit = !group.splitting && group.assets.length > 0 && episodes.every((e) => e.status === 'PLANNED' || e.visual === null);
  const files = group.assets.map((a) => a.file);
  return (
    <section className="card vg" aria-label={group.name}>
      <div className="vgh">
        {naming ? (
          <NameForm
            name={group.name}
            onDone={() => setNaming(false)}
            save={(name) => act(async () => (await api.renameGroup(group.id, name), setNaming(false)))}
          />
        ) : (
          <button type="button" className="vgt" aria-expanded={open} onClick={() => setPicked(!open)}>
            <span className="ar" aria-hidden>
              {open ? '▼' : '▶'}
            </span>
            <b>{group.name}</b>
            <span className="hint" title={files.join(', ')}>
              {files.length === 0 ? '자료 없음' : `자료 ${files[0]}${files.length > 1 ? ` 외 ${files.length - 1}개` : ''}`}
              {counts.total > 0 && ` · ${countText(counts)}`}
            </span>
          </button>
        )}
        {group.splitting ? (
          <span className="badge run">나누는 중</span>
        ) : group.waiting ? (
          <span className="badge wait">영상 선택</span>
        ) : group.error !== null ? (
          <span className="badge err">나누기 실패</span>
        ) : (
          counts.waiting > 0 && <span className="badge wait">확인할 일 {counts.waiting}</span>
        )}
        <a className="btn sm" href={appUrl(`/projects/${projectId}/materials#group=${group.id}`)} onClick={onLink}>
          자료 보기
        </a>
        <Menu
          label={<More />}
          iconOnly
          title={`「${group.name}」 메뉴`}
          className="icon-btn"
          items={[
            { key: 'name', label: '이름 변경', onSelect: () => setNaming(true) },
            ...(canSplit
              ? [{ key: 'split', label: list.length === 0 ? '영상으로 나누기' : '다시 나누기', onSelect: () => void resplit() }]
              : []),
            ...(group.splitting || episodes.some(isBusy)
              ? []
              : [{ key: 'remove', label: '삭제', danger: true, onSelect: () => void remove() }]),
          ]}
        />
      </div>
      {open && (
        <>
          {group.splitting && (
            <p className="vgn hint">
              <span className="spin" /> 자료를 읽고 영상으로 나누고 있습니다. 끝나면 여기에 보입니다.
            </p>
          )}
          {group.error !== null && !group.splitting && (
            <div className="vgn">
              <div className="callout err">
                <span style={{ flex: 1 }}>{group.error}</span>
                {canSplit && (
                  <button className="btn sm" onClick={() => void resplit()}>
                    다시 시도
                  </button>
                )}
              </div>
            </div>
          )}
          {group.waiting && !group.splitting ? (
            <Pick key={episodes.map((e) => e.id).join()} group={group} list={episodes} act={act} resplit={canSplit ? resplit : null} />
          ) : (
            <Rows list={list} settings={settings} />
          )}
          {list.length === 0 && !group.splitting && group.error === null && <p className="vgn hint">아직 영상이 없습니다.</p>}
        </>
      )}
    </section>
  );
}

/** 영상 줄. 뒤에 이어지는 대본 전 영상이 많으면 접어 둔다. */
export function Rows({ list, settings }: { readonly list: readonly Numbered[]; readonly settings: LectureSettings }) {
  const [all, setAll] = useState(false);
  const shown = all ? list.length : shownCount(list.map((x) => x.ep));
  return (
    <>
      <ol className="vrs">
        {list.slice(0, shown).map(({ ep, no }) => (
          <VideoRow key={ep.id} ep={ep} no={no} settings={settings} />
        ))}
      </ol>
      {shown < list.length && (
        <button type="button" className="vmore" onClick={() => setAll(true)}>
          대본 전 영상 {list.length - shown}개 더 보기
        </button>
      )}
    </>
  );
}

/** 나눈 영상 가운데 만들 것을 고른다. 고르지 않은 것은 「대본 전」으로 남아 나중에 만들 수 있다. */
function Pick(props: {
  readonly group: GroupView;
  readonly list: readonly EpisodeView[];
  readonly act: (run: () => Promise<unknown>) => Promise<void>;
  readonly resplit: (() => Promise<void>) | null;
}) {
  const { group, act, resplit } = props;
  const list = props.list.filter((e) => e.status === 'PLANNED');
  const [off, setOff] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const on = list.filter((e) => !off.has(e.id));
  const send = async (ids: readonly number[]) => {
    setBusy(true);
    await act(() => api.pickVideos(group.id, ids));
    setBusy(false);
  };
  return (
    <>
      <ol className="vrs">
        {list.map((e) => (
          <li key={e.id}>
            <label className="vpick">
              <input
                type="checkbox"
                checked={!off.has(e.id)}
                onChange={() => {
                  const next = new Set(off);
                  if (!next.delete(e.id)) {
                    next.add(e.id);
                  }
                  setOff(next);
                }}
              />
              <span className="vt">
                <b>{e.title}</b>
                <span className="hint">{e.goal}</span>
              </span>
              <span className="hint nowrap">목표 {seconds(e.targetSec)}</span>
            </label>
          </li>
        ))}
      </ol>
      <div className="row vgf">
        <span className="hint">선택하지 않은 영상은 「대본 전」으로 남아 나중에 만들 수 있습니다</span>
        <span className="sp" />
        {resplit !== null && (
          <button className="btn sm" disabled={busy} onClick={() => void resplit()}>
            다시 나누기
          </button>
        )}
        <button className="btn sm" disabled={busy} onClick={() => void send([])}>
          나중에 만들기
        </button>
        <button className="btn sm primary" disabled={busy || on.length === 0} onClick={() => void send(on.map((e) => e.id))}>
          선택한 {on.length}개 대본 만들기
        </button>
      </div>
    </>
  );
}

function NameForm(props: {
  readonly name: string;
  readonly save: (name: string) => Promise<void>;
  readonly onDone: () => void;
}): ReactNode {
  const [name, setName] = useState(props.name);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() === '' || name.trim() === props.name) {
      props.onDone();
    } else {
      void props.save(name.trim());
    }
  };
  return (
    <form className="row vgname" onSubmit={submit}>
      <input
        className="in"
        value={name}
        maxLength={GROUP_NAME_MAX}
        autoFocus
        aria-label="묶음 이름"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && props.onDone()}
      />
      <button type="button" className="btn sm" onClick={props.onDone}>
        취소
      </button>
      <button type="submit" className="btn sm primary">
        저장
      </button>
    </form>
  );
}
