import type { Job as JobRow } from '@forgestead/agent-core/jobs/schema.ts';
import { buildStatus, latest, nextTurn, usageOf } from '@forgestead/contract/build.ts';
import type { Job, Notice, Project, Status, Turn } from '@forgestead/contract/status.ts';

import { entryFlow, entryScreen, steps } from '../api/flow.ts';
import { EPISODE_BUSY } from '../api/lecture.ts';
import { reviewWaits } from '../api/review.ts';
import { LECTURE_JOB_SCREENS, type ProjectScreen, screenPath } from '../api/screens.ts';
import { JOB_KIND_LABELS, STAGE_LABELS, type StageName, STAGES } from '../api/stage-data.ts';
import type { ProjectSummary } from '../api/types.ts';
import type { Services } from '../boot/services.ts';
import type { ProjectRow } from '../db/schema.ts';
import { usesClaude } from '../jobs/pace.ts';
import { stageOf } from '../jobs/views.ts';
import type { EpisodeJobInput } from '../lecture/episode-service.ts';
import { needsLook } from '../project/progress.ts';

export const STAGE_SCREENS: Readonly<Record<StageName, ProjectScreen>> = { PLAN: 'plan', SCRIPT: 'script', SCENES: 'scenes' };

/** 예약한 시각이 지나고 이만큼은 공개를 확인하는 중으로 본다. */
const SCHEDULE_GRACE_MS = 60 * 60_000;

/** 통합 틀에 내는 상태. */
export function shellStatus(s: Services): Status {
  const projects = s.projects.list();
  const names = new Map(projects.map((p) => [String(p.id), p.name]));
  const active = s.jobs.list({ statuses: ['QUEUED', 'RUNNING'] });
  const jobs = active.map((j): Job => {
    const running = j.status === 'RUNNING';
    return {
      id: `job-${j.id}`,
      title: j.title,
      href: jobHref(s, j),
      at: ((running ? j.startedAt : null) ?? j.createdAt).toISOString(),
      state: running ? 'running' : 'queued',
      place: names.get(j.scope) ?? null,
      ...(usesClaude(j.kind) ? {} : { claude: false }),
    };
  });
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
  const turns = projects.map((p) => [...stageTurns(s, p.id, p.name), ...productionTurn(s, p), ...episodeTurns(s, s.projects.get(p.id))]);
  const queue = s.queue.status();
  const paused = queue.pausedUntil === null ? undefined : queue;
  const plan = s.plan();
  return buildStatus({
    hold: s.pace.hold(),
    health: {
      state: paused === undefined ? 'ok' : 'limited',
      message: paused === undefined ? null : (paused.pauseReason ?? '사용량 한도로 쉬는 중입니다.'),
    },
    turns: turns.flat(),
    projects: projects.flatMap((p, i) => projectOf(s, p, turns[i]!)),
    jobs,
    notices: finished(s),
    ...(plan === null ? {} : { usage: usageOf(plan) }),
  });
}

/** 홈에 보일 진행. 모든 단계가 끝난 프로젝트는 내지 않는다. */
function projectOf(s: Services, p: ProjectSummary, turns: readonly Turn[]): Project[] {
  const flow = entryFlow(p);
  const list = steps(p, flow);
  if (list.every((x) => x.state === 'done')) {
    return [];
  }
  const screen = entryScreen(p, flow);
  const step = list.findIndex((x) => x.screen === screen);
  const at = list[step]!;
  const href = screenPath({ screen, projectId: p.id });
  const job = s.jobs.list({ scope: String(p.id), limit: 1 })[0];
  // 승인할 것이 없어도 사람이 시작하거나 고쳐야 다음으로 간다. 작업이 돌고 있으면 기다리면 된다
  const text = at.note === '시작 전' ? `${at.label} 시작` : `${at.label}: ${at.note}`;
  const start = p.activeJob === null ? { text, href, mine: true } : null;
  return [
    {
      id: `project-${p.id}`,
      title: p.name,
      href,
      at: latest(new Date(p.createdAt), job?.createdAt, job?.startedAt, job?.finishedAt),
      steps: list.map((x) => x.label),
      step,
      now: p.activeJob === null ? null : `${JOB_KIND_LABELS[p.activeJob.kind]} ${p.activeJob.status === 'RUNNING' ? '실행 중' : '대기 중'}`,
      next: nextTurn(turns) ?? start,
      auto: null,
    },
  ];
}

/** 승인을 기다리는 단계 판과 답할 질문. */
function stageTurns(s: Services, projectId: number, place: string): Turn[] {
  const turns: Turn[] = [];
  const href = (stage: StageName): string => screenPath({ screen: STAGE_SCREENS[stage], projectId });
  for (const stage of STAGES) {
    const version = s.stages.current(projectId, stage);
    // 내용 검증이 끝나면 결과와 함께 한 번에 묻는다
    const check = stage === 'SCRIPT' && version !== null ? s.checks.ofVersion(version.id) : null;
    if (version?.status === 'DRAFT' && check?.status !== 'RUNNING') {
      turns.push({
        id: `version-${version.id}`,
        title: `${place} ${STAGE_LABELS[stage]} v${version.version}`,
        href: href(stage),
        at: version.createdAt.toISOString(),
        ask: `${STAGE_LABELS[stage]} 승인${check?.status === 'FOUND' ? `(검증 지적 ${check.findings.length}개)` : ''}`,
        place,
      });
    }
  }
  for (const q of s.stages.questions(projectId).filter((x) => x.status === 'OPEN')) {
    turns.push({ id: `question-${q.id}`, title: q.text, href: href(q.stage), at: q.createdAt.toISOString(), ask: '질문 답하기', place });
  }
  return turns;
}

/** 대본을 승인했는데 제작 방식을 고르지 않았다. */
function productionTurn(s: Services, p: ProjectSummary): Turn[] {
  const script = s.stages.approved(p.id, 'SCRIPT');
  if (script === null || p.production !== null || p.closed || p.lecture.episodes > 0 || entryFlow(p) !== 'video') {
    return [];
  }
  const href = screenPath({ screen: 'finish', projectId: p.id });
  const at = script.createdAt.toISOString();
  return [{ id: `production-${script.id}`, title: `${p.name} 제작 방식`, href, at, ask: '제작 방식 선택', place: p.name }];
}

/** 영상에서 사람이 할 일. 저절로 넘어가게 둔 것은 뺀다. */
function episodeTurns(s: Services, p: ProjectRow): Turn[] {
  const episodes = s.episodes.list(p.id);
  const base = (screen: ProjectScreen) => ({ href: screenPath({ screen, projectId: p.id }), place: p.name });
  const split = episodes.filter((e) => e.source === 'NOTES');
  const first = split[0];
  const busy = episodes.some((e) => EPISODE_BUSY.has(e.status));
  if (first !== undefined && p.approveTopics && !busy && split.some((e) => e.status === 'PLANNED')) {
    // 주제를 다시 나누면 편이 새로 생겨 새 차례가 된다
    const title = `주제 ${split.length}편`;
    return [{ ...base('topics'), id: `topics-${first.id}`, title, at: first.createdAt.toISOString(), ask: '주제 승인' }];
  }
  return episodes.flatMap((e): Turn[] => {
    const title = e.source === 'SCRIPT' ? e.title : `${e.number}편: ${e.title}`;
    const at = e.createdAt.toISOString();
    const check = s.checks.ofEpisode(e.id);
    const review = s.reviews.ofEpisode(e.id);
    // 대본의 지적이 먼저다. 영상 검증은 대본의 검증이 끝난 뒤에 한다
    if (
      (e.status === 'WRITTEN' && !needsLook(check?.status ?? null) && reviewWaits(review?.status ?? null)) ||
      (e.status === 'RENDERED' && e.ownFile === null && reviewWaits(review?.status ?? null))
    ) {
      const screen = e.source === 'SCRIPT' ? 'finish' : 'lecture';
      return [{ ...base(screen), id: `review-${review!.id}`, title, at, ask: '영상 검증 결과 확인' }];
    }
    if (e.status === 'WRITTEN' && (p.approveScripts || needsLook(check?.status ?? null))) {
      return [
        {
          ...base(e.source === 'SCRIPT' ? 'finish' : 'lecture'),
          id: `script-${e.id}-${e.jobId ?? 0}`,
          title,
          at,
          ask: needsLook(check?.status ?? null) ? '검증 결과 확인' : e.source === 'SCRIPT' ? '화면 구성 승인' : '대본 승인',
        },
      ];
    }
    // 쇼츠를 만드는 중이면 끝난 뒤에 함께 묻는다
    if (e.status === 'RENDERED' && e.kit !== null && e.youtubeId === null && e.short?.state !== 'MAKING') {
      return [
        {
          ...base('publish'),
          id: `kit-${e.id}-${e.jobId ?? 0}`,
          title,
          at,
          ask: e.short?.video ? '썸네일, 제목, 쇼츠 확인' : '썸네일, 제목 확인',
        },
      ];
    }
    // 예약한 영상은 유튜브가 공개한다. 시각이 지났는데도 공개를 확인하지 못했으면 다시 묻는다
    const scheduled = e.publishAt !== null && Date.now() < e.publishAt.getTime() + SCHEDULE_GRACE_MS;
    if (e.status === 'UPLOADED' && (e.youtubePrivacy ?? 'private') === 'private' && !scheduled) {
      return [{ ...base('upload'), id: `publish-${e.id}`, title, at: (e.uploadedAt ?? e.createdAt).toISOString(), ask: '영상 공개 확인' }];
    }
    return [];
  });
}

/** 끝나면 승인 차례로 알리는 작업(완료를 따로 알리지 않는다). */
const QUIET_DONE: ReadonlySet<string> = new Set(['CHECK', 'REVIEW', 'PUBLISH', 'SHORT']);

/** 끝난 작업. 채팅의 답은 채팅에서 보고, 채팅이 고친 판은 승인 차례로 알린다. */
function finished(s: Services): Notice[] {
  return s.jobs
    .list({ statuses: ['DONE', 'FAILED'], limit: 200 })
    .filter((j) => j.kind !== 'CHAT')
    .map((j) => {
      const done = j.status === 'DONE';
      return {
        id: `job-${j.id}`,
        title: `${j.title} ${done ? '완료' : '실패'}`,
        href: jobHref(s, j),
        at: (j.finishedAt ?? j.createdAt).toISOString(),
        level: done ? 'ok' : 'error',
        // 판이 나온 것, 검증 결과, 공개 준비는 승인 차례로 알린다
        push: !done ? '작업 실패' : stageOf(j) === null && !QUIET_DONE.has(j.kind) ? '작업 완료' : null,
        pushKind: 'done',
      };
    });
}

/** 대본으로 만드는 영상(강의의 편이 아닌)의 작업인가. */
function scriptJob(s: Services, j: JobRow): boolean {
  const id = (j.input as Partial<EpisodeJobInput> | null)?.episodeId;
  return id !== undefined && s.episodes.scriptEpisode(Number(j.scope))?.id === id;
}

/** 그 작업의 결과를 보는 화면. */
function jobHref(s: Services, j: JobRow): string {
  const projectId = Number(j.scope);
  if (j.kind === 'IDEAS') {
    return screenPath({ screen: 'board' });
  }
  const stage = stageOf(j);
  if (stage !== null) {
    return screenPath({ screen: STAGE_SCREENS[stage], projectId });
  }
  const screen = LECTURE_JOB_SCREENS[j.kind] ?? 'materials';
  return screenPath({ screen: screen === 'lecture' && scriptJob(s, j) ? 'finish' : screen, projectId });
}
