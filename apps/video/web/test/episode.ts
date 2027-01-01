import type { EpisodeView, EpisodeYouTube } from '@api/lecture.ts';

/** 시험에서 쓰는 영상 하나. */
export const VISUAL = { title: 'T', scenes: [] };

export const YT: Omit<EpisodeYouTube, 'privacy'> = {
  videoId: 'v',
  url: 'https://youtu.be/v',
  uploadedAt: 0,
  publishAt: null,
  schedulable: true,
  thumbnailError: null,
  shortUrl: null,
  shortError: null,
};

export function episode(patch: Partial<EpisodeView>): EpisodeView {
  return {
    id: 1,
    projectId: 1,
    groupId: null,
    number: 1,
    source: 'NOTES',
    ownVideo: false,
    scriptVersion: null,
    title: '영상',
    goal: '목표',
    covers: [],
    targetSec: 600,
    status: 'PLANNED',
    uploadWaiting: false,
    failedStep: null,
    note: null,
    error: null,
    visual: null,
    check: null,
    story: null,
    experience: null,
    review: null,
    kit: null,
    short: null,
    canShort: false,
    narrationChars: 0,
    videoSec: null,
    videoUrl: null,
    posterUrl: null,
    youtube: null,
    createdAt: 0,
    ...patch,
  };
}
