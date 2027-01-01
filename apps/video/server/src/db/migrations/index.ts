// 만든 파일이다. 손으로 고치지 말고 `bun run db:generate <이름>` 을 돌린다.
import type { Migration } from '@forgestead/agent-core/db/migrate.ts';

import m0 from './0000_init.sql' with { type: 'text' };
import m1 from './0001_add_category_target_comment.sql' with { type: 'text' };
import m2 from './0002_job_queue_pause.sql' with { type: 'text' };
import m3 from './0003_add_speech_rate.sql' with { type: 'text' };
import m4 from './0004_add_lecture_episode.sql' with { type: 'text' };
import m5 from './0005_add_youtube.sql' with { type: 'text' };
import m6 from './0006_maintain.sql' with { type: 'text' };
import m7 from './0007_project_tags.sql' with { type: 'text' };
import m8 from './0008_one_flow.sql' with { type: 'text' };
import m9 from './0009_content_check.sql' with { type: 'text' };
import m10 from './0010_publish_and_performance.sql' with { type: 'text' };
import m11 from './0011_tts_usage.sql' with { type: 'text' };
import m12 from './0012_add_project_voice.sql' with { type: 'text' };
import m13 from './0013_video_review.sql' with { type: 'text' };
import m14 from './0014_add_project_look.sql' with { type: 'text' };
import m15 from './0015_add_publish_kit.sql' with { type: 'text' };
import m16 from './0016_add_shorts.sql' with { type: 'text' };
import m17 from './0017_add_story.sql' with { type: 'text' };
import m18 from './0018_video_group.sql' with { type: 'text' };

/** 적용 순서대로. 이미 배포한 항목은 고치거나 지우지 않는다. */
export const MIGRATIONS: readonly Migration[] = [
  { tag: '0000_init', sql: m0 },
  { tag: '0001_add_category_target_comment', sql: m1 },
  { tag: '0002_job_queue_pause', sql: m2 },
  { tag: '0003_add_speech_rate', sql: m3 },
  { tag: '0004_add_lecture_episode', sql: m4 },
  { tag: '0005_add_youtube', sql: m5 },
  { tag: '0006_maintain', sql: m6 },
  { tag: '0007_project_tags', sql: m7 },
  { tag: '0008_one_flow', sql: m8 },
  { tag: '0009_content_check', sql: m9 },
  { tag: '0010_publish_and_performance', sql: m10 },
  { tag: '0011_tts_usage', sql: m11 },
  { tag: '0012_add_project_voice', sql: m12 },
  { tag: '0013_video_review', sql: m13 },
  { tag: '0014_add_project_look', sql: m14 },
  { tag: '0015_add_publish_kit', sql: m15 },
  { tag: '0016_add_shorts', sql: m16 },
  { tag: '0017_add_story', sql: m17 },
  { tag: '0018_video_group', sql: m18 },
];
