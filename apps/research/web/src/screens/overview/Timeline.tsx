import { jobKindLabel } from '@api/research.ts';
import type { TimelineItem } from '@api/views.ts';
import { appUrl } from '@forgestead/contract/base.ts';

import { ago, fullTime, span, stripKind } from '../../lib/format.ts';
import { useNow } from '../../lib/resource.ts';
import { navigate } from '../../lib/router.ts';
import { AppLink, Empty, JobBadge, RecordChips, recordHref } from '../../ui/bits.tsx';
import { Clock } from '../../ui/icons.tsx';

/** 작업 종류 -> 그 작업의 결과가 보이는 곳. */
function kindHref(kind: string, jobId: number): string {
  switch (kind) {
    case 'ANALYZE':
      return '/literature?tab=library';
    case 'COMPARE':
    case 'VERIFY':
      return '/literature?tab=compare';
    case 'SEARCH':
      return '/literature?tab=search';
    case 'CHAT':
    case 'CHAT_RUN':
      return `/chat?job=${jobId}`;
    case 'EXP_PLAN':
    case 'EXP_RUN':
      return '/experiments';
    case 'CLAIMS':
    case 'DIRECTION':
      return '/start';
    case 'H_MANAGER':
      return '/chat';
    default:
      return '/';
  }
}

/** 최근 활동 타임라인: 작업마다 한 줄(종류, 제목, 상태, 시각, 걸린 시간, 남긴 기록 칩). 실패 이유는 접어 둔다. */
export function TimelineCard({ timeline }: { readonly timeline: readonly TimelineItem[] }) {
  const running = timeline.some((t) => t.status === 'RUNNING');
  const now = useNow(running ? 1000 : 30_000);
  return (
    <section className="card" aria-labelledby="ov-tl-h">
      <h2 className="card-h" id="ov-tl-h">
        <span className="ic">
          <Clock size={14} />
        </span>
        최근 활동
        <span className="sub">작업마다 한 줄</span>
        <span className="sp" />
        <AppLink href="/?view=journal" className="btn sm">
          연구 일지
        </AppLink>
      </h2>
      {timeline.length === 0 ? (
        <Empty small title="아직 활동이 없습니다">
          <p>PDF 분석, 비교, 검색, 대화, 실험 같은 Claude 작업이 여기에 표시됩니다.</p>
        </Empty>
      ) : (
        <ol className="tline">
          {timeline.map((t) => {
            const label = jobKindLabel(t.kind);
            const href = kindHref(t.kind, t.id);
            return (
              <li key={t.id} className={`tl-row st-${t.status.toLowerCase()}`}>
                <span className="tl-dot" aria-hidden="true" />
                <div className="tl-main">
                  <div className="tl-top">
                    <span className="chip sm">{label}</span>
                    <a
                      className="tl-title"
                      href={appUrl(href)}
                      title={t.title}
                      onClick={(e) => {
                        if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
                          e.preventDefault();
                          navigate(href);
                        }
                      }}
                    >
                      {stripKind(t.title, label)}
                    </a>
                  </div>
                  <div className="tl-meta">
                    <JobBadge status={t.status} />
                    <span title={fullTime(t.createdAt)}>{ago(t.startedAt ?? t.createdAt, now)}</span>
                    {t.startedAt === null ? null : (
                      <span title="걸린 시간">
                        {t.status === 'RUNNING' ? `${span(t.startedAt, null, now)}째` : span(t.startedAt, t.finishedAt, now)}
                      </span>
                    )}
                    <RecordChips records={t.records} onPick={(tool) => navigate(recordHref(tool))} />
                  </div>
                  {(t.status === 'FAILED' || t.status === 'ABORTED') && t.error !== null ? (
                    <details className="fold tl-err">
                      <summary>{t.status === 'FAILED' ? '실패 이유' : '중단 이유'}</summary>
                      <div className="fold-body pre-wrap">{t.error}</div>
                    </details>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
