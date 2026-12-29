import type { ProjectView } from '@api/views.ts';

import { hrefOf, queryId } from '../../lib/router.ts';

/** 모든 연구에 함께 쓰는 설정의 구획. */
export const COMMON = [
  { id: 'servers', label: '실험 서버' },
  { id: 'backup', label: '기록 백업' },
] as const;
export type CommonId = (typeof COMMON)[number]['id'];

/** 고른 구획: 연구 하나(숫자)나 공통 구획. */
export type Section = number | CommonId;

/** 연구 하나의 설정 주소. */
export const studySettings = (projectId: number): string => hrefOf('settings', { study: projectId });

export const sectionHref = (s: Section): string => (typeof s === 'number' ? studySettings(s) : hrefOf('settings', { s }));

/** 주소가 고른 구획. 없거나 모르는 값이면 지금 보고 있는 연구. */
export function sectionOf(query: URLSearchParams, projects: readonly Pick<ProjectView, 'id'>[], current: number): Section {
  const common = COMMON.find((c) => c.id === query.get('s'));
  if (common !== undefined) {
    return common.id;
  }
  const study = queryId(query, 'study');
  return study !== null && projects.some((p) => p.id === study) ? study : current;
}
