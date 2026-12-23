import type { FileNode } from '@api/harness.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { useResource } from '../../lib/resource.ts';
import { Chevron, ChevronRight, Doc, Folder } from '../../ui/icons.tsx';

/**
 * 연구 폴더 파일 목록(VS Code 의 탐색기처럼). 폴더는 펼칠 때 읽는다. 에이전트 작업이 병합되면(작업 기록이 바뀌면)
 * 펼친 폴더를 다시 읽는다. 숨긴 폴더(.git 등)는 서버가 빼고 준다.
 */
export function FileTree({
  projectId,
  selected,
  onOpen,
}: {
  readonly projectId: number;
  readonly selected: string | null;
  readonly onOpen: (path: string) => void;
}) {
  return (
    <nav className="lab-tree" aria-label="연구 폴더 파일">
      <Dir projectId={projectId} dir="" depth={0} selected={selected} onOpen={onOpen} />
    </nav>
  );
}

function Dir({
  projectId,
  dir,
  depth,
  selected,
  onOpen,
}: {
  readonly projectId: number;
  readonly dir: string;
  readonly depth: number;
  readonly selected: string | null;
  readonly onOpen: (path: string) => void;
}) {
  const res = useResource(`h-files:${projectId}:${dir}`, (signal) => api.harness.files(projectId, dir, signal), {
    projectId,
    kinds: ['h-task'],
    delay: 1000,
  });
  if (res.data === null) {
    return res.error === null ? (
      <div className="muted lab-tree-note" style={{ paddingLeft: pad(depth) }}>
        불러오는 중
      </div>
    ) : (
      <div className="form-err">{res.error}</div>
    );
  }
  if (res.data.length === 0) {
    return (
      <div className="muted lab-tree-note" style={{ paddingLeft: pad(depth) }}>
        비어 있음
      </div>
    );
  }
  return (
    <ul className="lab-tree-l">
      {res.data.map((n) => (
        <Node key={n.path} projectId={projectId} node={n} depth={depth} selected={selected} onOpen={onOpen} />
      ))}
    </ul>
  );
}

function Node({
  projectId,
  node,
  depth,
  selected,
  onOpen,
}: {
  readonly projectId: number;
  readonly node: FileNode;
  readonly depth: number;
  readonly selected: string | null;
  readonly onOpen: (path: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (node.dir) {
    return (
      <li>
        <button
          type="button"
          className="lab-tree-i"
          style={{ paddingLeft: pad(depth) }}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          {open ? <Chevron size={12} /> : <ChevronRight size={12} />}
          <Folder size={13} />
          <span>{node.name}</span>
        </button>
        {open ? <Dir projectId={projectId} dir={node.path} depth={depth + 1} selected={selected} onOpen={onOpen} /> : null}
      </li>
    );
  }
  return (
    <li>
      <button
        type="button"
        className={`lab-tree-i${selected === node.path ? ' on' : ''}`}
        style={{ paddingLeft: pad(depth) + 12 }}
        onClick={() => onOpen(node.path)}
        aria-current={selected === node.path ? 'true' : undefined}
      >
        <Doc size={13} />
        <span>{node.name}</span>
      </button>
    </li>
  );
}

function pad(depth: number): number {
  return 6 + depth * 12;
}
