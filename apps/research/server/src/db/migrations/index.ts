// 만든 파일이다. 손으로 고치지 말고 `bun run db:generate <이름>` 을 돌린다.
import type { Migration } from '@forgestead/agent-core/db/migrate.ts';

import m0 from './0000_init.sql' with { type: 'text' };
import m1 from './0001_chat_epoch.sql' with { type: 'text' };
import m2 from './0002_shell_read_paths.sql' with { type: 'text' };
import m3 from './0003_job_queue_pause.sql' with { type: 'text' };
import m4 from './0004_experiment_verdict.sql' with { type: 'text' };
import m5 from './0005_memos.sql' with { type: 'text' };
import m6 from './0006_harness.sql' with { type: 'text' };
import m7 from './0007_maintain.sql' with { type: 'text' };
import m8 from './0008_paper_watch.sql' with { type: 'text' };
import m9 from './0009_research_setup.sql' with { type: 'text' };
import m10 from './0010_literature_map.sql' with { type: 'text' };
import m11 from './0011_four_menus.sql' with { type: 'text' };
import m12 from './0012_literature_evidence.sql' with { type: 'text' };
import m13 from './0013_harness_blind_verification.sql' with { type: 'text' };
import m14 from './0014_experiment_check.sql' with { type: 'text' };
import m15 from './0015_experiment_machine.sql' with { type: 'text' };
import m16 from './0016_research_loop.sql' with { type: 'text' };
import m17 from './0017_study_care.sql' with { type: 'text' };
import m18 from './0018_study_memory.sql' with { type: 'text' };
import m19 from './0019_paper.sql' with { type: 'text' };
import m20 from './0020_submission.sql' with { type: 'text' };
import m21 from './0021_review_comment.sql' with { type: 'text' };
import m22 from './0022_setup_review.sql' with { type: 'text' };
import m23 from './0023_paper_text.sql' with { type: 'text' };

/** 적용 순서대로. 이미 배포한 항목은 고치거나 지우지 않는다. */
export const MIGRATIONS: readonly Migration[] = [
  { tag: '0000_init', sql: m0 },
  { tag: '0001_chat_epoch', sql: m1 },
  { tag: '0002_shell_read_paths', sql: m2 },
  { tag: '0003_job_queue_pause', sql: m3 },
  { tag: '0004_experiment_verdict', sql: m4 },
  { tag: '0005_memos', sql: m5 },
  { tag: '0006_harness', sql: m6 },
  { tag: '0007_maintain', sql: m7 },
  { tag: '0008_paper_watch', sql: m8 },
  { tag: '0009_research_setup', sql: m9 },
  { tag: '0010_literature_map', sql: m10 },
  { tag: '0011_four_menus', sql: m11 },
  { tag: '0012_literature_evidence', sql: m12 },
  { tag: '0013_harness_blind_verification', sql: m13 },
  { tag: '0014_experiment_check', sql: m14 },
  { tag: '0015_experiment_machine', sql: m15 },
  { tag: '0016_research_loop', sql: m16 },
  { tag: '0017_study_care', sql: m17 },
  { tag: '0018_study_memory', sql: m18 },
  { tag: '0019_paper', sql: m19 },
  { tag: '0020_submission', sql: m20 },
  { tag: '0021_review_comment', sql: m21 },
  { tag: '0022_setup_review', sql: m22 },
  { tag: '0023_paper_text', sql: m23 },
];
