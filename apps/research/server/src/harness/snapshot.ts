import type { GovernanceView } from '../api/harness.ts';
import { CHARTER, CRITERIA, EVIDENCE, EXPERIMENTS, parseEntries, parseProfiles, parseRegistry, RULES, SCOPE } from './governance.ts';

export type GovernanceSnapshot = GovernanceView;

/** 파일 하나를 읽는 함수(작업 폴더의 파일이나 `git show origin/main:<경로>`). 없으면 null. */
export type ReadFn = (path: string) => Promise<string | null>;

/** 기준 문서를 한 번에 읽는다. charter 가 없으면 `present: false`(하네스를 쓸 수 없는 폴더). */
export async function readSnapshot(read: ReadFn): Promise<GovernanceSnapshot> {
  const [charter, evidence, scope, criteria, rules, experiments] = await Promise.all(
    [CHARTER, EVIDENCE, SCOPE, CRITERIA, RULES, EXPERIMENTS].map((p) => read(p)),
  );
  let profiles: { id: string; label: string }[] = [];
  try {
    profiles =
      experiments === null || experiments === undefined ? [] : parseProfiles(experiments).map((p) => ({ id: p.id, label: p.label }));
  } catch {
    profiles = [];
  }
  return {
    present: charter !== null && charter !== undefined,
    charter: parseEntries(charter ?? ''),
    evidence: parseEntries(evidence ?? ''),
    scope: parseEntries(scope ?? ''),
    criteria: parseEntries(criteria ?? ''),
    rules: parseRegistry(rules ?? ''),
    profiles,
  };
}

/** 기준 문서에 있는 ID(하위 주장, 범위 항목 등). `assign_task` 의 claims 를 확인한다(R1). */
export function knownIds(snap: GovernanceSnapshot): Set<string> {
  return new Set([...snap.charter, ...snap.scope, ...snap.evidence, ...snap.criteria].map((e) => e.id));
}
