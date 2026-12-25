import type { CandidateKind, ProjectWatch, RunState, Unreadable, WatchOverview } from '@api/watch.ts';

import { ago, fmt } from '../../lib/format.ts';

/** 배포와 점검의 표시 규칙(그리지 않는 것만 — 시험이 본다). */

export const CANDIDATE_BADGE: Readonly<Record<CandidateKind, readonly [string, string]>> = {
  deploy: ['err', '배포'],
  ci: ['err', 'CI'],
  dependency: ['info', '의존성'],
  sent: ['info', '보낸 일'],
};

export interface Chip {
  readonly key: string;
  readonly cls: string;
  readonly text: string;
  readonly title: string;
  readonly url: string | null;
}

const STATE: Readonly<Record<RunState, readonly [string, string]>> = {
  ok: ['ok', '완료'],
  failed: ['err', '실패'],
  running: ['run', '진행 중'],
  off: ['gray', '내려감'],
};

/** 한 저장소의 상태: 릴리스, 환경마다의 배포, CI 하나로 묶은 것 */
export function chips(p: ProjectWatch): Chip[] {
  const out: Chip[] = [];
  if (p.release !== null) {
    const { tag, unreleased, url, at } = p.release;
    out.push({
      key: 'release',
      cls: 'gray',
      text: `릴리스 ${tag}${unreleased ? ` · 이후 커밋 ${unreleased}개` : ''}`,
      title: at === null ? '' : `릴리스한 시각 ${fmt(at)}`,
      url,
    });
  }
  for (const d of p.deployments) {
    const [cls, name] = STATE[d.state];
    out.push({
      key: `d-${d.environment}`,
      cls,
      text: `배포 ${d.environment} ${name}`,
      title: `${d.sha.slice(0, 7)} · ${fmt(d.at)}`,
      url: d.url,
    });
  }
  const failed = p.ci.filter((c) => c.state === 'failed');
  if (failed.length > 0) {
    const title = failed.map((c) => `${c.name} (${c.branch})`).join(', ');
    out.push({ key: 'ci', cls: 'err', text: `CI 실패 ${failed.length}개`, title, url: failed[0]!.url });
  } else if (p.ci.length > 0) {
    const running = p.ci.every((c) => c.state === 'running');
    out.push({
      key: 'ci',
      cls: running ? 'run' : 'ok',
      text: running ? 'CI 진행 중' : 'CI 통과',
      title: p.ci.map((c) => c.name).join(', '),
      url: null,
    });
  }
  if (out.length === 0 && p.checkedAt !== null) {
    out.push({ key: 'none', cls: 'gray', text: '릴리스, 배포, CI 기록 없음', title: '', url: null });
  }
  return out;
}

export function checkedLine(p: Pick<ProjectWatch, 'checkedAt' | 'error'>): string {
  return p.error !== null ? '확인 실패' : p.checkedAt === null ? '확인 전' : `${ago(p.checkedAt)} 확인`;
}

const PERMISSIONS: Readonly<Record<Unreadable, readonly [string, string]>> = {
  deployments: ['배포', 'Deployments'],
  actions: ['CI', 'Actions'],
  alerts: ['보안 알림', 'Dependabot alerts'],
};

/** 토큰 권한이 없어 보이지 않는 것의 안내. 없으면 빈 글 */
export function unreadableText(projects: readonly ProjectWatch[]): string {
  const missing = [...new Set(projects.flatMap((p) => p.unreadable))].map((u) => PERMISSIONS[u]);
  if (missing.length === 0) {
    return '';
  }
  return `${missing.map(([what]) => what).join(', ')} 정보를 불러오지 못했습니다. 토큰에 ${missing.map(([, name]) => name).join(', ')} 읽기 권한을 추가하면 보입니다.`;
}

/** 배포가 실패한 저장소인가(계획 줄의 표시) */
export function deployFailed(watch: WatchOverview | null, project: string): boolean {
  return watch?.projects.some((p) => p.project === project && p.deployments.some((d) => d.state === 'failed')) === true;
}
