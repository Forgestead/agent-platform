import { describe, expect, test } from 'bun:test';

import {
  actionLabel,
  type Episode,
  episodeActions,
  episodeLabel,
  episodeTitle,
  lectureTodo,
  loadVideoHome,
  productionWaiting,
  type VideoProject,
} from '../src/lib/video.ts';

const project = (patch: Partial<VideoProject> = {}): VideoProject => ({
  id: 3,
  name: '소개 영상',
  stage: 'SCRIPT',
  createdAt: 1,
  category: null,
  briefs: 1,
  reviewPending: false,
  openQuestions: 0,
  stages: { PLAN: { version: 1, status: 'APPROVED' }, SCRIPT: { version: 1, status: 'APPROVED' }, SCENES: null },
  activeJob: null,
  production: null,
  closed: false,
  lecture: { episodes: 0 },
  ...patch,
});
const episode = (patch: Partial<Episode> = {}): Episode => ({
  id: 1,
  number: 1,
  source: 'SCRIPT',
  title: '설치부터 첫 실행까지',
  goal: '',
  targetSec: 60,
  status: 'WRITTEN',
  error: null,
  visual: { scenes: [] },
  videoSec: null,
  youtube: null,
  createdAt: 2,
  ...patch,
});

describe('대본으로 만드는 영상', () => {
  test('대본을 승인하고 제작 방식을 고르지 않은 것만 기다린다. 옛 플랫폼은 그 칸을 주지 않는다', () => {
    expect(productionWaiting(project())).toBe(true);
    expect(productionWaiting(project({ production: 'AI' }))).toBe(false);
    expect(productionWaiting(project({ closed: true }))).toBe(false);
    const { production: _, ...old } = project();
    expect(productionWaiting(old)).toBe(false);
  });

  test('편 번호 없이 적고, 다시 쓰는 것은 화면 구성이라고 적는다', () => {
    const e = episode();
    expect([episodeTitle(e), episodeLabel(e), actionLabel(e, 'write')]).toEqual([
      '설치부터 첫 실행까지',
      '화면 구성 완료',
      '화면 다시 구성',
    ]);
    const part = episode({ source: 'NOTES', number: 2 });
    expect([episodeTitle(part), episodeLabel(part)]).toEqual(['2편: 설치부터 첫 실행까지', '대본 완료']);
  });

  test('사람이 넣은 완성 파일은 다시 쓰지 않는다', () => {
    expect(episodeActions(episode({ status: 'RENDERED', ownVideo: true, visual: null, videoSec: 60 }), true)).toEqual(['upload']);
  });

  test('영상을 만들기 전에 나온 지적은 승인을 켜지 않아도 할 일이다. 검증하는 동안은 단추가 없다', () => {
    const settings = { approveTopics: false, approveScripts: false, autoUpload: true };
    const finding = { quote: '말', verdict: 'CONFLICT', reason: '다름', source: '노트', suggestion: '고침' };
    const found = episode({ source: 'NOTES', check: { id: 1, status: 'FOUND', summary: '대조', findings: [finding], error: null } });
    expect(lectureTodo(project(), { settings, episodes: [found] }).map((t) => t.label)).toEqual(['검증 결과 확인']);
    expect(actionLabel(found, 'render')).toBe('그대로 영상 만들기');
    expect(episodeActions(episode({ status: 'CHECKING' }), true)).toEqual([]);
  });

  test('할 일: 제작 방식 고르기와 화면 구성 승인', async () => {
    const settings = { approveTopics: true, approveScripts: true, autoUpload: true };
    const todo = lectureTodo(project(), { settings, episodes: [episode({ status: 'PLANNED' }), episode()] });
    expect(todo.map((t) => [t.title, t.label])).toEqual([['설치부터 첫 실행까지', '화면 구성 승인']]);
    const get = <T>(path: string) => Promise.resolve((path === '/api/projects' ? [project()] : []) as T);
    expect((await loadVideoHome(get)).todo.map((t) => [t.title, t.label])).toEqual([['소개 영상', '제작 방식 선택']]);
  });
});
