import type { ChatChanges, CommandView, FileEdit } from '@api/views.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useEffect, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { diffStat, lineDiff } from './diff.ts';

/**
 * 대화 한 차례의 「바뀐 내용」: 고친 파일마다 바꾼 자리의 줄 비교(Write 는 쓴 내용), 또는 돌린 명령마다 출력 끝 20줄.
 * 펼칠 때 서버에서 읽고, 차례가 도는 사이 파일이나 명령 수가 늘면 다시 읽는다.
 */
export function Changes({
  jobId,
  projectId,
  view,
  version,
}: {
  readonly jobId: number;
  readonly projectId: number;
  readonly view: 'files' | 'cmds';
  /** 다시 읽을 때를 정하는 값(고친 파일 수와 명령 수). */
  readonly version: string;
}) {
  const [data, setData] = useState<ChatChanges | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.jobs
      .changes(jobId)
      .then((d) => live && (setData(d), setError(null)))
      .catch((e: unknown) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [jobId, version]);

  if (error !== null) {
    return <div className="a-err">바뀐 내용을 불러오지 못했습니다: {error}</div>;
  }
  if (data === null) {
    return (
      <div className="hint">
        <span className="spin" aria-hidden="true" /> 불러오는 중…
      </div>
    );
  }
  return view === 'files' ? <EditList edits={data.edits} projectId={projectId} /> : <CommandList commands={data.commands} />;
}

function EditList({ edits, projectId }: { readonly edits: readonly FileEdit[]; readonly projectId: number }) {
  if (edits.length === 0) {
    return <div className="hint">편집 도구로 수정한 내용이 없습니다(셸이 수정한 파일은 여기 보이지 않습니다).</div>;
  }
  return (
    <div className="chg-list" aria-label="이 대화가 수정한 내용">
      {edits.map((e, i) => {
        const hunks = e.hunks.map((h) => lineDiff(h.before, h.after));
        const stat = diffStat(hunks.flat());
        // 조각 사이에는 「…」 줄을 둔다(조각은 파일의 떨어진 자리일 수 있다)
        const lines = hunks.flatMap((h, k) => [...(k > 0 ? [{ op: '@' as const, text: '' }] : []), ...h]);
        return (
          <details key={i} className="chg-file" open={edits.length <= 3}>
            <summary>
              <a href={appUrl(api.fileUrl(projectId, e.path))} target="_blank" rel="noopener noreferrer" title="파일 열기(새 탭)">
                {e.path}
              </a>
              <span className="muted">{e.kind === 'write' ? '새로 씀' : '수정됨'}</span>
              <span className="chg-add">+{stat.added}</span>
              <span className="chg-del">-{stat.removed}</span>
              {e.truncated ? <span className="muted">(길어서 가운데를 줄여 기록함)</span> : null}
            </summary>
            <pre className="chg-diff">
              {lines.map((l, k) => (
                <span key={k} className={l.op === '+' ? 'add' : l.op === '-' ? 'del' : l.op === '@' ? 'gap' : ''}>
                  {l.op === '@' ? '…' : `${l.op} ${l.text}`}
                  {'\n'}
                </span>
              ))}
            </pre>
          </details>
        );
      })}
    </div>
  );
}

function CommandList({ commands }: { readonly commands: readonly CommandView[] }) {
  if (commands.length === 0) {
    return <div className="hint">실행한 명령이 없습니다.</div>;
  }
  return (
    <ol className="chg-list" aria-label="이 대화가 실행한 명령과 출력">
      {commands.map((c) => (
        <li key={c.id} className="chg-cmd">
          <code className="chg-cmdline" title={c.description ?? undefined}>
            {c.command}
          </code>
          {c.outputTail === '' ? (
            <div className="hint">{c.ok === null ? '실행 중' : '출력 없음'}</div>
          ) : (
            <pre className="term chg-out">
              {c.moreLines > 0 ? `… 앞 ${c.moreLines}줄 생략\n` : ''}
              {c.outputTail}
            </pre>
          )}
        </li>
      ))}
    </ol>
  );
}
