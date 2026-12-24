import { type FlowName, FLOWS, type ProjectScreen } from '@api/screens.ts';
import type { StageName } from '@api/stage-data.ts';
import { PROJECT_SCREEN_LABELS } from '@api/screens.ts';
import type { ProjectSummary } from '@api/types.ts';

/**
 * 프로젝트의 단계 표시(보드 카드와 프로젝트 화면, 순수 함수, `test/flow.test.ts`). 상태는 늘 글로도 적는다(색만으로 알리지 않는다).
 * 잠금과 그 이유는 서버가 정한 `ProjectSummary.locks` 를 그대로 쓴다.
 */

/** 완료, 사람이 볼 차례, 실행 중, 문제, 지금 할 일, 아직 못 엶, 열렸지만 할 일 없음. */
export type StepState = 'done' | 'wait' | 'run' | 'err' | 'cur' | 'locked' | 'idle';

export interface Step {
  readonly screen: ProjectScreen;
  readonly label: string;
  readonly state: StepState;
  /** 상태를 적은 짧은 글(`v2 검토 대기`, `2/5편`). */
  readonly note: string;
  /** 열 수 없으면 먼저 할 일. */
  readonly lock: string | null;
}

export const FLOW_LABELS: Readonly<Record<FlowName, string>> = { video: '직접 촬영', lecture: '강의 영상' };

const STAGE_OF: Readonly<Partial<Record<ProjectScreen, StageName>>> = { plan: 'PLAN', script: 'SCRIPT', scenes: 'SCENES' };

function hasFlow(p: ProjectSummary, flow: FlowName): boolean {
  return flow === 'lecture' ? p.lecture.episodes > 0 : Object.values(p.stages).some((s) => s !== null);
}

/** 프로젝트를 열 때의 흐름: 분류가 강의면 강의 영상. 다른 흐름에만 만든 것이 있으면 그 흐름이다. */
export function entryFlow(p: ProjectSummary): FlowName {
  const main: FlowName = p.category === 'LECTURE' ? 'lecture' : 'video';
  const other: FlowName = main === 'lecture' ? 'video' : 'lecture';
  return !hasFlow(p, main) && hasFlow(p, other) ? other : main;
}

/** 지금 화면의 흐름. 자료는 두 흐름이 함께 쓰므로 여는 흐름을 따른다. */
export function flowOf(p: ProjectSummary, screen: ProjectScreen): FlowName {
  if (screen === 'materials') {
    return entryFlow(p);
  }
  return (FLOWS.lecture as readonly ProjectScreen[]).includes(screen) ? 'lecture' : 'video';
}

/**
 * 고를 수 있는 흐름. 보통은 하나뿐이라 고르는 단추를 보이지 않는다. 두 흐름에 모두 만든 것이 있거나, 분류와 다른 흐름을 보고
 * 있거나, 분류와 다른 흐름에만 만든 것이 있으면 둘 다 보여 만들어 둔 것을 찾을 수 있게 한다.
 */
export function flowChoices(p: ProjectSummary, screen: ProjectScreen): readonly FlowName[] {
  const main: FlowName = p.category === 'LECTURE' ? 'lecture' : 'video';
  const other: FlowName = main === 'lecture' ? 'video' : 'lecture';
  return hasFlow(p, other) || flowOf(p, screen) === other ? [main, other] : [main];
}

export function steps(p: ProjectSummary, flow: FlowName): readonly Step[] {
  let current = false;
  return FLOWS[flow].map((screen) => {
    const lock = screen === 'materials' ? null : p.locks[screen];
    const [state, note] = lock === null ? stateOf(p, flow, screen) : (['locked', '잠김'] as const);
    // 할 일이 남은 첫 단계가 「지금」이다
    const first = !current && state !== 'done';
    current ||= first;
    const now = first && state === 'idle';
    return { screen, label: PROJECT_SCREEN_LABELS[screen], state: now ? 'cur' : state, note, lock };
  });
}

/** 프로젝트를 열면 가는 단계: 할 일이 남은 첫 단계, 모두 끝났으면 마지막. 열 수 없는 단계로는 보내지 않는다. */
export function entryScreen(p: ProjectSummary, flow: FlowName = entryFlow(p)): ProjectScreen {
  const list = steps(p, flow);
  const open = list.filter((s) => s.lock === null);
  return (list.find((s) => s.state !== 'done' && s.lock === null) ?? open.at(-1)!).screen;
}

/** 단계 아래에 늘 보이는 안내: 처음 막힌 단계와 먼저 할 일. 막힌 것이 없으면 null. */
export function lockNotice(list: readonly Step[]): string | null {
  const locked = list.find((s) => s.lock !== null);
  return locked === undefined ? null : `「${locked.label}」 단계는 ${locked.lock}`;
}

function stateOf(p: ProjectSummary, flow: FlowName, screen: ProjectScreen): readonly [StepState, string] {
  const running = (...kinds: string[]) => p.activeJob !== null && kinds.includes(p.activeJob.kind);
  const l = p.lecture;
  switch (screen) {
    case 'materials':
      return materialsOf(p, flow);
    case 'topics':
      return running('TOPICS')
        ? ['run', '나누는 중']
        : l.topicsWaiting
          ? ['wait', '승인 대기']
          : l.episodes > 0
            ? ['done', `${l.episodes}편`]
            : ['idle', '시작 전'];
    case 'lecture': {
      const count = `${l.videos}/${l.episodes}편`;
      return running('EPISODE', 'RENDER')
        ? ['run', `${count} 만드는 중`]
        : l.failed > 0
          ? ['err', `실패 ${l.failed}편`]
          : l.scriptsWaiting > 0
            ? ['wait', `승인 대기 ${l.scriptsWaiting}편`]
            : [l.videos === l.episodes ? 'done' : 'idle', `${count} 완성`];
    }
    case 'upload': {
      const hidden = l.uploaded - l.published;
      return running('UPLOAD')
        ? ['run', '업로드 중']
        : l.uploadFailed > 0
          ? ['err', `실패 ${l.uploadFailed}편`]
          : l.uploaded === l.episodes && hidden > 0
            ? ['wait', `공개 전 ${hidden}편`]
            : [l.uploaded === l.episodes ? 'done' : 'idle', `${l.uploaded}/${l.episodes}편`];
    }
    case 'finish':
      return ['done', '완료'];
    default:
      return stageState(p, STAGE_OF[screen]!);
  }
}

function materialsOf(p: ProjectSummary, flow: FlowName): readonly [StepState, string] {
  const m = p.materials;
  if (m.analyzing > 0) {
    return ['run', '분석 중'];
  }
  if (m.failed > 0) {
    return ['err', '분석 실패'];
  }
  // 강의 영상은 정리 노트(설명)로 만든다. 자료만 있으면 아직 시작할 수 없다
  const ready = flow === 'lecture' ? p.briefs > 0 || p.lecture.episodes > 0 : m.total + p.briefs > 0;
  return ready ? ['done', `${m.total + p.briefs}개`] : ['idle', flow === 'lecture' ? '노트 필요' : '업로드 필요'];
}

function stageState(p: ProjectSummary, stage: StageName): readonly [StepState, string] {
  const s = p.stages[stage];
  if (p.activeJob?.kind === stage) {
    return ['run', p.activeJob.status === 'RUNNING' ? '만드는 중' : '대기 중'];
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
