import {
  EXPERIMENT_STATUS_LABELS,
  type ExperimentStatus,
  RECORD_LABELS,
  REFERENCE_STATUS_LABELS,
  type ReferenceStatus,
  type Verdict,
  VERDICT_LABELS,
  type VerdictBy,
} from '@api/research.ts';
import type { JobStatus } from '@api/views.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { isLong, mdLite } from '@forgestead/ui/md-lite.ts';
import { type CSSProperties, type MouseEvent, type ReactNode, useState } from 'react';

import { navigate } from '../lib/router.ts';

/* ---------- 상태 배지(색 + 글, 색만으로 뜻을 전하지 않는다) ---------- */

const JOB_STATUS: Readonly<Record<JobStatus, { readonly cls: string; readonly label: string }>> = {
  QUEUED: { cls: 'gray', label: '대기 중' },
  RUNNING: { cls: 'run', label: '진행 중' },
  DONE: { cls: 'ok', label: '완료' },
  FAILED: { cls: 'err', label: '실패' },
  ABORTED: { cls: 'wait', label: '중단됨' },
};

export function jobStatusLabel(s: JobStatus): string {
  return JOB_STATUS[s].label;
}

export function JobBadge({ status }: { readonly status: JobStatus }) {
  const v = JOB_STATUS[status];
  return (
    <span className={`badge ${v.cls}`}>
      {status === 'RUNNING' ? <span className="spin" aria-hidden="true" /> : null}
      {v.label}
    </span>
  );
}

const REF_CLS: Readonly<Record<ReferenceStatus, string>> = { NEW: 'gray', ANALYZING: 'run', DONE: 'ok', FAILED: 'err', LINK_ONLY: 'info' };

export function ReferenceBadge({ status }: { readonly status: ReferenceStatus }) {
  return (
    <span className={`badge ${REF_CLS[status]}`}>
      {status === 'ANALYZING' ? <span className="spin" aria-hidden="true" /> : null}
      {REFERENCE_STATUS_LABELS[status]}
    </span>
  );
}

const EXP_CLS: Readonly<Record<ExperimentStatus, string>> = {
  PLANNED: 'wait',
  APPROVED: 'info',
  RUNNING: 'run',
  DONE: 'gray',
  FAILED: 'err',
  ABORTED: 'gray',
};

/** 직접 실행한 실험의 상태. 끝나도 검증을 거친 결과가 아니라서 「검증 통과」의 색을 쓰지 않는다. */
export function ExperimentBadge({ status }: { readonly status: ExperimentStatus }) {
  return (
    <span className={`badge ${EXP_CLS[status]}`}>
      {status === 'RUNNING' ? <span className="spin" aria-hidden="true" /> : null}
      {status === 'PLANNED' ? '승인 대기' : EXPERIMENT_STATUS_LABELS[status]}
    </span>
  );
}

const VERDICT_CLS: Readonly<Record<Verdict, string>> = { SUPPORTED: 'ok', REFUTED: 'err', INCONCLUSIVE: 'gray' };

/** 가설 판정 배지(실행 상태와 따로). 사람이 고친 판정은 제목에 적는다. */
export function VerdictBadge({ verdict, by }: { readonly verdict: Verdict; readonly by?: VerdictBy | null }) {
  return (
    <span className={`badge ${VERDICT_CLS[verdict]}`} title={by === 'USER' ? '가설 판정(직접 수정함)' : '가설 판정'}>
      {VERDICT_LABELS[verdict]}
    </span>
  );
}

/* ---------- 「이번에 남긴 기록」 칩 ---------- */

const RECORD_ORDER = Object.keys(RECORD_LABELS);

/** 기록 수(도구 이름 -> 수)를 칩 목록으로. 라벨 맵 순서대로, 모르는 도구는 뒤에 이름 그대로. */
export function recordItems(
  records: Readonly<Record<string, number>>,
): { readonly tool: string; readonly label: string; readonly count: number }[] {
  const tools = Object.keys(records).filter((t) => (records[t] ?? 0) > 0);
  tools.sort((a, b) => {
    const ia = RECORD_ORDER.indexOf(a);
    const ib = RECORD_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
  return tools.map((t) => ({ tool: t, label: RECORD_LABELS[t] ?? t, count: records[t] ?? 0 }));
}

/** 기록 칩 묶음. `onPick` 이 있으면 칩이 단추가 된다(그 기록이 보이는 곳으로). */
export function RecordChips({
  records,
  onPick,
  empty,
}: {
  readonly records: Readonly<Record<string, number>>;
  readonly onPick?: (tool: string) => void;
  readonly empty?: ReactNode;
}) {
  const items = recordItems(records);
  if (items.length === 0) {
    return empty === undefined ? null : <>{empty}</>;
  }
  return (
    <span className="chips rec-chips">
      {items.map((it) =>
        onPick === undefined ? (
          <span key={it.tool} className="chip sm accent">
            {it.label} {it.count}
          </span>
        ) : (
          <button
            key={it.tool}
            type="button"
            className="chip sm accent"
            onClick={() => onPick(it.tool)}
            title={`${it.label} 기록이 있는 곳으로`}
          >
            {it.label} {it.count}
          </button>
        ),
      )}
    </span>
  );
}

/** 기록 도구 -> 그 기록이 보이는 화면 주소. */
export function recordHref(tool: string): string {
  switch (tool) {
    case 'save_paper_analysis':
      return '/literature?tab=library';
    case 'save_comparison':
    case 'save_positioning':
    case 'save_verification':
      return '/literature?tab=compare';
    case 'add_candidate':
      return '/literature?tab=search';
    case 'propose_experiment':
    case 'record_experiment_result':
      return '/experiments';
    case 'record_decision':
    case 'record_finding':
      return '/?view=journal';
    case 'add_todo':
      return '/?show=todos';
    case 'propose_claims':
    case 'save_direction':
      return '/start';
    default:
      return '/';
  }
}

/* ---------- 긴 글 접기 ---------- */

/** `.clamp` 가 보이는 줄 수. */
export function clampStyle(lines: number): CSSProperties {
  return { '--lines': lines } as CSSProperties;
}

/** 긴 글은 몇 줄만 보이고 「더 보기」로 편다. `md` 면 간단한 마크다운으로 그린다. */
export function LongText({
  text,
  md = false,
  lines = 4,
  className = '',
}: {
  readonly text: string;
  readonly md?: boolean;
  readonly lines?: number;
  readonly className?: string;
}) {
  const [open, setOpen] = useState(false);
  const long = isLong(text, lines + 1, lines * 90);
  const style = !open && long ? ({ '--lines': lines } as CSSProperties) : undefined;
  return (
    <div className={className}>
      {md ? (
        <div className={`md${!open && long ? ' clamp' : ''}`} style={style} dangerouslySetInnerHTML={{ __html: mdLite(text) }} />
      ) : (
        <div className={`pre-wrap${!open && long ? ' clamp' : ''}`} style={style}>
          {text}
        </div>
      )}
      {long ? (
        <button type="button" className="more-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? '접기' : '더 보기'}
        </button>
      ) : null}
    </div>
  );
}

/* ---------- 빈 상태 ---------- */

export function Empty({
  icon,
  title,
  children,
  small = false,
}: {
  readonly icon?: ReactNode;
  readonly title: ReactNode;
  readonly children?: ReactNode;
  readonly small?: boolean;
}) {
  return (
    <div className={`empty${small ? ' sm' : ''}`}>
      {icon === undefined || small ? null : <div className="eic">{icon}</div>}
      <b>{title}</b>
      {children}
    </div>
  );
}

/** 읽는 중 자리 표시(줄 몇 개). */
export function Skeleton({ lines = 3 }: { readonly lines?: number }) {
  return (
    <div aria-busy="true" aria-label="불러오는 중">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="skel" style={{ width: `${92 - i * 14}%` }} />
      ))}
    </div>
  );
}

/* ---------- 앱 안 링크(문서를 다시 읽지 않고 탭을 옮긴다) ---------- */

export function AppLink({
  href,
  children,
  className,
  title,
  current = false,
}: {
  readonly href: string;
  readonly children: ReactNode;
  readonly className?: string;
  readonly title?: string;
  /** 지금 보고 있는 화면을 가리킨다. */
  readonly current?: boolean;
}) {
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    e.preventDefault();
    navigate(href);
  };
  return (
    <a href={appUrl(href)} className={className} title={title} aria-current={current ? 'page' : undefined} onClick={onClick}>
      {children}
    </a>
  );
}

/* ---------- 관련도 막대(1~5) ---------- */

/** 관련도 1~5 를 막대로(채움과 같은 계열의 옅은 바탕). 값 글은 글자색으로 옆에 둔다. */
export function Relevance({ value, compact = false }: { readonly value: number; readonly compact?: boolean }) {
  const v = Math.max(0, Math.min(5, Math.round(value)));
  return (
    <span
      className={`relv${compact ? ' compact' : ''}`}
      role="meter"
      aria-valuemin={1}
      aria-valuemax={5}
      aria-valuenow={v}
      aria-label={`관련도 ${v}/5`}
      title={`관련도 ${v}/5`}
    >
      {compact ? null : <span className="relv-l">관련도</span>}
      <span className="relv-track" aria-hidden="true">
        <span className="relv-fill" style={{ width: `${(v / 5) * 100}%` }} />
      </span>
      <span className="relv-v">{v}/5</span>
    </span>
  );
}
