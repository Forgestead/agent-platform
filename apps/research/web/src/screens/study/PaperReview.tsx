import { RECOMMENDATION_LABELS, type ReviewView, SEVERITIES, type Severity, SEVERITY_LABELS } from '@api/paper.ts';

import { ago } from '../../lib/format.ts';

const TONE: Readonly<Record<Severity, string>> = { critical: 'err', major: 'wait', minor: 'gray' };

/** 모의 심사: 연구 기록을 모르는 에이전트가 원고 파일만 읽고 쓴 심사평. */
export function ReviewCard({
  v,
  locked,
  onStart,
}: {
  readonly v: ReviewView | null;
  readonly locked: boolean;
  readonly onStart: () => void;
}) {
  const running = v?.state === 'RUNNING';
  const r = v?.result ?? null;
  return (
    <section className="card" aria-labelledby="pp-r-h">
      <h2 className="card-h" id="pp-r-h">
        모의 심사
        <span className="sp" />
        <button type="button" className="btn sm" disabled={locked || running} onClick={onStart}>
          {running ? <span className="spin" aria-hidden="true" /> : null}
          {running ? '심사 중' : r === null ? '심사 시작' : '다시 심사'}
        </button>
      </h2>
      <p className="tm-note">
        연구 기록을 모르는 에이전트가 원고 파일만 읽고 심사합니다. 실제 심사 결과를 예측하지는 않습니다.
        {v === null || running ? '' : ` 마지막 심사 ${ago(v.endedAt ?? v.at)}${v.current ? '' : ', 그 뒤 원고가 바뀌었습니다'}.`}
      </p>
      {v?.state === 'FAILED' ? <p className="form-err">심사를 끝내지 못했습니다. 다시 시작할 수 있습니다.</p> : null}
      {r === null ? null : (
        <>
          <p className="pp-rec">
            <b>{RECOMMENDATION_LABELS[r.recommendation]}</b> {r.summary}
          </p>
          <ul className="pp-list">
            {SEVERITIES.flatMap((level) => r.points.filter((p) => p.severity === level)).map((p) => (
              <li key={`${p.where}${p.point}`}>
                <span className={`badge ${TONE[p.severity]}`}>{SEVERITY_LABELS[p.severity]}</span>
                <div>
                  <p>{p.point}</p>
                  <div className="hint">{p.where}</div>
                  <div className="pp-note">수정 제안: {p.suggestion}</div>
                </div>
              </li>
            ))}
          </ul>
          <Notes title="심사자의 질문" items={r.questions} />
          <Notes title="좋은 점" items={r.strengths} />
        </>
      )}
    </section>
  );
}

function Notes({ title, items }: { readonly title: string; readonly items: readonly string[] }) {
  return items.length === 0 ? null : (
    <details className="fold">
      <summary>
        {title} {items.length}개
      </summary>
      <ul className="fold-body pp-notes">
        {items.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </details>
  );
}
