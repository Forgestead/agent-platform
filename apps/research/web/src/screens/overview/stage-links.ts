import type { Stage } from '@api/research.ts';

/** 단계마다 그 일을 하는 화면. 「주제」는 주소가 없는 창(연구 개요)이라 null 이다. */
export const STAGE_HREFS: Readonly<Record<Stage, string | null>> = {
  TOPIC: null,
  LITERATURE: '/literature',
  HYPOTHESIS: '/?view=map',
  DESIGN: '/experiments',
  EXPERIMENT: '/experiments',
  ANALYSIS: '/?view=attempts',
  WRITING: '/?view=paper',
  SUBMISSION: '/?view=submit',
  REVIEW: '/?view=submit',
};

export const STAGE_PLACES: Readonly<Record<Stage, string>> = {
  TOPIC: '연구 개요 열기',
  LITERATURE: '문헌 열기',
  HYPOTHESIS: '연구 지도 열기',
  DESIGN: '실험 계획 열기',
  EXPERIMENT: '실험 열기',
  ANALYSIS: '실험 시도 열기',
  WRITING: '원고 열기',
  SUBMISSION: '투고 열기',
  REVIEW: '심사 의견 열기',
};
