/** 배포와 점검, 이슈 후보 API 의 모양. 서버(`http/watch-routes.ts`)와 화면이 함께 쓴다. */

/** `off`: 내려갔거나 다른 배포로 바뀌었다 */
export type RunState = 'ok' | 'failed' | 'running' | 'off';

export interface ReleaseView {
  readonly tag: string;
  readonly url: string;
  readonly at: string | null;
  /** 이 릴리스 뒤 개발 브랜치에 쌓인 커밋 수. 모르면 null */
  readonly unreleased: number | null;
}

export interface DeploymentView {
  readonly environment: string;
  readonly state: RunState;
  readonly url: string | null;
  readonly sha: string;
  readonly at: string;
}

/** 브랜치(또는 릴리스 태그)에서 마지막으로 끝난 워크플로 실행 */
export interface CiView {
  readonly name: string;
  readonly branch: string;
  readonly state: RunState;
  readonly url: string;
  readonly at: string;
}

/** 토큰 권한이 없어 읽지 못한 것 */
export type Unreadable = 'actions' | 'deployments' | 'alerts';

export interface ProjectWatch {
  readonly project: string;
  /** 마지막으로 확인한 시각. 아직이면 null */
  readonly checkedAt: string | null;
  /** 마지막 확인이 실패한 이유. 앞에서 읽은 값은 그대로 둔다 */
  readonly error: string | null;
  readonly release: ReleaseView | null;
  readonly deployments: readonly DeploymentView[];
  readonly ci: readonly CiView[];
  readonly unreadable: readonly Unreadable[];
}

/** `sent`: 다른 플랫폼이 보냈다 */
export type CandidateKind = 'deploy' | 'ci' | 'dependency' | 'sent';

/** GitHub 에 등록하지 않은 이슈 후보. 사용자가 고르면 등록하고 이슈 에이전트가 진행한다. */
export interface CandidateView {
  readonly id: number;
  readonly project: string;
  readonly kind: CandidateKind;
  readonly title: string;
  /** 등록할 이슈 본문(마크다운) */
  readonly body: string;
  readonly url: string | null;
  /** 다른 플랫폼이 보냈으면 그곳(`연구 「캐시 정책」`). GitHub 에 올리는 본문에는 넣지 않는다 */
  readonly from: string | null;
  readonly at: string;
}

/** `GET /api/watch` */
export interface WatchOverview {
  readonly enabled: boolean;
  readonly projects: readonly ProjectWatch[];
  readonly candidates: readonly CandidateView[];
}
