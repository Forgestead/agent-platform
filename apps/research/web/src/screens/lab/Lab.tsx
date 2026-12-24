import type { HarnessStatusView } from '@api/harness.ts';
import { useEffect, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useResource } from '../../lib/resource.ts';
import { queryId, useRoute } from '../../lib/router.ts';
import { Gear } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { FileTree } from './FileTree.tsx';
import { FileView } from './FileView.tsx';
import { Governance } from './Governance.tsx';
import { ManagerChat } from './ManagerChat.tsx';
import { Runs } from './Runs.tsx';
import { TaskDetail, Tasks } from './Tasks.tsx';

type Pane = 'tasks' | 'runs' | 'governance' | 'settings';
const PANES: readonly { readonly id: Pane; readonly label: string }[] = [
  { id: 'tasks', label: '작업' },
  { id: 'runs', label: '실험' },
  { id: 'governance', label: '기준 문서' },
  { id: 'settings', label: '설정' },
];

/**
 * ⑤ 연구실: 에이전트 연구 자동화를 한 화면에. 왼쪽은 연구 폴더 파일(VS Code 탐색기처럼), 가운데는 파일 보기나
 * 작업, 실험 그래프, 기준 문서, 오른쪽은 Research Manager 대화와 승인 카드다.
 */
export function Lab({ projectId }: { readonly projectId: number }) {
  const status = useResource(`h-status:${projectId}`, (signal) => api.harness.status(projectId, signal), {
    projectId,
    kinds: ['h-project', 'h-message', 'h-task', 'setup'],
    match: (m) => m.type === 'job' && m.job.projectId === projectId && m.job.kind === 'H_MANAGER',
  });
  const [file, setFile] = useState<string | null>(null);
  const [pane, setPane] = useState<Pane>('tasks');
  const [taskId, setTaskId] = useState<number | null>(null);
  useEffect(() => {
    setFile(null);
    setTaskId(null);
  }, [projectId]);
  // 알림이나 검색 결과에서 `?task=` 로 오면 그 작업을 연다
  const route = useRoute();
  const wanted = route.tab === 'lab' ? queryId(route.query, 'task') : null;
  useEffect(() => {
    if (wanted !== null) {
      setFile(null);
      setPane('tasks');
      setTaskId(wanted);
    }
  }, [wanted]);

  return (
    <div className="lab">
      <aside className="lab-side">
        <div className="lab-pane-h">
          <b>파일</b>
        </div>
        <FileTree projectId={projectId} selected={file} onOpen={setFile} />
      </aside>
      <section className="lab-center">
        {file !== null ? (
          <FileView projectId={projectId} path={file} onClose={() => setFile(null)} />
        ) : (
          <>
            <div className="lab-pane-h">
              <div className="seg sm" role="tablist" aria-label="연구실 보기">
                {PANES.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    role="tab"
                    aria-selected={pane === p.id}
                    onClick={() => {
                      setPane(p.id);
                      setTaskId(null);
                    }}
                  >
                    {p.id === 'settings' ? <Gear size={12} /> : null}
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="lab-center-b">
              {pane === 'tasks' ? (
                taskId === null ? (
                  <Tasks projectId={projectId} onPick={setTaskId} />
                ) : (
                  <TaskDetail projectId={projectId} taskId={taskId} onBack={() => setTaskId(null)} />
                )
              ) : pane === 'runs' ? (
                <Runs projectId={projectId} />
              ) : pane === 'governance' ? (
                <Governance projectId={projectId} />
              ) : (
                <Settings projectId={projectId} status={status.data} onSaved={status.reload} />
              )}
            </div>
          </>
        )}
      </section>
      <aside className="lab-right">
        <ManagerChat projectId={projectId} status={status.data} />
      </aside>
    </div>
  );
}

/** 연구실 설정: 검증을 통과한 PR 자동 병합, 실험 실행 위치(이 PC 또는 SSH 로 닿는 다른 PC). */
function Settings({
  projectId,
  status,
  onSaved,
}: {
  readonly projectId: number;
  readonly status: HarnessStatusView | null;
  readonly onSaved: () => void;
}) {
  const [executor, setExecutor] = useState(status?.executor ?? 'local');
  useEffect(() => setExecutor(status?.executor ?? 'local'), [status?.executor]);
  if (status === null) {
    return null;
  }
  const save = async (patch: { autoMerge?: boolean; executor?: string }) => {
    try {
      await api.harness.settings(projectId, patch);
      toast('저장했습니다.', 'ok');
      onSaved();
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };
  return (
    <div className="lab-settings">
      {status.reason === null ? null : <div className="callout">{status.reason}</div>}
      <label className="check">
        <input type="checkbox" checked={status.autoMerge} onChange={(e) => void save({ autoMerge: e.target.checked })} />
        <span>
          검증을 통과하고 CI를 통과하면 PR을 자동으로 병합
          <span className="hint"> 끄면 PR만 올리고 병합은 GitHub에서 직접 합니다.</span>
        </span>
      </label>
      <div className="field">
        <label htmlFor="lab-executor">실험 실행 위치</label>
        <div className="row">
          <input id="lab-executor" className="in" value={executor} onChange={(e) => setExecutor(e.target.value)} placeholder="local" />
          <button
            type="button"
            className="btn sm"
            disabled={executor.trim() === status.executor}
            onClick={() => void save({ executor: executor.trim() })}
          >
            저장
          </button>
        </div>
        <span className="hint">
          local은 이 PC에서 실행합니다. 다른 PC는 ssh:&lt;호스트&gt;:&lt;그 PC의 저장소 경로&gt;로 적습니다(예: ssh:lab-pc:~/MSA). 실행 중인
          실험은 바뀌지 않습니다.
        </span>
      </div>
    </div>
  );
}
