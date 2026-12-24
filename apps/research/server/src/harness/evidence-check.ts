import { createHash } from 'node:crypto';

import type { GovernanceEntry, GovernanceView, ReportIssue } from '../api/harness.ts';
import { confirmedCriteria, idList } from './goal.ts';
import { EVIDENCE } from './governance.ts';

/** 근거 행렬 항목의 검증. 「검증됨」은 문서의 글이 아니라 서버가 남긴 지문으로 안다. */

const VERIFIED = '검증됨';
const JUDGED = ['지지', '반박'];

/** 항목 내용의 지문. 「검증」 칸은 결과가 아니라 표시라 뺀다. 내용이 한 글자라도 바뀌면 달라진다. */
export function evidenceDigest(e: GovernanceEntry): string {
  const fields = Object.entries(e.fields)
    .filter(([k]) => k !== '검증')
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash('sha256')
    .update(JSON.stringify([e.id, e.title, fields]))
    .digest('hex')
    .slice(0, 32);
}

/** 새로 생겼거나 내용이 바뀐 항목. */
export function changedEvidence(before: readonly GovernanceEntry[], after: readonly GovernanceEntry[]): GovernanceEntry[] {
  const old = new Map(before.map((e) => [e.id, evidenceDigest(e)]));
  return after.filter((e) => old.get(e.id) !== evidenceDigest(e));
}

export interface EvidenceRules {
  readonly before: readonly GovernanceEntry[];
  readonly after: readonly GovernanceEntry[];
  readonly snap: GovernanceView;
  /** 탐색으로 돌린 실험의 결과 폴더. */
  readonly exploratoryDirs: readonly string[];
  /** 측정 실험의 결과 폴더와 돌린 PC. 어느 PC 인지 모르는 실행은 뺀다. */
  readonly measured: readonly { readonly dir: string; readonly machine: string }[];
  /** 플랫폼이 검증한 항목의 지문. */
  readonly verified: ReadonlySet<string>;
  /** 고칠 역할(보고서의 담당). */
  readonly owner: string;
}

/** 검증 에이전트를 부르기 전에 서버가 보는 규칙(R3, R4). 걸리면 작업자가 고친다. */
export function evidenceIssues(r: EvidenceRules): ReportIssue[] {
  const old = new Map(r.before.map((e) => [e.id, e]));
  const issues: ReportIssue[] = [];
  const add = (e: GovernanceEntry, type: string, observed: string, rule: string, reason: string, request: string) =>
    issues.push({ id: `S${issues.length + 1}`, file: EVIDENCE, location: e.id, type, observed, rule, reason, owner: r.owner, request });
  const changed = new Set(changedEvidence(r.before, r.after).map((e) => e.id));
  for (const e of r.after) {
    const wasVerified = (old.get(e.id)?.fields['검증'] ?? '').startsWith(VERIFIED);
    const saysVerified = (e.fields['검증'] ?? '').startsWith(VERIFIED);
    if (saysVerified && !r.verified.has(evidenceDigest(e)) && (!wasVerified || changed.has(e.id))) {
      add(
        e,
        '검증 표시',
        '에이전트가 「검증됨」을 적었거나, 검증된 항목의 내용을 바꾸고 표시를 그대로 두었다',
        'R4',
        '검증했다는 기록은 플랫폼만 남긴다',
        '「검증」 칸을 「미검증」으로 적는다. 검증을 통과하면 플랫폼이 기록한다',
      );
    }
    if (!changed.has(e.id) || !JUDGED.includes(e.fields['방향'] ?? '')) {
      continue;
    }
    const files = Object.values(e.fields).join('\n');
    const explored = r.exploratoryDirs.find((d) => files.includes(d));
    if (explored !== undefined) {
      add(
        e,
        '탐색 결과로 판정',
        `탐색으로 돌린 실험(${explored})의 결과로 「${e.fields['방향']}」를 적었다`,
        'R3',
        '탐색은 기준 없이 살펴본 것이라 여러 번 돌리면 우연히 좋은 결과가 나온다',
        '방향을 「미확정」으로 적거나, 판정 기준을 확정한 뒤 판정용으로 새로 돌린 결과를 쓴다',
      );
    }
    const machines = [...new Set(r.measured.filter((m) => files.includes(m.dir)).map((m) => m.machine))];
    if (machines.length > 1) {
      add(
        e,
        '다른 PC의 측정 비교',
        `서로 다른 PC에서 잰 결과(${machines.join(' / ')})를 묶어 「${e.fields['방향']}」를 적었다`,
        'R3',
        'PC가 다르면 값의 차이가 방법 때문인지 PC 때문인지 알 수 없다',
        '비교하는 방법을 모두 한 PC에서 다시 재거나, PC마다 따로 항목을 나눈다. 그 전에는 방향을 「미확정」으로 적는다',
      );
    }
    const open = e.fields['종류'] === '실측' ? idList(e.fields['주장']).filter((id) => confirmedCriteria(r.snap, id).length === 0) : [];
    if (open.length > 0) {
      add(
        e,
        '기준 없는 판정',
        `확정된 판정 기준이 없는 주장(${open.join(', ')})을 실측으로 「${e.fields['방향']}」라고 판정했다`,
        'R3',
        '결과를 본 뒤에 기준을 정하면 무엇이든 성공이 된다',
        '방향을 「미확정」으로 적고, 판정 기준이 필요하다고 제출 메모에 남긴다',
      );
    }
  }
  return issues;
}
