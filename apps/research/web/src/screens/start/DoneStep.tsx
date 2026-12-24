import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { hrefOf } from '../../lib/router.ts';
import { useProject } from '../../lib/store.ts';
import { AppLink } from '../../ui/bits.tsx';
import { Check, Upload, Warn } from '../../ui/icons.tsx';
import { StepHead } from './parts.tsx';
import type { StepProps } from './Start.tsx';
import { repoName } from './start-text.ts';

/** 끝: 만든 것을 알리고 GitHub 에 올린다. 연구 에이전트는 GitHub 의 main 을 기준으로 일한다. */
export function DoneStep({ projectId, view, busy, act }: StepProps) {
  const project = useProject();
  const [name, setName] = useState(repoName(project?.root ?? ''));
  const p = view.publish;
  const publish = () => void act(() => api.setup.publish(projectId, name));
  return (
    <div className="su-col">
      <StepHead title="기준 문서를 만들었습니다">{view.claim}</StepHead>
      <section className="card su-done">
        <ul>
          <li>
            <Check size={14} /> <code>governance/</code>에 핵심 주장, 근거 행렬, 범위 대장, 판정 기준, 규칙을 만들어 커밋했습니다.
          </li>
          <li>
            <Check size={14} /> git 훅을 켰습니다. 규칙이나 판정 기준이 사라지거나 원시 결과를 덮어쓰는 커밋은 막힙니다.
          </li>
          <li>
            <Check size={14} /> 핵심 주장과 판정 기준은 직접 승인해야만 바뀝니다.
          </li>
        </ul>
      </section>
      {p === null ? null : p.pushed ? (
        <section className="card">
          <h2>다음 할 일</h2>
          <p className="su-p">
            GitHub{p.remote === null || p.remote === 'origin' ? '' : `(${p.remote})`}에 올라가 있어 연구 에이전트가 작업할 수 있습니다.
          </p>
          <div className="row su-next">
            <AppLink href={hrefOf('overview')} className="btn primary">
              자동 진행 시작하러 가기
            </AppLink>
            <AppLink href={hrefOf('literature')} className="btn">
              참고 문헌 추가
            </AppLink>
          </div>
        </section>
      ) : (
        <section className="card">
          <h2>GitHub에 업로드</h2>
          <p className="su-p">
            연구 에이전트는 GitHub의 <code>main</code>을 기준으로 작업하고 결과를 PR로 올립니다. 문헌, 실험, 대화는 올리지 않아도 쓸 수
            있습니다.
          </p>
          {p.remote === null ? (
            <div className="field">
              <label className="lb" htmlFor="su-repo">
                새 비공개 저장소 이름
              </label>
              <input
                id="su-repo"
                className="in mono"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="예: cache-study"
                autoComplete="off"
                spellCheck={false}
              />
              <div className="hint">이 PC에 로그인된 GitHub CLI(gh) 계정에 만듭니다.</div>
            </div>
          ) : (
            <p className="su-p">
              연결된 저장소: <b>{p.remote}</b>
            </p>
          )}
          <div className="su-actions">
            <AppLink href={hrefOf('literature')} className="btn">
              나중에 하기
            </AppLink>
            <button type="button" className="btn primary" disabled={busy || (p.remote === null && name.trim() === '')} onClick={publish}>
              {busy ? <span className="spin" aria-hidden="true" /> : <Upload size={14} />}
              {p.remote === null ? '비공개 저장소로 업로드' : '업로드'}
            </button>
          </div>
        </section>
      )}
      {p !== null && p.uncommitted > 0 ? (
        <div className="callout warn">
          <span className="ic">
            <Warn />
          </span>
          <span>
            커밋하지 않은 파일이 {p.uncommitted}개 있습니다. 연구 에이전트는 커밋해서 GitHub에 올린 파일만 봅니다. 코드나 실험 결과가 있으면
            직접 확인한 뒤 커밋해 주세요.
          </span>
        </div>
      ) : null}
    </div>
  );
}
