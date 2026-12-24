import { BRIEF_MAX, type SetupBrief } from '@api/setup.ts';
import { type FormEvent, useState } from 'react';

import { api } from '../../lib/api.ts';
import { StepHead, Why } from './parts.tsx';
import type { StepProps } from './Start.tsx';

const EMPTY: SetupBrief = { topic: '', done: '', venue: '', limits: '', deadline: '', aiPolicy: '' };

const VENUE: readonly { readonly key: keyof SetupBrief; readonly label: string; readonly example: string }[] = [
  { key: 'venue', label: '투고처', example: '예: 국내 학술대회, 학위 논문' },
  { key: 'limits', label: '분량과 양식', example: '예: 6쪽, 2단' },
  { key: 'deadline', label: '마감', example: '예: 2027년 3월' },
  { key: 'aiPolicy', label: 'AI 활용 고지 규정', example: '예: 사용한 도구와 범위를 밝힘' },
];

/** 1단계: 주제와 지금까지 한 것, 투고 정보. 보내면 Claude 가 주장 후보를 찾는다. `onCancel` 은 후보가 있는데 주제를 고칠 때. */
export function BriefStep({ projectId, view, busy, act, onCancel }: StepProps & { readonly onCancel?: () => void }) {
  const [brief, setBrief] = useState<SetupBrief>(view.brief ?? EMPTY);
  const set = (key: keyof SetupBrief, value: string) => setBrief((b) => ({ ...b, [key]: value }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await act(() => api.setup.brief(projectId, brief))) {
      onCancel?.();
    }
  };
  return (
    <form className="su-col" onSubmit={(e) => void submit(e)}>
      <StepHead title="무엇을 연구하려고 하나요?">
        정리되지 않은 생각이어도 됩니다. Claude가 폴더와 선행 연구를 읽고 낼 수 있는 주장 후보를 찾습니다.
      </StepHead>
      <section className="card">
        <div className="field">
          <label className="lb" htmlFor="su-topic">
            연구 주제
          </label>
          <textarea
            id="su-topic"
            className="in"
            rows={3}
            maxLength={BRIEF_MAX}
            value={brief.topic}
            onChange={(e) => set('topic', e.target.value)}
            placeholder="예: 캐시 크기를 어떻게 정해야 느린 요청이 줄어드는지 알고 싶다"
          />
        </div>
        <div className="field">
          <label className="lb" htmlFor="su-done">
            지금까지 한 것 <span className="muted">(선택)</span>
          </label>
          <textarea
            id="su-done"
            className="in"
            rows={3}
            maxLength={BRIEF_MAX}
            value={brief.done}
            onChange={(e) => set('done', e.target.value)}
            placeholder="예: 예비 실험을 세 번 했고 결과는 results/에 있다"
          />
          <div className="hint">폴더에 있는 초안과 실험 결과는 Claude가 직접 읽습니다. 폴더에 없는 이야기만 적으면 됩니다.</div>
        </div>
      </section>
      <section className="card">
        <h2>
          투고 정보 <span className="muted">(선택)</span>
        </h2>
        <div className="su-grid">
          {VENUE.map((f) => (
            <div key={f.key} className="field">
              <label className="lb" htmlFor={`su-${f.key}`}>
                {f.label}
              </label>
              <input
                id={`su-${f.key}`}
                className="in"
                maxLength={300}
                value={brief[f.key]}
                onChange={(e) => set(f.key, e.target.value)}
                placeholder={f.example}
                autoComplete="off"
              />
            </div>
          ))}
        </div>
        <Why>분량이 연구 범위를 정합니다. 6쪽 논문이라면 주장 하나를 증명하기에도 빠듯합니다. 아직 모르면 비워 두세요.</Why>
      </section>
      <div className="su-actions">
        {onCancel === undefined ? null : (
          <>
            <span className="hint">다시 찾으면 지금 후보는 새 후보로 바뀝니다.</span>
            <button type="button" className="btn" onClick={onCancel}>
              취소
            </button>
          </>
        )}
        <button type="submit" className="btn primary" disabled={busy || brief.topic.trim() === ''}>
          {busy ? <span className="spin" aria-hidden="true" /> : null}
          주장 후보 찾기
        </button>
      </div>
    </form>
  );
}
