import type { Job as JobRow } from '@forgestead/agent-core/jobs/schema.ts';
import { buildStatus, usageOf } from '@forgestead/contract/build.ts';
import type { Job, Notice, Status, Turn } from '@forgestead/contract/status.ts';

import { type ProjectScreen, screenPath } from '../api/screens.ts';
import { STAGE_LABELS, type StageName, STAGES } from '../api/stage-data.ts';
import type { Services } from '../boot/services.ts';
import type { ProjectRow } from '../db/schema.ts';
import { stageOf } from '../jobs/views.ts';

export const STAGE_SCREENS: Readonly<Record<StageName, ProjectScreen>> = { PLAN: 'plan', SCRIPT: 'script', SCENES: 'scenes' };
const LECTURE_KINDS: ReadonlySet<string> = new Set(['TOPICS', 'EPISODE', 'RENDER', 'UPLOAD']);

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
      href: jobHref(j),
      at: ((running ? j.startedAt : null) ?? j.createdAt).toISOString(),
      state: running ? 'running' : 'queued',
      place: names.get(j.scope) ?? null,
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
  const paused = [s.queue, s.chatQueue].map((q) => q.status()).find((q) => q.pausedUntil !== null);
  const plan = s.plan();
  return buildStatus({
    health: {
      state: paused === undefined ? 'ok' : 'limited',
      message: paused === undefined ? null : (paused.pauseReason ?? '사용량 한도로 쉬는 중입니다.'),
    },
    turns: projects.flatMap((p) => [...stageTurns(s, p.id, p.name), ...lectureTurns(s, s.projects.get(p.id))]),
    jobs,
    notices: finished(s),
    ...(plan === null ? {} : { usage: usageOf(plan) }),
  });
}

/** 승인을 기다리는 단계 판과 답할 질문. */
function stageTurns(s: Services, projectId: number, place: string): Turn[] {
  const turns: Turn[] = [];
  const href = (stage: StageName): string => screenPath({ screen: STAGE_SCREENS[stage], projectId });
  for (const stage of STAGES) {
    const version = s.stages.current(projectId, stage);
    if (version?.status === 'DRAFT') {
      turns.push({
        id: `version-${version.id}`,
        title: `${place} ${STAGE_LABELS[stage]} v${version.version}`,
        href: href(stage),
        at: version.createdAt.toISOString(),
        ask: `${STAGE_LABELS[stage]} 승인`,
        place,
      });
    }
  }
  for (const q of s.stages.questions(projectId).filter((x) => x.status === 'OPEN')) {
    turns.push({ id: `question-${q.id}`, title: q.text, href: href(q.stage), at: q.createdAt.toISOString(), ask: '질문 답하기', place });
  }
  return turns;
}

/** 강의에서 사람이 할 일. 저절로 넘어가게 둔 것은 뺀다. */
function lectureTurns(s: Services, p: ProjectRow): Turn[] {
  const episodes = p.category === 'LECTURE' ? s.episodes.list(p.id) : [];
  const base = { href: screenPath({ screen: 'lecture', projectId: p.id }), place: p.name };
  const first = episodes[0];
  const busy = episodes.some((e) => e.status === 'WRITING' || e.status === 'RENDERING' || e.status === 'UPLOADING');
  if (first !== undefined && p.approveTopics && !busy && episodes.some((e) => e.status === 'PLANNED')) {
    // 주제를 다시 나누면 편이 새로 생겨 새 차례가 된다
    const title = `주제 ${episodes.length}편`;
    return [{ ...base, id: `topics-${first.id}`, title, at: first.createdAt.toISOString(), ask: '주제 승인' }];
  }
  return episodes.flatMap((e): Turn[] => {
    const title = `${e.number}편: ${e.title}`;
    const at = e.createdAt.toISOString();
    if (e.status === 'WRITTEN' && p.approveScripts) {
      return [{ ...base, id: `script-${e.id}-${e.jobId ?? 0}`, title, at, ask: '대본 승인' }];
    }
    if (e.status === 'UPLOADED' && (e.youtubePrivacy ?? 'private') === 'private') {
      return [{ ...base, id: `publish-${e.id}`, title, at: (e.uploadedAt ?? e.createdAt).toISOString(), ask: '영상 공개 확인' }];
    }
    return [];
  });
}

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
        href: jobHref(j),
        at: (j.finishedAt ?? j.createdAt).toISOString(),
        level: done ? 'ok' : 'error',
        // 판이 나온 것은 승인 차례로 알린다
        push: !done ? '작업 실패' : stageOf(j) === null ? '작업 완료' : null,
        pushKind: 'done',
      };
    });
}

/** 그 작업의 결과를 보는 화면. */
function jobHref(j: JobRow): string {
  const projectId = Number(j.scope);
  const stage = stageOf(j);
  if (stage !== null) {
    return screenPath({ screen: STAGE_SCREENS[stage], projectId });
  }
  return screenPath({ screen: LECTURE_KINDS.has(j.kind) ? 'lecture' : 'materials', projectId });
}
