import { planning } from '@api/flow.ts';
import { OWN_VIDEO_EXTENSIONS } from '@api/limits.ts';
import { GROUP_NAME_MAX, type GroupView, TOPIC_TEXT_MAX } from '@api/playlist.ts';
import { screenPath } from '@api/screens.ts';
import type { ProjectDetail } from '@api/types.ts';
import { rejectionText } from '@api/upload-text.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';

import { splitMaterials, suggestName } from '../../lib/add-videos.ts';
import { api } from '../../lib/api.ts';
import { uploadOwnVideo, useOwnUpload } from '../../lib/own-video.ts';
import { onLink } from '../../lib/router.ts';
import { DropZone } from '../../ui/DropZone.tsx';
import { toast, toastError } from '../../ui/toast.tsx';

type Way = 'materials' | 'topic' | 'file';

const WAYS: Readonly<Record<Way, readonly [label: string, hint: string]>> = {
  materials: ['자료로 만들기', 'AI가 자료를 읽고 영상 여러 개로 나눕니다'],
  topic: ['주제 직접 입력', '한 줄만 입력하면 AI가 제목을 추천합니다'],
  file: ['완성 파일 업로드', '직접 만든 영상을 이 재생목록에 넣습니다'],
};
const ACCEPT = '.md,.txt,.pdf,.pptx,.png,.jpg,.jpeg,.webp';

/** 영상 추가 창: 자료를 넣거나(묶음 하나가 생긴다), 주제를 적거나, 완성 파일을 넣는다. */
export function AddVideo(props: { readonly detail: ProjectDetail; readonly groups: readonly GroupView[]; readonly onClose: () => void }) {
  const { detail, groups, onClose } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const [way, setWay] = useState<Way>('materials');
  // 올리는 중에는 창을 닫지 않는다(고른 파일이 일부만 올라간 채 남지 않게)
  const [locked, setLocked] = useState(false);
  useEffect(() => ref.current?.showModal(), []);
  const projectId = detail.project.id;
  const parts = { projectId, onClose };
  return (
    <dialog
      ref={ref}
      className="confirm pdlg adddlg"
      aria-labelledby="add-title"
      onCancel={(e) => locked && e.preventDefault()}
      onClose={onClose}
    >
      <b id="add-title" className="addt">
        영상 추가
      </b>
      <div className="picks" role="group" aria-label="추가하는 방법">
        {(Object.keys(WAYS) as Way[]).map((w) => (
          <button key={w} type="button" className="pick" aria-pressed={way === w} disabled={locked} onClick={() => setWay(w)}>
            <b>{WAYS[w][0]}</b>
            <span className="hint">{WAYS[w][1]}</span>
          </button>
        ))}
      </div>
      {way === 'materials' ? (
        <FromMaterials {...parts} detail={detail} groups={groups} onLock={setLocked} />
      ) : way === 'topic' ? (
        <FromTopic {...parts} />
      ) : (
        <FromFile {...parts} />
      )}
    </dialog>
  );
}

interface Parts {
  readonly projectId: number;
  readonly onClose: () => void;
}

function Foot({
  note,
  onClose,
  disabled = false,
  children,
}: {
  readonly note?: ReactNode;
  readonly onClose: () => void;
  readonly disabled?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className="row addf">
      <span className="hint">{note}</span>
      <span className="sp" />
      <button type="button" className="btn sm" onClick={onClose} disabled={disabled}>
        취소
      </button>
      {children}
    </div>
  );
}

function FromMaterials(
  props: Parts & { readonly detail: ProjectDetail; readonly groups: readonly GroupView[]; readonly onLock: (on: boolean) => void },
) {
  const { projectId, detail, groups, onClose, onLock } = props;
  const spare = [...detail.briefs, ...detail.materials].filter((a) => a.groupId === null);
  const [files, setFiles] = useState<readonly File[]>([]);
  // 기획부터 만드는 영상의 자료는 처음에는 고르지 않는다
  const [loose, setLoose] = useState<ReadonlySet<number>>(new Set(planning(detail.project) ? [] : spare.map((a) => a.id)));
  const [target, setTarget] = useState<number | 'new'>('new');
  const [name, setName] = useState('');
  const [named, setNamed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const first = files[0];
  useEffect(() => {
    if (named) {
      return;
    }
    let alive = true;
    void suggestName(files).then((x) => alive && setName(x !== '' ? x : ''));
    return () => {
      alive = false;
    };
  }, [files, named]);
  const add = (more: readonly File[]) => setFiles((old) => [...old.filter((f) => !more.some((m) => m.name === f.name)), ...more]);
  const count = files.length + loose.size;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('자료를 업로드하는 중입니다');
    onLock(true);
    try {
      const fallback = spare.find((a) => loose.has(a.id))?.file.replace(/\.[^.]+$/, '') ?? '새 묶음';
      const { started, rejected } = await splitMaterials(
        {
          projectId,
          files,
          loose: [...loose],
          group: target === 'new' ? { name: name.trim() === '' ? fallback : name.trim() } : { id: target },
        },
        (at, file) => setBusy(`업로드하는 중 ${at}/${files.length}: ${file}`),
      );
      rejected.forEach((r) => toast(rejectionText(r), 'err'));
      if (started) {
        toast('자료를 읽고 영상으로 나누기 시작했습니다.', 'ok');
        onClose();
      }
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(null);
      onLock(false);
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)}>
      <DropZone
        accept={ACCEPT}
        title={
          <>
            <b>자료 파일</b>을 끌어 놓거나 클릭해 선택하세요
          </>
        }
        types="정리한 노트(MD, TXT)나 PDF, PPTX, 이미지. 여러 개를 함께 넣을 수 있습니다"
        busy={busy}
        onFiles={(x) => busy === null && add(x)}
      />
      {count + spare.length > 0 && (
        <ul className="addl" aria-label="사용할 자료">
          {files.map((f) => (
            <li key={f.name}>
              <span className="fn">{f.name}</span>
              <button
                type="button"
                className="link-btn"
                disabled={busy !== null}
                aria-label={`${f.name} 빼기`}
                onClick={() => setFiles(files.filter((x) => x !== f))}
              >
                빼기
              </button>
            </li>
          ))}
          {spare.map((a) => (
            <li key={a.id}>
              <label>
                <input
                  type="checkbox"
                  checked={loose.has(a.id)}
                  disabled={busy !== null}
                  onChange={() => {
                    const next = new Set(loose);
                    if (!next.delete(a.id)) {
                      next.add(a.id);
                    }
                    setLoose(next);
                  }}
                />
                <span className="fn">{a.file}</span>
              </label>
              <span className="hint">이미 올린 자료</span>
            </li>
          ))}
        </ul>
      )}
      <fieldset className="fld" disabled={busy !== null}>
        <legend className="lab">묶음</legend>
        <div className="row addg">
          {groups.length > 0 && (
            <select
              className="in"
              value={String(target)}
              aria-label="넣을 묶음"
              onChange={(e) => setTarget(e.target.value === 'new' ? 'new' : Number(e.target.value))}
            >
              <option value="new">새 묶음</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id} disabled={g.splitting}>
                  기존 묶음에 추가: {g.name}
                </option>
              ))}
            </select>
          )}
          {target === 'new' && (
            <input
              className="in"
              value={name}
              maxLength={GROUP_NAME_MAX}
              placeholder={first === undefined ? '자료를 넣으면 이름을 자동으로 정합니다' : '묶음 이름'}
              aria-label="묶음 이름"
              onChange={(e) => {
                setName(e.target.value);
                setNamed(e.target.value !== '');
              }}
            />
          )}
        </div>
        <p className="hint">묶음 이름은 이 플랫폼에서만 보이고 유튜브에는 나오지 않습니다.</p>
      </fieldset>
      <Foot
        onClose={onClose}
        disabled={busy !== null}
        note={
          detail.project.stages.PLAN === null && (
            <>
              영상 하나를 단계마다 확인하며 만들려면{' '}
              <a
                href={appUrl(screenPath({ screen: 'materials', projectId }))}
                onClick={(e) => {
                  onLink(e);
                  onClose();
                }}
              >
                기획부터 만들기
              </a>
            </>
          )
        }
      >
        <button type="submit" className="btn sm primary" disabled={busy !== null || count === 0}>
          영상으로 나누기
        </button>
      </Foot>
    </form>
  );
}

function FromTopic({ projectId, onClose }: Parts) {
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.addVideo(projectId, topic.trim());
      toast('영상을 추가했습니다. 「대본 만들기」를 누르면 시작합니다.', 'ok');
      onClose();
    } catch (err) {
      toastError(err);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)}>
      <label className="fld">
        <span className="lab">주제</span>
        <textarea
          className="in"
          rows={3}
          value={topic}
          maxLength={TOPIC_TEXT_MAX}
          autoFocus
          placeholder="예: 하드디스크를 떨어뜨리면 안에서 무슨 일이 벌어질까"
          onChange={(e) => setTopic(e.target.value)}
        />
      </label>
      <Foot onClose={onClose} note="대본을 만들 때 AI가 제목과 이야기를 함께 정합니다">
        <button type="submit" className="btn sm primary" disabled={busy || topic.trim() === ''}>
          추가
        </button>
      </Foot>
    </form>
  );
}

function FromFile({ projectId, onClose }: Parts) {
  const uploading = useOwnUpload() !== null;
  const pick = ([file]: readonly File[]) => {
    if (file === undefined || uploading) {
      return;
    }
    // 진행은 재생목록 화면이 보인다
    uploadOwnVideo(projectId, 'new', file).then((done) => done && toast('완성 파일을 추가했습니다.', 'ok'), toastError);
    onClose();
  };
  return (
    <div className="addform">
      <DropZone
        accept={OWN_VIDEO_EXTENSIONS.join(',')}
        title={
          <>
            <b>완성 파일</b>을 끌어 놓거나 클릭해 선택하세요
          </>
        }
        types={uploading ? '다른 파일을 업로드하는 중입니다. 끝난 뒤 다시 시도하세요' : 'MP4, MOV, WEBM 파일 하나'}
        onFiles={pick}
      />
      <Foot onClose={onClose}>{null}</Foot>
    </div>
  );
}
