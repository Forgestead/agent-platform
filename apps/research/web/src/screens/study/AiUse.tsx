import type { AiUseView } from '@api/submission.ts';

import { api } from '../../lib/api.ts';
import { copyText } from '../../lib/clipboard.ts';
import { shortDate } from '../../lib/format.ts';
import { useResource } from '../../lib/resource.ts';
import { Skeleton } from '../../ui/bits.tsx';
import { toast } from '../../ui/toast.tsx';

/** AI 활용: 어느 모델이 무엇을 했고, 원고의 어느 절을 얼마나 썼는지. 고지 문구의 초안을 만든다. */
export function AiUse({ projectId }: { readonly projectId: number }) {
  const res = useResource(`ai-use:${projectId}`, (signal) => api.submission.aiUse(projectId, signal), {
    projectId,
    kinds: ['h-paper', 'h-task'],
    delay: 1000,
  });
  const v = res.data;
  return (
    <section className="card" aria-labelledby="sb-ai-h">
      <h2 className="card-h" id="sb-ai-h">
        AI 활용 고지
      </h2>
      {v === null ? res.error === null ? <Skeleton lines={3} /> : <div className="form-err">{res.error}</div> : <Body v={v} />}
    </section>
  );
}

function Body({ v }: { readonly v: AiUseView }) {
  const wrote = v.sections.filter((s) => s.byAgent > 0);
  if (v.models.length === 0 && wrote.length === 0) {
    return <p className="tm-note">아직 기록이 없습니다. 에이전트가 작업하면 사용한 모델과 작성한 절을 여기에 모읍니다.</p>;
  }
  return (
    <>
      <p className="tm-note">
        플랫폼 기록에서 계산했습니다{v.versionNo === null ? '(지금 원고 기준)' : `(투고본 ${v.versionNo} 기준)`}. 플랫폼 밖에서 AI로 작성한
        문장은 알 수 없으니 직접 추가해 주세요.
        {v.since === null ? '' : ` 모델은 ${shortDate(v.since)}부터 기록했습니다.`}
      </p>
      {v.models.length === 0 ? null : (
        <ul className="sb-models" aria-label="사용한 모델">
          {v.models.map((m) => (
            <li key={m.model}>
              <b>{m.model}</b> {m.uses.join(', ')}
            </li>
          ))}
        </ul>
      )}
      {wrote.length === 0 ? null : (
        <ul className="sb-secs" aria-label="에이전트가 작성한 절">
          {v.sections.map((s) => (
            <li key={`${s.path}${s.section}`}>
              <span>{s.section === '' ? s.path : s.section}</span>
              <span className="pp-bar" aria-hidden="true">
                <span style={{ width: `${(s.byAgent / s.total) * 100}%` }} />
              </span>
              <span className="hint">
                {s.total}문장 중 {s.byAgent}문장
              </span>
            </li>
          ))}
        </ul>
      )}
      {[v.drafts.ko, v.drafts.en]
        .filter((t) => t !== '')
        .map((t) => (
          <blockquote key={t} className="pp-quote">
            {t}{' '}
            <button
              type="button"
              className="btn xs ghost"
              onClick={() => void copyText(t).then((ok) => toast(ok ? '복사했습니다.' : '복사하지 못했습니다.', ok ? 'ok' : 'err'))}
            >
              복사
            </button>
          </blockquote>
        ))}
      <p className="tm-note">초안입니다. 투고처의 AI 규정에 맞게 고치고, 대괄호로 남긴 부분은 사실대로 적어 주세요.</p>
    </>
  );
}
