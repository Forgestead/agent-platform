import { api } from '../../lib/api.ts';
import { copyText } from '../../lib/clipboard.ts';
import { useResource } from '../../lib/resource.ts';
import { Warn } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { untrackCommand } from './git-notice.ts';

/** 논문 파일이 GitHub 에 올라갈 수 있을 때만 보이는 경고: 이미 추적하는 파일이 있거나, git 에서 제외하지 못했을 때. */
export function GitNotice({ projectId }: { readonly projectId: number }) {
  const res = useResource(`refs-git:${projectId}`, (signal) => api.references.git(projectId, signal), {
    projectId,
    kinds: ['reference', 'project', 'setup'],
    delay: 400,
  });
  const d = res.data;
  if (d === null || (d.problem === null && d.tracked.length === 0)) {
    return null;
  }
  const command = d.tracked.length === 0 ? null : untrackCommand(d.tracked);
  const copy = async (text: string) => {
    const ok = await copyText(text);
    toast(ok ? '명령을 복사했습니다.' : '복사하지 못했습니다. 명령을 직접 선택하세요.', ok ? 'ok' : 'err');
  };
  return (
    <section className="callout warn git-notice" aria-label="논문 파일 git 경고">
      <span className="ic">
        <Warn />
      </span>
      <div>
        {d.problem === null ? null : (
          <p>
            <b>논문 파일을 git에서 제외하지 못했습니다.</b> {d.problem}. 커밋하기 전에 <code>references/</code>의 파일이 들어 있지 않은지
            확인하세요.
          </p>
        )}
        {command === null ? null : (
          <>
            <p>
              <b>논문 파일 {d.tracked.length}개가 이미 git에 추가되어 있습니다.</b> 자동 제외가 적용되지 않아 push하면 GitHub에 올라갑니다.
              파일은 남겨 두고 git에서만 빼려면 연구 폴더에서 아래 명령을 실행한 뒤 커밋하세요.
            </p>
            <p>
              <code className="mono">{command}</code>
            </p>
            <p>이전 커밋에는 파일이 그대로 남습니다. 이미 push했다면 GitHub의 커밋 이력에서도 따로 삭제해야 합니다.</p>
            <details>
              <summary>파일 보기</summary>
              <ul>
                {d.tracked.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </details>
          </>
        )}
        <div className="git-notice-actions">
          {command === null ? null : (
            <button type="button" className="btn xs" onClick={() => void copy(command)}>
              명령 복사
            </button>
          )}
          <button type="button" className="btn xs" onClick={res.reload}>
            다시 확인
          </button>
        </div>
      </div>
    </section>
  );
}
