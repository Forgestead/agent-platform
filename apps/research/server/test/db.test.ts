import { expect, test } from 'bun:test';

import { openResearchMemoryDatabase } from '../src/db/open.ts';

test('메모리 DB 를 열면 설계 5.6 의 표와 core 작업 표가 있다', () => {
  const database = openResearchMemoryDatabase();
  try {
    const tables = database.sqlite
      .query<{ name: string }, []>(
        "select name from sqlite_master where type = 'table' and name not like '\\_%' escape '\\' and name != 'sqlite_sequence'",
      )
      .all()
      .map((r) => r.name)
      .sort();
    expect(tables).toEqual([
      'agent_use',
      'candidate',
      'comparison',
      'experiment',
      'experiment_server',
      'finding',
      'harness_approval',
      'harness_audit',
      'harness_blind',
      'harness_decision',
      'harness_evidence_check',
      'harness_followup',
      'harness_handoff',
      'harness_mark',
      'harness_message',
      'harness_project',
      'harness_report',
      'harness_round',
      'harness_run',
      'harness_task',
      'harness_visit',
      'job',
      'job_event',
      'job_queue_pause',
      'literature_run',
      'maintain_turn',
      'paper_accept',
      'paper_check',
      'paper_pass',
      'paper_text',
      'paper_version',
      'paper_watch',
      'project',
      'reference',
      'research_setup',
      'review_comment',
      'schema_migration',
      'setting',
      'submission',
      'todo',
      'venue',
      'venue_form',
    ]);
    const eventColumns = database.sqlite
      .query<{ name: string }, []>('pragma table_info(job_event)')
      .all()
      .map((r) => r.name);
    expect(eventColumns).toContain('tool_use_id');
  } finally {
    database.close();
  }
});
