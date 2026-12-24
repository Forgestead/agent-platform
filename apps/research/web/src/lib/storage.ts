/**
 * 브라우저 저장소. 쓸 수 없는 환경(사생활 보호 모드, 막힌 저장소)에서도 예외 없이 동작한다: 읽으면 null, 쓰기는 버린다.
 */
export const KEYS = {
  theme: 'ra-theme',
  /** 고른 프로젝트 id */
  project: 'ra-project',
  /** 현황 차트: 고른 지표 이름(뒤에 프로젝트 id), 막대/선 */
  metricPrefix: 'ra-metric.',
  chartMode: 'ra-chart-mode',
  /** 런 비교 표의 기준 실험 id(뒤에 프로젝트 id) */
  baselinePrefix: 'ra-baseline.',
  /** 대화 입력의 마지막 모드(뒤에 프로젝트 id): RUN(「실행」) 또는 WEB(「웹」) */
  chatModePrefix: 'ra-chat-mode.',
  /** 대화 오른쪽 「연구 파일」 패널: 1(폄) 또는 0(접음). 없으면 창 폭으로 정한다 */
  files: 'ra-files',
  /** 플랫폼 관리: 마지막으로 본 대화, 고른 모델, 「재시작 적용」 뒤 창을 다시 열 표시 */
  maintainThread: 'ra-maintain-thread',
  maintainModel: 'ra-maintain-model',
  maintainReopen: 'ra-maintain-reopen',
} as const;

function store(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readText(key: string): string | null {
  try {
    return store()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** null 이면 지운다. */
export function writeText(key: string, value: string | null): void {
  try {
    const s = store();
    if (value === null) {
      s?.removeItem(key);
    } else {
      s?.setItem(key, value);
    }
  } catch {
    // 저장소가 가득 찼거나 막혀 있다: 이 화면의 메모리 값만 쓴다
  }
}
