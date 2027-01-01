import type { Job as JobRow } from '@forgestead/agent-core/jobs/schema.ts';
import { buildStatus, latest, nextTurn, usageOf } from '@forgestead/contract/build.ts';
import type { Job, Notice, Project, Status, Turn } from '@forgestead/contract/status.ts';

import { planning, steps } from '../api/flow.ts';
import { reviewWaits } from '../api/review.ts';
import { jobRoute, type ProjectScreen, screenPath, VIDEO_STEP_LABELS, VIDEO_STEPS, type VideoStep } from '../api/screens.ts';
import { JOB_KIND_LABELS, STAGE_LABELS, type StageName, STAGES } from '../api/stage-data.ts';
import type { PlaylistNext, ProjectSummary } from '../api/types.ts';
import { videoRoute } from '../api/video-steps.ts';
import type { Services } from '../boot/services.ts';
import type { EpisodeRow, ProjectRow } from '../db/schema.ts';
import { usesClaude } from '../jobs/pace.ts';
import { jobView } from '../jobs/views.ts';
import { videoTitle } from '../lecture/episode-view.ts';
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

/** 홈에 보일 진행: 재생목록에서 먼저 볼 영상 하나의 단계. 할 일이 없는 프로젝트는 내지 않는다. */
function projectOf(s: Services, p: ProjectSummary, turns: readonly Turn[]): Project[] {
  const { next } = p.lecture;
  const empty = p.lecture.episodes === 0 && !planning(p);
  if (next === null && !empty) {
    return [];
  }
  const href = screenPath(next?.route ?? { screen: 'playlist', projectId: p.id });
  const job = s.jobs.list({ scope: String(p.id), limit: 1 })[0];
  const [names, step] = stepsOf(s, p, next);
  // 승인할 것이 없어도 사람이 시작하거나 고쳐야 다음으로 간다. 작업이 돌고 있으면 기다리면 된다
  const start = p.activeJob === null ? { text: next?.text ?? '영상 추가', href, mine: true } : null;
  return [
    {
      id: `project-${p.id}`,
      title: p.name,
      href,
      at: latest(new Date(p.createdAt), job?.createdAt, job?.startedAt, job?.finishedAt),
      steps: names,
      step,
      now: p.activeJob === null ? null : `${JOB_KIND_LABELS[p.activeJob.kind]} ${p.activeJob.status === 'RUNNING' ? '실행 중' : '대기 중'}`,
      next: nextTurn(turns) ?? start,
      auto: null,
    },
  ];
}

/** 지금 할 일이 기획부터 만드는 영상의 것이면 그 단계, 아니면 영상 하나의 단계. */
function stepsOf(s: Services, p: ProjectSummary, next: PlaylistNext | null): [names: string[], step: number] {
  const route = next?.route;
  if (route !== undefined && (route.screen !== 'video' || route.episodeId === p.script?.id) && route.screen !== 'playlist') {
    const list = steps(p);
    const key = route.screen === 'video' ? route.step : route.screen;
    return [
      list.map((x) => x.label),
      Math.max(
        0,
        list.findIndex((x) => x.key === key),
      ),
    ];
  }
  const names = VIDEO_STEPS.map((x) => VIDEO_STEP_LABELS[x]);
  return [names, route?.screen === 'video' ? VIDEO_STEPS.indexOf(route.step) : 0];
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
  if (script === null || p.production !== null || p.closed || p.script !== null) {
    return [];
  }
  const href = screenPath({ screen: 'finish', projectId: p.id });
  const at = script.createdAt.toISOString();
  return [{ id: `production-${script.id}`, title: `${p.name} 제작 방식`, href, at, ask: '제작 방식 선택', place: p.name }];
}

/** 영상에서 사람이 할 일. 저절로 넘어가게 둔 것은 뺀다. */
function episodeTurns(s: Services, p: ProjectRow): Turn[] {
  const episodes = s.episodes.list(p.id);
  const base = (e: EpisodeRow, step: VideoStep) => ({ href: screenPath(videoRoute(p.id, e, step)), place: p.name });
  const groups = s.groups
    .list(p.id)
    .filter((g) => g.waiting)
    .flatMap((g): Turn[] => {
      const split = episodes.filter((e) => e.groupId === g.id);
      const first = split[0];
      // 다시 나누면 영상이 새로 생겨 새 차례가 된다
      return first === undefined
        ? []
        : [
            {
              id: `topics-${first.id}`,
              title: `${g.name}: 영상 ${split.length}개`,
              href: screenPath({ screen: 'playlist', projectId: p.id }),
              place: p.name,
              at: first.createdAt.toISOString(),
              ask: '만들 영상 선택',
            },
          ];
    });
  const videos = episodes.flatMap((e): Turn[] => {
    const title = videoTitle(e);
    const at = e.createdAt.toISOString();
    const check = s.checks.ofEpisode(e.id);
    const review = s.reviews.ofEpisode(e.id);
    // 대본의 지적이 먼저다. 영상 검증은 대본의 검증이 끝난 뒤에 한다
    if (
      (e.status === 'WRITTEN' && !needsLook(check?.status ?? null) && reviewWaits(review?.status ?? null)) ||
      (e.status === 'RENDERED' && e.ownFile === null && reviewWaits(review?.status ?? null))
    ) {
      return [{ ...base(e, 'making'), id: `review-${review!.id}`, title, at, ask: '영상 검증 결과 확인' }];
    }
    if (e.status === 'WRITTEN' && (p.approveScripts || needsLook(check?.status ?? null))) {
      return [
        {
          ...base(e, 'script'),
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
          ...base(e, 'publish'),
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
      return [
        { ...base(e, 'upload'), id: `publish-${e.id}`, title, at: (e.uploadedAt ?? e.createdAt).toISOString(), ask: '영상 공개 확인' },
      ];
    }
    return [];
  });
  return [...groups, ...videos];
}

/** 완료를 폰으로 보내는 작업. 판, 대본, 검증, 공개 준비는 승인 차례로 알리고 나머지 중간 단계는 PC 의 알림에만 남긴다. */
const PHONE_DONE: ReadonlySet<string> = new Set(['RENDER', 'UPLOAD']);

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
        push: !done ? '작업 실패' : PHONE_DONE.has(j.kind) ? '작업 완료' : null,
        pushKind: 'done',
      };
    });
}

/** 그 작업의 결과를 보는 화면. */
function jobHref(s: Services, j: JobRow): string {
  const view = jobView(j);
  const route = jobRoute(view);
  const script = s.episodes.scriptEpisode(view.projectId);
  return screenPath(route.screen === 'video' && script?.id === route.episodeId ? videoRoute(route.projectId, script, route.step) : route);
}
