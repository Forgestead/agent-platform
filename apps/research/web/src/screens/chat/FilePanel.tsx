import { useState } from 'react';

import { setQuery } from '../../lib/router.ts';
import { KEYS, readText, writeText } from '../../lib/storage.ts';
import { FileTree } from './FileTree.tsx';
import { FileView } from './FileView.tsx';

/** 이 폭부터 처음에 펴 둔다. 좁은 창에서는 대화를 덮으므로 접어 둔다. */
const WIDE = 1200;

/** 「연구 파일」 패널을 폈는지. 마지막 선택을 기억하고, 고른 적이 없으면 창 폭으로 정한다. */
export function useFilePanel(): readonly [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => {
    const saved = readText(KEYS.files);
    return window.innerWidth >= WIDE && saved !== '0';
  });
  const set = (v: boolean) => {
    setOpen(v);
    writeText(KEYS.files, v ? '1' : '0');
  };
  return [open, set];
}

/** 대화 오른쪽의 연구 폴더 파일(읽기만). 고른 파일은 주소(`/chat?file=…`)에 두어 다른 화면에서 바로 열 수 있다. */
export function FilePanel({
  projectId,
  file,
  onClose,
}: {
  readonly projectId: number;
  readonly file: string | null;
  readonly onClose: () => void;
}) {
  return (
    <aside className="tm-files" aria-label="연구 파일">
      <div className="tm-files-h">
        <b>연구 파일</b>
        <button type="button" className="btn sm" onClick={onClose}>
          접기
        </button>
      </div>
      <FileTree projectId={projectId} selected={file} onOpen={(path) => setQuery({ file: path })} />
      {file === null ? null : <FileView key={file} projectId={projectId} path={file} onClose={() => setQuery({ file: null })} />}
    </aside>
  );
}
