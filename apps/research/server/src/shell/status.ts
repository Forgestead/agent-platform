import type { Job as JobRow } from '@forgestead/agent-core/jobs/schema.ts';
import { buildStatus, latest, nextTurn, usageOf } from '@forgestead/contract/build.ts';
import type { Job, NextStep, Notice, Project, Status, Turn } from '@forgestead/contract/status.ts';

import type { TaskState } from '../api/harness.ts';
import { JOB_KINDS, type JobKind, jobKindLabel, STAGE_LABELS, STAGES } from '../api/research.ts';
import type { ProjectView } from '../api/views.ts';
import type { Services } from '../boot/services.ts';
import { hasGovernance } from '../harness/governance.ts';
import { setupWaiting, stepOf } from '../setup/setup-store.ts';

/** 화면에서 주고받는 대화는 끝나도 알리지 않는다. 에이전트의 역할 차례(`H_*`)는 작업의 끝으로 한 번만 알린다. */
const NOTICE_KINDS = JOB_KINDS.filter((k) => k !== 'CHAT' && k !== 'CHAT_RUN');
/**
 * 폰으로 보내는 작업의 끝. 나머지(논문 분석, 원문 검증, 현황 정리, 문헌 검색 등)는 PC 의 알림에만 남긴다. `COMPARE` 는 「선행연구 찾기」의 끝이다.
 */
const PHONE_DONE: readonly string[] = ['EXP_RUN', 'COMPARE'];
/** 폰으로 보내는 작업의 실패. 주장 후보와 기준 문서 초안의 실패는 차례(turns)로 간다. */
const PHONE_FAILED: readonly string[] = [...PHONE_DONE, 'EXP_PLAN'];
/** 끝난 연구 작업의 알림. 취소와 바뀐 것 없음은 알리지 않는다. */
const TASK_ENDS: Partial<Record<TaskState, Required<Pick<Notice, 'level' | 'push' | 'pushKind'>> & { readonly text: string }>> = {
  MERGED: { level: 'ok', text: '병합됨', push: '연구 작업 완료', pushKind: 'done' },
  CONCLUDED: { level: 'ok', text: '검증 통과', push: '연구 작업 완료', pushKind: 'done' },
  FAILED: { level: 'error', text: '실패', push: '연구 작업 실패', pushKind: 'done' },
  ESCALATED: { level: 'warn', text: '사람 판단 필요', push: '연구 작업 확인', pushKind: 'confirm' },
};

/** 통합 틀에 내는 상태. */
export function shellStatus(s: Services): Status {
  const turns: Turn[] = [];
  const jobs: Job[] = [];
  const notices: Notice[] = [];
  const projects: Project[] = [];
  const names = new Map<number, string>();
  for (const p of s.projects.list().filter((x) => x.closed === null)) {
    names.set(p.id, p.name);
    const before = turns.length;
    const planning = s.jobs.planningCheck(p.id);
    for (const e of s.experiments.list(p.id).filter((x) => x.status === 'PLANNED' && !planning(x))) {
      turns.push({
        // 다시 계획하면 다른 작업이 남긴 새 계획이라 새 차례로 본다
        id: `experiment-${e.id}-${e.jobId ?? 0}`,
        title: `실험 ${String(e.no).padStart(2, '0')}: ${e.title}`,
        href: `/experiments?project=${p.id}&id=${e.id}`,
        at: e.createdAt.toISOString(),
        ask: '실험 계획 승인',
        place: p.name,
      });
    }
    const home = `/?project=${p.id}`;
    const setup = s.setup.find(p.id);
    if (setup !== null && setupWaiting(setup)) {
      const step = stepOf(setup);
      turns.push({
        id: `setup-${p.id}-${step}-${setup.updatedAt.getTime()}`,
        title: setup.error === null ? (step === 'CLAIM' ? '핵심 주장 선택' : '기준 문서 확인') : '새 연구 시작하기',
        href: `/start?project=${p.id}`,
        at: setup.updatedAt.toISOString(),
        ask: setup.error === null ? '연구 방향 결정' : '작업 실패',
        place: p.name,
      });
    }
    for (const a of s.harnessStore.approvals(p.id).filter((x) => x.state === 'PENDING')) {
      const id = `approval-${a.id}`;
      turns.push({ id, title: a.title, href: `${home}&decide=${id}`, at: a.createdAt.toISOString(), ask: '연구 결정', place: p.name });
    }
    // 방향 점검이 남긴 질문. 다시 점검하면 새 질문이라 새 차례로 본다
    const check = s.projects.get(p.id).claimCheck;
    for (const a of check?.asks?.filter((x) => x.answer === null) ?? []) {
      turns.push({
        id: `ask-${p.id}-${a.id}`,
        title: a.question,
        href: `${home}&decide=${encodeURIComponent(`ask-${a.id}`)}`,
        at: new Date(check!.checkedAt).toISOString(),
        ask: '연구 결정',
        place: p.name,
      });
    }
    const submit = s.submission.shell(p.id);
    for (const { venue, form } of submit.ready) {
      turns.push({
        id: `submit-${venue.id}-${form.versionId}`,
        title: venue.deadline === null ? venue.name : `${venue.name} (마감 ${venue.deadline})`,
        href: `${home}&view=submit`,
        at: (form.endedAt ?? form.createdAt).toISOString(),
        ask: '논문 제출',
        place: p.name,
      });
    }
    for (const { row, venue, waiting, at } of s.rebuttal.shell(p.id)) {
      turns.push({
        id: `reply-${row.id}-${at.getTime()}`,
        title: `${venue} 심사 답변 ${waiting}개`,
        href: `${home}&view=submit`,
        at: at.toISOString(),
        ask: '답변 확인',
        place: p.name,
      });
    }
    for (const { venue, days, left } of submit.due) {
      const at = new Date(`${venue.deadline}T00:00:00`);
      at.setDate(at.getDate() - days);
      notices.push({
        // 마감이 바뀌면 다시 알린다
        id: `deadline-${venue.id}-${venue.deadline}-${days}`,
        title: left === 0 ? `${venue.name} 투고 마감일입니다` : `${venue.name} 투고 마감 ${left}일 전입니다`,
        href: `${home}&view=submit`,
        at: at.toISOString(),
        level: days <= 3 ? 'warn' : 'info',
        push: '투고 마감',
        pushKind: 'confirm',
      });
    }
    for (const r of s.harnessStore
      .activeRuns()
      .filter((x) => x.projectId === p.id && x.wait !== null && x.wait.kind !== 'agents' && x.wait.kind !== 'hours')) {
      turns.push({
        id: `run-wait-${r.id}-${r.wait?.kind}`,
        title: r.wait?.text ?? r.profile,
        href: `/experiments?project=${p.id}&run=${r.id}`,
        at: r.startedAt.toISOString(),
        ask: r.wait?.kind === 'offline' ? '실험 서버 연결' : '측정 준비',
        place: p.name,
      });
    }
    for (const t of s.harnessStore.tasks(p.id)) {
      const end = TASK_ENDS[t.state];
      if (end !== undefined) {
        notices.push({
          id: `task-${t.id}-${t.state}`,
          title: `${t.title} ${end.text}`,
          href: `${home}&task=${t.id}`,
          at: t.updatedAt.toISOString(),
          level: end.level,
          push: end.push,
          pushKind: end.pushKind,
        });
      }
    }
    projects.push(projectOf(s, p, turns.slice(before)));
  }
  const place = (projectId: number): string | null => names.get(projectId) ?? null;
  for (const j of s.jobs.active()) {
    const running = j.status === 'RUNNING';
    jobs.push({
      id: `job-${j.id}`,
      title: jobTitle(j),
      href: jobHref(j),
      at: ((running ? j.startedAt : null) ?? j.createdAt).toISOString(),
      state: running ? 'running' : 'queued',
      place: place(Number(j.scope)),
    });
  }
  for (const r of s.harnessStore.activeRuns()) {
    jobs.push({
      id: `run-${r.id}`,
      title: `실험 실행: ${r.profile}`,
      href: `/experiments?project=${r.projectId}&run=${r.id}`,
      at: r.startedAt.toISOString(),
      state: 'running',
      place: place(r.projectId),
      claude: false,
    });
  }
  const maintain = s.maintain.overview(1);
  if (maintain.enabled && maintain.runningThread !== null) {
    const row = maintain.threads.find((t) => t.id === maintain.runningThread);
    jobs.push({
      id: `maintain-${maintain.runningThread}`,
      title: row?.title ?? '플랫폼 관리',
      href: '/',
      at: new Date(row?.updatedAt ?? Date.now()).toISOString(),
      state: 'running',
      place: '플랫폼 관리',
    });
  }
  for (const j of s.jobs.list(null, { kinds: NOTICE_KINDS }).filter((x) => x.status === 'DONE' || x.status === 'FAILED')) {
    const done = j.status === 'DONE';
    // 자동 검색은 새 논문을 찾았거나 실패했을 때만 알린다
    // 「선행연구 찾기」가 잇따라 돌리는 분석은 하나씩 알리지 않는다. 끝의 비교가 알린다
    if (done && (j.input as { readonly quiet?: boolean }).quiet === true) {
      continue;
    }
    const isWatch = j.kind === 'SEARCH' && (j.input as { readonly since?: string }).since !== undefined;
    const found = isWatch ? s.watch.found(Number(j.scope), j.id) : 0;
    if (isWatch && done && found === 0) {
      continue;
    }
    notices.push({
      id: `job-${j.id}`,
      title: isWatch && done ? `새 논문 후보 ${found}편을 찾았습니다` : `${jobTitle(j)} ${done ? '완료' : '실패'}`,
      href: jobHref(j),
      at: (j.finishedAt ?? j.createdAt).toISOString(),
      level: done ? 'ok' : 'error',
      push: (done ? PHONE_DONE : PHONE_FAILED).includes(j.kind) ? (done ? '작업 완료' : '작업 실패') : null,
      pushKind: 'done',
    });
  }
  const queue = s.jobs.queue.status();
  const limited = queue.pausedUntil !== null;
  const plan = s.plan();
  return buildStatus({
    hold: s.pace.hold(),
    health: { state: limited ? 'limited' : 'ok', message: limited ? (queue.pauseReason ?? '사용량 한도로 쉬는 중입니다.') : null },
    turns,
    jobs,
    projects,
    notices,
    ...(plan === null ? {} : { usage: usageOf(plan) }),
  });
}

/** 홈에 보일 진행. 닫지 않은 연구만 부른다. */
function projectOf(s: Services, p: ProjectView, turns: readonly Turn[]): Project {
  const home = `/?project=${p.id}`;
  const loop = s.harness.loop.view(p.id);
  const last = s.jobs.list(p.id, { limit: 1 })[0];
  const running = s.jobs.active().find((j) => Number(j.scope) === p.id && j.status === 'RUNNING');
  const resting = loop.mode === 'ON' ? (loop.hold?.text ?? null) : null;
  const agent: NextStep | null = loop.mode === 'ON' && loop.next[0] !== undefined ? { text: loop.next[0], href: home, mine: false } : null;
  // 방향을 정하지 않은 연구는 거기서부터 시작한다
  const begin: NextStep | null =
    running === undefined && !p.missing && !hasGovernance(p.root)
      ? { text: '새 연구 시작하기', href: `/start?project=${p.id}`, mine: true }
      : null;
  return {
    id: `project-${p.id}`,
    title: p.name,
    href: home,
    at: latest(new Date(p.createdAt), last?.createdAt, last?.startedAt, last?.finishedAt),
    steps: STAGES.map((x) => STAGE_LABELS[x]),
    step: STAGES.indexOf(p.stage),
    now: running === undefined ? loop.current?.reason || resting : jobTitle(running),
    next: nextTurn(turns) ?? agent ?? begin,
    auto: loop.mode === 'ON' ? 'on' : loop.mode === 'PAUSED' ? 'paused' : 'off',
  };
}

/** 작업 제목은 「종류: 내용」 꼴이다. 내용이 종류와 같으면(「현황 정리: 현황 정리」) 한 번만 쓴다. */
function jobTitle(j: JobRow): string {
  const kind = jobKindLabel(j.kind);
  return j.title === `${kind}: ${kind}` ? kind : j.title;
}

/** 그 작업의 결과를 보는 화면. */
function jobHref(j: JobRow): string {
  const input = (j.input ?? {}) as { readonly referenceId?: unknown; readonly experimentId?: unknown; readonly taskId?: unknown };
  const at = (path: string, key?: string, id?: unknown): string =>
    `${path}?project=${j.scope}${key !== undefined && typeof id === 'number' ? `&${key}=${id}` : ''}`;
  switch (j.kind as JobKind | 'H_MANAGER' | 'H_WORK' | 'H_VERIFY' | 'H_AUDIT' | 'H_PAPER' | 'H_SUBMIT' | 'H_REPLY' | 'H_OBJECT') {
    case 'ANALYZE':
      return at('/literature', 'ref', input.referenceId);
    case 'COMPARE':
    case 'VERIFY':
      return `${at('/literature')}&tab=compare`;
    case 'SEARCH':
      return `${at('/literature')}&tab=search`;
    case 'CHAT':
    case 'CHAT_RUN':
      return at('/chat', 'job', j.id);
    case 'EXP_PLAN':
    case 'EXP_RUN':
    case 'EXP_VERIFY':
      return at('/experiments', 'id', input.experimentId);
    case 'CLAIMS':
    case 'DIRECTION':
    case 'H_OBJECT':
      return at('/start');
    case 'H_MANAGER':
      return at('/chat');
    case 'H_WORK':
    case 'H_VERIFY':
      return at('/', 'task', input.taskId);
    case 'H_PAPER':
      return `${at('/')}&view=paper`;
    case 'H_SUBMIT':
    case 'H_REPLY':
      return `${at('/')}&view=submit`;
    default:
      return at('/');
  }
}
