import { PROJECT_SCREEN_LABELS, type ProjectRoute, type ProjectScreen, VIDEO_STEP_LABELS } from './screens.ts';
import type { StageName } from './stage-data.ts';
import type { ProjectSummary } from './types.ts';
import { type StepState, videoSteps } from './video-steps.ts';

/**
 * 「기획부터 검토하며 만드는」 영상의 단계(프로젝트에 하나). 자료, 기획, 대본, (장면,) 제작은 프로젝트의 화면이고 공개 준비와 업로드는
 * 그 영상의 화면이다. 순수 함수이고 `web/test/flow.test.ts` 가 본다. 잠금과 그 이유는 서버가 정한 `ProjectSummary.locks` 를 쓴다.
 */

export type PlanScreen = Exclude<ProjectScreen, 'playlist'>;

export interface Step {
  readonly key: PlanScreen | 'publish' | 'upload';
  readonly label: string;
  readonly state: StepState;
  /** 상태를 적은 짧은 글(`v2 검토 대기`). */
  readonly note: string;
  /** 열 수 없으면 먼저 할 일. */
  readonly lock: string | null;
  /** 여는 화면. 영상이 아직 없는 공개 준비와 업로드는 제작이다. */
  readonly route: ProjectRoute;
}

const STAGE_OF = { plan: 'PLAN', script: 'SCRIPT', scenes: 'SCENES' } as const satisfies Partial<Record<ProjectScreen, StageName>>;
const KEYS = ['materials', 'plan', 'script', 'scenes', 'finish', 'publish', 'upload'] as const;

/** 기획부터 만드는 영상을 시작했다. */
export function planning(p: ProjectSummary): boolean {
  const working = p.activeJob?.kind === 'PLAN' || p.activeJob?.kind === 'SCRIPT' || p.activeJob?.kind === 'SCENES';
  return working || p.script !== null || p.openQuestions > 0 || Object.values(p.stages).some((s) => s !== null);
}

export function steps(p: ProjectSummary): readonly Step[] {
  let current = false;
  // 장면은 직접 촬영을 골랐을 때만 거친다
  return KEYS.filter((key) => key !== 'scenes' || p.production === 'SHOOT').map((key) => {
    const lock = lockOf(p, key);
    const [state, note] = lock === null ? stateOf(p, key) : (['locked', '잠김'] as const);
    const first = !current && state !== 'done';
    current ||= first;
    return {
      key,
      label: key === 'publish' || key === 'upload' ? VIDEO_STEP_LABELS[key] : PROJECT_SCREEN_LABELS[key],
      state: first && state === 'idle' ? 'cur' : state,
      note,
      lock,
      route: routeOf(p, key),
    };
  });
}

/** 이어서 할 단계: 할 일이 남은 첫 단계, 모두 끝났으면 마지막. 열 수 없는 단계로는 보내지 않는다. */
export function entryStep(p: ProjectSummary): Step {
  const list = steps(p);
  if (p.closed) {
    return list.find((s) => s.key === 'finish')!;
  }
  return list.find((s) => s.state !== 'done' && s.lock === null) ?? list.findLast((s) => s.lock === null)!;
}

/** 단계 아래에 늘 보이는 안내: 처음 막힌 단계와 먼저 할 일. 막힌 것이 없으면 null. */
export function lockNotice(list: readonly { readonly label: string; readonly lock: string | null }[]): string | null {
  const locked = list.find((s) => s.lock !== null);
  if (locked === undefined) {
    return null;
  }
  return locked.lock!.startsWith('「') ? locked.lock : `「${locked.label}」 단계는 ${locked.lock}`;
}

function routeOf(p: ProjectSummary, key: Step['key']): ProjectRoute {
  if (key !== 'publish' && key !== 'upload') {
    return { screen: key, projectId: p.id };
  }
  return p.script === null
    ? { screen: 'finish', projectId: p.id }
    : { screen: 'video', projectId: p.id, episodeId: p.script.id, step: key };
}

function lockOf(p: ProjectSummary, key: Step['key']): string | null {
  if (key === 'materials') {
    return null;
  }
  if (key !== 'publish' && key !== 'upload') {
    return p.locks[key];
  }
  // 업로드하지 않고 마친 영상의 업로드는 막힌 것이 아니라 하지 않기로 한 것이다
  if (p.closed) {
    return null;
  }
  return p.script === null ? '영상이 완성되면 열립니다.' : videoSteps(p.script).find((s) => s.step === key)!.lock;
}

function stateOf(p: ProjectSummary, key: Step['key']): readonly [StepState, string] {
  switch (key) {
    case 'materials':
      return materialsOf(p);
    case 'finish':
      return makingOf(p);
    case 'publish':
    case 'upload': {
      if (p.closed) {
        return ['done', '업로드 없이 완료'];
      }
      const s = videoSteps(p.script!).find((x) => x.step === key)!;
      return [s.state === 'cur' ? 'idle' : s.state, s.note];
    }
    default:
      return stageState(p, STAGE_OF[key]);
  }
}

function makingOf(p: ProjectSummary): readonly [StepState, string] {
  const v = p.script;
  if (p.closed) {
    return ['done', '완료'];
  }
  if (v === null) {
    return p.production === null ? ['wait', '방식 선택'] : ['idle', p.production === 'SHOOT' ? '완성 파일 필요' : '시작 전'];
  }
  // 승인한 대본으로 만들므로 이 영상의 대본 단계는 화면 구성이고, 제작에 든다
  const [, script, making] = videoSteps(v);
  const s = script!.state === 'done' ? making! : script!;
  if (s.state === 'idle' || s.state === 'cur' || s.state === 'locked') {
    return ['idle', p.production === 'SHOOT' ? '완성 파일 필요' : '시작 전'];
  }
  return s === script && s.state === 'run' ? ['run', '만드는 중'] : [s.state, s.state === 'done' ? '영상 완성' : s.note];
}

function materialsOf(p: ProjectSummary): readonly [StepState, string] {
  const m = p.materials;
  if (m.analyzing > 0) {
    return ['run', '분석 중'];
  }
  if (m.failed > 0) {
    return ['err', '분석 실패'];
  }
  return m.total + p.briefs > 0 ? ['done', `${m.total + p.briefs}개`] : ['idle', '업로드 필요'];
}

function stageState(p: ProjectSummary, stage: StageName): readonly [StepState, string] {
  const s = p.stages[stage];
  if (p.activeJob?.kind === stage) {
    return ['run', p.activeJob.status === 'RUNNING' ? '만드는 중' : '대기 중'];
  }
  if (stage === 'SCRIPT' && s?.status === 'DRAFT' && p.activeJob?.kind === 'CHECK') {
    return ['run', '내용 검증 중'];
  }
  switch (s?.status) {
    case undefined:
      return ['idle', '시작 전'];
    case 'APPROVED':
      return ['done', `v${s!.version} 승인`];
    case 'STALE':
      return ['err', '업데이트 필요'];
    default:
      return ['wait', '검토 대기'];
  }
}
