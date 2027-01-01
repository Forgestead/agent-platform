import type { AssetView, BriefView } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useEffect, useRef, useState } from 'react';

import { api, fileUrl } from '../../lib/api.ts';
import { bytes } from '../../lib/format.ts';
import { confirmAsk } from '../../ui/confirm.tsx';
import { toast, toastError } from '../../ui/toast.tsx';
import { AssetComment } from './AssetComment.tsx';
import { typeOf } from './MaterialCard.tsx';

/** 설명 목록: 카드(앞 몇 줄 미리보기) + 편집기(새로 쓰기·고치기). 설명 글은 Claude 에게 전문으로 간다. */
export function Briefs({
  projectId,
  briefs,
  canAdd,
}: {
  readonly projectId: number;
  readonly briefs: readonly AssetView[];
  /** 묶음 하나만 볼 때는 새로 쓰지 않는다. */
  readonly canAdd: boolean;
}) {
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  return (
    <div className="alist">
      {!canAdd ? null : editing === 'new' ? (
        <BriefEditor projectId={projectId} brief={null} onDone={() => setEditing(null)} />
      ) : (
        <button className="btn" onClick={() => setEditing('new')}>
          새 설명 쓰기
        </button>
      )}
      {canAdd && briefs.length === 0 && editing !== 'new' && (
        <div className="hint">
          설명이 없습니다. 영상의 <b>대상 시청자</b>, <b>길이</b>, <b>말투</b>, <b>꼭 넣을 것과 뺄 것</b>을 적어 두면 기획이 정확해집니다.
        </div>
      )}
      {briefs.map((b) =>
        editing === b.id ? (
          <BriefEditor key={b.id} projectId={projectId} brief={b} onDone={() => setEditing(null)} />
        ) : (
          <BriefCard key={b.id} b={b} onEdit={() => setEditing(b.id)} />
        ),
      )}
    </div>
  );
}

function BriefCard({ b, onEdit }: { readonly b: AssetView; readonly onEdit: () => void }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api.brief(b.id).then(
      (v) => alive && setText(v.text),
      () => alive && setText(''),
    );
    return () => {
      alive = false;
    };
  }, [b.id, b.size]);
  const t = typeOf(b);
  const remove = async () => {
    if (!(await confirmAsk(`${b.file} 삭제`, '설명 파일을 삭제합니다.'))) {
      return;
    }
    try {
      await api.deleteAsset(b.id);
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <div className="acard">
      <div className="ah">
        <span className={`fi ${t.cls}`}>{t.label}</span>
        <span className="fn" title={b.file}>
          {b.file}
        </span>
        <span className="fs">{bytes(b.size)}</span>
      </div>
      <div className="brief-pre">{text === null ? '…' : text.trim() === '' ? '(빈 설명)' : text}</div>
      <AssetComment a={b} />
      <div className="acts">
        <button className="btn sm" onClick={onEdit}>
          수정
        </button>
        <a className="btn sm" href={appUrl(fileUrl(b.projectId, b.path))} target="_blank" rel="noreferrer">
          원문
        </a>
        <span style={{ flex: 1 }} />
        <button className="btn sm danger" onClick={remove}>
          삭제
        </button>
      </div>
    </div>
  );
}

function BriefEditor({
  projectId,
  brief,
  onDone,
}: {
  readonly projectId: number;
  readonly brief: AssetView | null;
  readonly onDone: () => void;
}) {
  const [name, setName] = useState('설명.md');
  const [text, setText] = useState('');
  const [loaded, setLoaded] = useState(brief === null);
  const [busy, setBusy] = useState(false);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const briefId = brief?.id ?? null;
  useEffect(() => {
    if (briefId === null) {
      return;
    }
    api.brief(briefId).then(
      (v: BriefView) => {
        setText(v.text);
        setLoaded(true);
      },
      (e: unknown) => {
        toastError(e);
        doneRef.current();
      },
    );
  }, [briefId]);
  const save = async () => {
    setBusy(true);
    try {
      if (brief === null) {
        await api.writeBrief(projectId, name, text);
        toast('설명을 저장했습니다.', 'ok');
      } else {
        await api.updateBrief(brief.id, text);
        toast(`${brief.file}을 수정했습니다.`, 'ok');
      }
      onDone();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="acard editor">
      {brief === null ? (
        <input
          className="in"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="파일 이름(.md나 .txt)"
          aria-label="설명 파일 이름"
        />
      ) : (
        <b style={{ fontSize: 13.5 }}>{brief.file}</b>
      )}
      <textarea
        className="in"
        value={text}
        disabled={!loaded}
        onChange={(e) => setText(e.target.value)}
        placeholder={
          '예)\n대상: 개발을 막 시작한 주니어\n길이: 3분\n말투: 친근하지만 반말은 쓰지 않음\n꼭 넣을 것: 설치 데모, 속도 비교 표'
        }
        aria-label="설명 내용"
      />
      <div className="acts">
        <span className="hint">{[...text].length.toLocaleString()}자</span>
        <span style={{ flex: 1 }} />
        <button className="btn sm" onClick={onDone}>
          취소
        </button>
        <button className="btn sm primary" onClick={save} disabled={busy || !loaded || text.trim() === ''}>
          저장
        </button>
      </div>
    </div>
  );
}
