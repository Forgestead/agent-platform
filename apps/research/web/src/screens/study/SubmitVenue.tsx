import {
  CHECK_STATE_LABELS,
  type FormCheck,
  RULE_TOPIC_LABELS,
  type ScheduleStep,
  STEP_LABELS,
  SUBMISSION_RESULT_LABELS,
  type SubmissionBoard,
  type SubmissionView,
  VENUE_KIND_LABELS,
  type VenueView,
} from '@api/submission.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { ago } from '../../lib/format.ts';
import { NextDo } from '../../ui/NextDo.tsx';
import { reviewed } from './reviews.ts';
import { Reviews } from './Reviews.tsx';
import {
  CHECK_TONE,
  checksText,
  daysText,
  daysTone,
  dayText,
  elsewhere,
  lateText,
  RESULT_TONE,
  splitChecks,
  todayOf,
  venueStep,
  waiting,
} from './submit.ts';
import type { ChangeBoard } from './Submit.tsx';
import { ResultModal, SentModal, VenueModal } from './SubmitModals.tsx';

type Ask = 'edit' | 'sent' | SubmissionView;

/** 투고처 하나: 마감과 일정, 규정, 양식 점검, 투고 기록. */
export function VenueCard({
  projectId,
  v,
  b,
  locked,
  change,
}: {
  readonly projectId: number;
  readonly v: VenueView;
  readonly b: SubmissionBoard;
  readonly locked: boolean;
  readonly change: ChangeBoard;
}) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const today = todayOf(new Date());
  const reading = v.reading === 'RUNNING';
  const checking = v.report?.state === 'RUNNING';
  const version = b.versions[0];
  const late = lateText(v.schedule);
  const step = venueStep(v, b.versions);
  const settled = v.submissions[0] !== undefined && v.submissions[0].result !== 'REVISION' && v.submissions[0].result !== 'WITHDRAWN';
  const close = () => setAsk(null);
  const head = `sb-v-${v.id}`;
  return (
    <section className="card" aria-labelledby={head}>
      <h2 className="card-h sb-v" id={head}>
        <span className="sb-name">{v.name}</span>
        {v.kind === null ? null : <span className="hint">{VENUE_KIND_LABELS[v.kind]}</span>}
        {settled ? null : <span className={`badge ${daysTone(v.daysLeft)}`}>{daysText(v.daysLeft)}</span>}
        <span className="sp" />
        <button type="button" className="btn sm ghost" disabled={locked} onClick={() => setAsk('edit')}>
          수정
        </button>
        <button
          type="button"
          className="btn sm"
          disabled={locked || reading}
          onClick={() => void change(() => api.submission.read(projectId, v.id), '규정 확인을 요청했습니다.')}
        >
          {reading ? <span className="spin" aria-hidden="true" /> : null}
          {reading ? '규정 확인 중' : '규정 다시 확인'}
        </button>
      </h2>
      {step === null ? null : <NextDo text={step} />}
      <p className="tm-note">
        {v.deadline === null
          ? '공고에서 마감일을 찾지 못했습니다.'
          : `${dayText(v.deadline, today)} 마감${v.deadlineNote === '' ? '' : `(${v.deadlineNote})`}${v.deadlineFixed ? ', 직접 입력한 날짜' : ''}.`}
        {v.checkedAt === null ? '' : ` 규정은 ${ago(v.checkedAt)} 확인했습니다.`}
        {v.url === '' ? null : (
          <>
            {' '}
            <a href={v.url} target="_blank" rel="noreferrer">
              공고 열기
            </a>
          </>
        )}
      </p>
      {v.reading === 'FAILED' ? (
        <p className="form-err">규정을 확인하지 못했습니다. 주소가 열리지 않으면 「수정」에서 공고 내용을 붙여 넣어 주세요.</p>
      ) : null}
      {v.changes.length === 0 ? null : (
        <ul className="sd-gaps" aria-label="규정에서 바뀐 것">
          {v.changes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      )}
      {v.schedule.length === 0 || settled ? null : (
        <>
          <ol className="sb-steps" aria-label="마감까지의 일정">
            {v.schedule.map((s) => (
              <Step key={s.id} s={s} today={today} />
            ))}
          </ol>
          {late === null ? null : (
            <p className="tm-note">
              {late}.
              {b.trims.length === 0
                ? ''
                : ` 남은 기간이 부족하면 핵심 주장과 거리가 먼 작업을 줄일 수 있습니다: ${b.trims.map((t) => `${t.id} ${t.title}`).join(', ')}`}
            </p>
          )}
        </>
      )}

      <h3 className="sub-h">
        양식 점검
        <span className="sp" />
        <a className="btn xs ghost" href={appUrl(api.submission.checklistUrl(projectId, v.id))} download>
          점검표 다운로드
        </a>
        <button
          type="button"
          className="btn xs"
          disabled={locked || checking || v.checkedAt === null || version === undefined}
          onClick={() => void change(() => api.submission.form(projectId, v.id, version?.id ?? 0), '양식 점검을 요청했습니다.')}
        >
          {checking ? <span className="spin" aria-hidden="true" /> : null}
          {checking ? '점검 중' : '점검 시작'}
        </button>
      </h3>
      <Report v={v} b={b} />

      {v.rules.length + v.missing.length === 0 ? null : (
        <details className="fold">
          <summary>
            규정 {v.rules.length}개{v.missing.length === 0 ? '' : `, 찾지 못한 항목 ${v.missing.length}개`}
          </summary>
          <ul className="fold-body pp-list">
            {v.rules.map((r) => (
              <li key={`${r.topic}${r.text}`}>
                <span className="badge gray">{RULE_TOPIC_LABELS[r.topic]}</span>
                <div>
                  <p>{r.text}</p>
                  <blockquote className="pp-quote">
                    {r.quote}
                    <cite>
                      {r.url === '' ? (
                        '붙여 넣은 공고'
                      ) : (
                        <a href={r.url} target="_blank" rel="noreferrer">
                          원문
                        </a>
                      )}
                    </cite>
                  </blockquote>
                </div>
              </li>
            ))}
            {v.missing.map((m) => (
              <li key={m}>
                <span className="badge wait">확인 필요</span>
                <div>공고에서 찾지 못했습니다: {m}</div>
              </li>
            ))}
          </ul>
        </details>
      )}

      <h3 className="sub-h">
        투고 기록
        <span className="sp" />
        <button type="button" className="btn xs" disabled={locked || version === undefined || waiting(v)} onClick={() => setAsk('sent')}>
          제출 기록
        </button>
      </h3>
      {v.submissions.length === 0 ? (
        <p className="tm-note">투고 시스템에서 직접 제출한 뒤 「제출 기록」을 누르면 심사 결과까지 이어서 기록합니다.</p>
      ) : (
        <ul className="pp-vers sb-sent">
          {v.submissions.map((s) => (
            <li key={s.id}>
              <span className={`badge ${s.result === null ? 'run' : RESULT_TONE[s.result]}`}>
                {s.result === null ? '심사 중' : SUBMISSION_RESULT_LABELS[s.result]}
              </span>
              <span>
                투고본 {b.versions.find((x) => x.id === s.versionId)?.no ?? ''}, {dayText(s.on, today)} 제출
                {s.decidedOn === null ? '' : `, ${dayText(s.decidedOn, today)} 결과`}
                {s.note === '' ? null : <span className="hint"> {s.note}</span>}
              </span>
              <span className="sp" />
              <button type="button" className="btn xs ghost" disabled={locked} onClick={() => setAsk(s)}>
                {s.result === null ? '결과 입력' : '수정'}
              </button>
            </li>
          ))}
        </ul>
      )}

      {reviewed(v.submissions).map((s) =>
        s.id === v.submissions[0]?.id ? (
          <Reviews key={s.id} projectId={projectId} s={s} locked={locked} />
        ) : (
          <details key={s.id} className="fold">
            <summary>{dayText(s.on, today)} 제출본의 심사 의견</summary>
            <div className="fold-body">
              <Reviews projectId={projectId} s={s} locked={locked} />
            </div>
          </details>
        ),
      )}

      {ask === 'edit' ? (
        <VenueModal
          v={v}
          onClose={close}
          onSave={(input) => change(() => api.submission.update(projectId, v.id, input), '저장했습니다.')}
          onRemove={v.submissions.length > 0 ? null : () => change(() => api.submission.remove(projectId, v.id), '투고처를 삭제했습니다.')}
        />
      ) : null}
      {ask === 'sent' ? (
        <SentModal
          v={v}
          versions={b.versions}
          others={elsewhere(b, v.id)}
          today={today}
          onClose={close}
          onSave={(input) => change(() => api.submission.sent(projectId, v.id, input), '제출을 기록했습니다.')}
        />
      ) : null}
      {ask !== null && typeof ask === 'object' ? (
        <ResultModal
          s={ask}
          deadline={v.deadline}
          today={today}
          onClose={close}
          onSave={(input) => change(() => api.submission.decide(projectId, ask.id, input), '저장했습니다.')}
          onRemove={() => change(() => api.submission.removeSent(projectId, ask.id), '투고 기록을 삭제했습니다.')}
        />
      ) : null}
    </section>
  );
}

function Step({ s, today }: { readonly s: ScheduleStep; readonly today: string }) {
  const state = s.done ? 'done' : s.late ? 'late' : '';
  return (
    <li className={state}>
      <b>{STEP_LABELS[s.id]}</b>
      <span>{s.done ? '완료' : `${dayText(s.by, today)}까지${s.late ? ', 늦음' : ''}`}</span>
    </li>
  );
}

function Report({ v, b }: { readonly v: VenueView; readonly b: SubmissionBoard }) {
  const r = v.report;
  if (r === null || r.state === 'RUNNING') {
    return (
      <p className="tm-note">
        {r !== null
          ? '투고본의 분량, 초록, 그림을 재고 규정마다 맞는지 확인하고 있습니다.'
          : b.versions.length === 0
            ? '투고본을 확정하면 점검할 수 있습니다.'
            : '투고본의 분량, 초록, 그림을 재고 규정마다 맞는지 확인합니다.'}
      </p>
    );
  }
  if (r.state === 'FAILED') {
    return <p className="form-err">양식 점검을 끝내지 못했습니다. 다시 시작할 수 있습니다.</p>;
  }
  const { open, rest } = splitChecks(r.checks);
  const no = b.versions.find((x) => x.id === r.versionId)?.no;
  const old = r.versionId !== b.versions[0]?.id;
  return (
    <>
      <p className="tm-note">
        투고본 {no}, {ago(r.at)} 점검. {checksText(r.checks)}
        {old ? ' 그 뒤 새 투고본을 확정했습니다.' : r.outdated ? ' 그 뒤 규정이 바뀌었습니다.' : ''}
      </p>
      <Checks items={open} />
      {rest.length === 0 ? null : (
        <details className="fold">
          <summary>통과한 항목과 참고 {rest.length}개</summary>
          <div className="fold-body">
            <Checks items={rest} />
          </div>
        </details>
      )}
    </>
  );
}

function Checks({ items }: { readonly items: readonly FormCheck[] }) {
  return items.length === 0 ? null : (
    <ul className="pp-list">
      {items.map((c) => (
        <li key={`${c.by}${c.label}`}>
          <span className={`badge ${CHECK_TONE[c.state]}`}>{CHECK_STATE_LABELS[c.state]}</span>
          <div>
            <p>{c.label}</p>
            <div className="pp-note">{c.note}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}
