import { and, desc, gte, isNotNull, or } from 'drizzle-orm';

import type { AutomationReadiness, ReadinessCount } from '../api/settings.ts';
import type { Db } from '../db/open.ts';
import { issueSession } from '../db/schema.ts';
import { stackList } from '../skill/stacks.ts';
import { ABORTED } from './session.ts';
import { HUMAN_KINDS, readGate } from './stats.ts';

/**
 * 자동화 추천: 자동이었다면 묻지 않고 넘겼을 것을 사람이 실제로 그대로 넘겼는지 센다.
 * - 설계: 확인할 점이 없던 설계안(`design_check`)을 그대로 승인했는가
 * - 병합: 관찰 모드가 「자동이었다면 병합」으로 본 PR 을 그 커밋 그대로 병합했는가
 *
 * 최근 `NEEDED` 건이 모두 그대로면 추천한다. 한 건이라도 달랐으면 자동이 틀린 것을 올렸을 것이라 비율로 보지 않는다.
 */
const NEEDED = 10;
const DAYS = 180;
const SESSION_MAX = 1000;

interface Group {
  readonly projects: Set<string>;
  readonly design: boolean[];
  readonly merge: boolean[];
}

export function automationReadiness(db: Db, now: Date): AutomationReadiness {
  const rows = db
    .select({
      project: issueSession.projectPath,
      stacks: issueSession.stacks,
      state: issueSession.state,
      designCheck: issueSession.designCheck,
      mergeGate: issueSession.mergeGate,
      mergeKind: issueSession.mergeKind,
      headSha: issueSession.headSha,
    })
    .from(issueSession)
    .where(
      and(
        gte(issueSession.createdAt, new Date(now.getTime() - DAYS * 86_400_000)),
        or(isNotNull(issueSession.designCheck), isNotNull(issueSession.mergeGate)),
      ),
    )
    .orderBy(desc(issueSession.createdAt), desc(issueSession.id))
    .limit(SESSION_MAX)
    .all();

  const groups = new Map<string, Group>();
  for (const r of rows) {
    const design = designAsIs(r);
    const merge = mergedAsIs(r);
    if (design === null && merge === null) {
      continue;
    }
    const key = stackList(r.stacks).join(',');
    const g = groups.get(key) ?? { projects: new Set(), design: [], merge: [] };
    groups.set(key, g);
    g.projects.add(r.project);
    if (design !== null) {
      g.design.push(design);
    }
    if (merge !== null) {
      g.merge.push(merge);
    }
  }

  const views = [...groups].map(([key, g]) => ({
    stacks: stackList(key),
    projects: [...g.projects].sort(),
    design: count(g.design, key !== ''),
    merge: count(g.merge, key !== ''),
  }));
  return {
    needed: NEEDED,
    days: DAYS,
    groups: views,
    design: views.length > 0 && views.every((v) => v.design.ready),
    merge: views.length > 0 && views.every((v) => v.merge.ready),
  };
}

function count(newestFirst: readonly boolean[], known: boolean): ReadinessCount {
  const recent = newestFirst.slice(0, NEEDED);
  const asIs = recent.filter(Boolean).length;
  return { total: recent.length, asIs, ready: known && asIs === NEEDED };
}

type Row = Pick<typeof issueSession.$inferSelect, 'state' | 'designCheck' | 'mergeGate' | 'mergeKind' | 'headSha'>;

/** 아직 답하지 않았으면 null. 답하지 않고 중단한 것은 그대로 넘기지 않은 것이다. */
function designAsIs(r: Row): boolean | null {
  if (r.designCheck === 'clear') {
    return r.state === ABORTED ? false : null;
  }
  return r.designCheck === null ? null : r.designCheck === 'approved';
}

/** 사람이 아직 병합하거나 닫지 않았으면 null. */
function mergedAsIs(r: Row): boolean | null {
  const gate = readGate(r.mergeGate);
  if (gate === null || gate.mode !== 'observe' || !gate.firstWouldMerge) {
    return null;
  }
  if (r.mergeKind !== null && HUMAN_KINDS.has(r.mergeKind)) {
    return r.headSha === gate.firstHead;
  }
  // 병합 대기에서 피드백을 준 PR 은 끝나기 전에도 커밋이 달라진다
  return r.state === ABORTED || r.headSha !== gate.firstHead ? false : null;
}
