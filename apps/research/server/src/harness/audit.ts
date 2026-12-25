import { existsSync } from 'node:fs';

import { UsageLimitError } from '@forgestead/agent-core/claude/types.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import {
  type ApprovalOption,
  AUDIT_EVERY_DAYS,
  type AuditConcern,
  type AuditView,
  type CheckNote,
  CLAIM_STANDING_LABELS,
  GATE_KINDS,
  type GateBrief,
  type GovernanceView,
  HARNESS_JOB_LABELS,
} from '../api/harness.ts';
import type { HarnessApprovalRow, HarnessAuditRow } from '../db/schema.ts';
import { ConflictError } from '../errors.ts';
import { insideRoot, relativeInside } from '../project/paths.ts';
import { agentGuide, type AgentRunResult, type HarnessContext, mainSnapshot, runAgent } from './agent-run.ts';
import { auditFacts, auditView } from './audit-facts.ts';
import type { AuditStore } from './audit-store.ts';
import { claimStatuses } from './claim-status.ts';
import { hasGovernance } from './governance.ts';
import { type HarnessToolHost, refusingHost } from './harness-tools.ts';
import type { ResearchLoop } from './loop.ts';
import { atMain } from './main-tree.ts';
import { systemPrompt } from './prompts.ts';
import type { RoundStore } from './round-store.ts';

type AuditInput = { readonly projectId: number } & ({ readonly auditId: number } | { readonly approvalId: number });

const DAY = 86_400_000;
const AUDIT_OPTIONS: readonly ApprovalOption[] = [
  { label: '제안대로 조정하기', effect: '다음 할 일을 고를 때 아래 제안을 먼저 반영합니다.' },
  { label: '지금처럼 계속하기', effect: '제안을 반영하지 않고 지금 방향으로 이어 갑니다.' },
];
const FIGURE = /\.(png|jpe?g|webp|svg)$/i;
const NOTES = 3;

/**
 * 진행 에이전트와 떨어진 점검: 두 주마다 연구가 핵심 주장을 향해 가는지 보고, 사람이 정할 관문마다 확인 자료를 쓴다.
 * 둘 다 읽기만 하는 새 세션이고, 고르는 것은 사람이다. 점검의 숫자는 서버가 센다.
 */
export class AuditService {
  readonly #c: HarnessContext;
  readonly #store: AuditStore;
  readonly #rounds: RoundStore;
  readonly #loop: ResearchLoop;
  readonly #now: () => number;
  #closing = false;

  constructor(c: HarnessContext, store: AuditStore, rounds: RoundStore, loop: ResearchLoop, now: () => number = Date.now) {
    this.#c = c;
    this.#store = store;
    this.#rounds = rounds;
    this.#loop = loop;
    this.#now = now;
    c.queue.handle('H_AUDIT', (job, ctx) => c.gate.run(ctx, false, () => this.#run(job, ctx)));
  }

  close(): void {
    this.#closing = true;
  }

  list(projectId: number): AuditView[] {
    return this.#store.list(projectId).map(auditView);
  }

  /** 두 주가 지난 연구를 점검한다. */
  async tick(): Promise<void> {
    for (const id of this.#c.store.autoProjects()) {
      if (this.#due(id)) {
        await this.start(id);
      }
    }
  }

  #due(projectId: number): boolean {
    const now = this.#now();
    const last = this.#store.list(projectId, 1)[0];
    if (last?.state === 'RUNNING' || (last?.state === 'FAILED' && now - last.createdAt.getTime() < DAY)) {
      return false;
    }
    const since = this.#since(projectId);
    const worked = this.#rounds.list(projectId, 500).some((r) => r.state === 'DONE' && r.taskIds.length > 0 && r.startedAt >= since);
    return worked && now - since.getTime() >= AUDIT_EVERY_DAYS * DAY;
  }

  /** 지난 점검 뒤, 처음이면 첫 바퀴부터. */
  #since(projectId: number): Date {
    const done = this.#store.list(projectId, 50).find((a) => a.state === 'DONE');
    const first = this.#rounds.list(projectId, 5000).at(-1);
    return done?.createdAt ?? first?.startedAt ?? new Date(this.#now());
  }

  async start(projectId: number): Promise<AuditView> {
    const { root } = this.#c.projects.requireFolder(projectId);
    if (!hasGovernance(root)) {
      throw new InputError('기준 문서가 있어야 점검할 수 있습니다.');
    }
    if (this.#store.list(projectId, 1)[0]?.state === 'RUNNING') {
      throw new ConflictError('이미 점검하고 있습니다.');
    }
    const snap = await mainSnapshot(this.#c, root);
    const s = this.#c.store;
    const facts = auditFacts({
      snap,
      statuses: claimStatuses(snap, s.verifiedDigests(projectId), s.trials(projectId)),
      tasks: s.tasks(projectId, 2000),
      runs: s.runs(projectId, 2000),
      rounds: this.#rounds.list(projectId, 2000),
      stalled: (claim) => this.#loop.stuck.count(projectId, claim),
      since: this.#since(projectId),
      now: new Date(this.#now()),
    });
    const row = this.#store.add(projectId, facts, new Date(this.#now()));
    this.#submit({ projectId, auditId: row.id });
    return auditView(row);
  }

  /** 관문이면 확인 자료를 쓰게 한다. 다른 승인 요청은 그대로 둔다. */
  prepare(row: HarnessApprovalRow): void {
    if (GATE_KINDS.includes(row.kind) && row.state === 'PENDING' && !this.#c.projects.isClosed(row.projectId)) {
      this.#c.store.updateApproval(row.id, { brief: null, briefState: 'WRITING' });
      this.#submit({ projectId: row.projectId, approvalId: row.id });
    }
  }

  /** 앞 프로세스에서 끊겼거나 연구를 닫아 멈춘 것을 다시 한다. */
  recover(projectId: number): void {
    const audits = this.#store.running().filter((a) => a.projectId === projectId && !this.#active(projectId, 'auditId', a.id));
    for (const audit of audits) {
      this.#submit({ projectId, auditId: audit.id });
    }
    for (const a of this.#c.store.approvals(projectId, 500)) {
      if (a.state === 'PENDING' && a.briefState === 'WRITING' && !this.#active(projectId, 'approvalId', a.id)) {
        this.#submit({ projectId, approvalId: a.id });
      }
    }
  }

  #active(projectId: number, key: 'auditId' | 'approvalId', id: number): boolean {
    return this.#c.jobStore
      .list({ scope: String(projectId), kinds: ['H_AUDIT'], statuses: ['QUEUED', 'RUNNING'] })
      .some((j) => (j.input as Partial<Record<typeof key, number>>)[key] === id);
  }

  #submit(input: AuditInput): void {
    const what = 'auditId' in input ? '진행 상황' : '확인 자료';
    this.#c.queue.submit('H_AUDIT', String(input.projectId), `${HARNESS_JOB_LABELS.H_AUDIT}: ${what}`, input);
  }

  async #run(job: Job, ctx: JobContext): Promise<AgentRunResult | null> {
    const input = job.input as AuditInput;
    try {
      return 'auditId' in input ? await this.#audit(input.projectId, input.auditId, ctx) : await this.#gate(input.approvalId, ctx);
    } catch (e) {
      if (e instanceof UsageLimitError && !ctx.signal.aborted) {
        this.#submit(input);
      } else if (!this.#closing && !this.#c.projects.isClosed(input.projectId)) {
        this.#failed(input);
      }
      throw e;
    }
  }

  #failed(input: AuditInput): void {
    if ('auditId' in input) {
      this.#store.finish(input.auditId, { state: 'FAILED' }, new Date(this.#now()));
    } else {
      this.#c.store.updateApproval(input.approvalId, { briefState: 'FAILED' });
    }
  }

  async #agent(
    projectId: number,
    prompt: (snap: GovernanceView) => string,
    tools: (tree: string) => Partial<HarnessToolHost>,
    ctx: JobContext,
  ) {
    const { root } = this.#c.projects.requireFolder(projectId);
    const snap = await mainSnapshot(this.#c, root);
    const guide = await agentGuide(this.#c, root, 'auditor');
    return atMain(this.#c, { projectId, root, name: 'check' }, (tree) =>
      runAgent(this.#c, ctx, {
        role: 'auditor',
        projectId,
        cwd: tree,
        prompt: prompt(snap),
        appendSystemPrompt: systemPrompt('auditor', guide, snap),
        host: {
          ...refusingHost('점검 에이전트는 쓸 수 없는 도구입니다.'),
          findPapers: (q) => this.#c.findPapers(projectId, q),
          findRecords: (q) => this.#c.findRecords(projectId, q),
          ...tools(tree),
        },
        session: null,
        allowProtected: false,
      }),
    );
  }

  async #audit(projectId: number, auditId: number, ctx: JobContext): Promise<AgentRunResult | null> {
    const audit = this.#store.list(projectId, 100).find((a) => a.id === auditId);
    if (audit === undefined || audit.state !== 'RUNNING') {
      return null;
    }
    let filed: { summary: string; concerns: AuditConcern[] } | null = null;
    const run = await this.#agent(
      projectId,
      () => this.#auditPrompt(audit),
      () => ({
        fileAudit: (a) => {
          filed = a;
          return '점검 의견을 받았습니다.';
        },
      }),
      ctx,
    );
    const got = filed as { summary: string; concerns: AuditConcern[] } | null;
    if (got === null) {
      throw new Error('점검 에이전트가 의견(file_audit) 없이 끝났습니다.');
    }
    this.#store.finish(auditId, { state: 'DONE', summary: got.summary, concerns: got.concerns }, new Date(this.#now()));
    this.#c.store.addMessage(projectId, 'system', `진행 점검: ${got.summary}`);
    if (got.concerns.length > 0) {
      this.#c.store.addApproval({
        projectId,
        taskId: null,
        kind: 'audit',
        title: '진행 점검에서 조정할 점을 찾았습니다',
        reason: got.summary,
        proposal: got.concerns.map((x) => `[${x.claim}] ${x.observed}\n제안: ${x.suggestion}`).join('\n\n'),
        claims: [...new Set(got.concerns.map((x) => x.claim))],
        options: [...AUDIT_OPTIONS],
      });
    }
    return run;
  }

  #auditPrompt(audit: HarnessAuditRow): string {
    const f = audit.facts;
    const rounds = this.#rounds
      .list(audit.projectId, 200)
      .filter((r) => r.taskIds.length > 0 && r.startedAt.getTime() >= f.since)
      .slice(0, 40)
      .map((r) => `- ${r.claims.join(', ') || '주장 없음'}: ${r.reason.replace(/\s+/g, ' ')} (${r.outcome ?? '진행 중'})`);
    return [
      `지난 ${f.days}일의 진행을 점검한다. 연구가 처음 정한 핵심 주장(CC)을 향해 가고 있는지 본다.`,
      `플랫폼이 센 사실이다. 고치거나 다시 세지 않는다.\n- 바퀴 ${f.rounds}번 가운데 진전 ${f.progressed}번\n${f.claims
        .map(
          (c) =>
            `- ${c.id} ${c.title}: ${CLAIM_STANDING_LABELS[c.standing]}, 작업 ${c.tasks}개(${c.share}%), 실험 ${c.runs}번, 이어진 진전 없음 ${c.stalled}바퀴`,
        )
        .join(
          '\n',
        )}\n- 하위 주장에 닿지 않은 작업: ${f.stray.length === 0 ? '없음' : f.stray.map((t) => `#${t.id} ${t.title}`).join(', ')}`,
      `그동안 고른 일과 이유:\n${rounds.length === 0 ? '- 없음' : rounds.join('\n')}`,
      '물음은 셋이다. 핵심 주장을 판정하는 데 꼭 필요한 주장이 비어 있는데 다른 곳에 힘을 쓰고 있는가. 같은 자리를 맴도는가. 처음 정한 범위를 벗어났는가.',
      '노력이 한쪽에 쏠린 것만으로 문제 삼지 않는다. 까닭이 있으면 그대로 둔다. 바꿀 만한 것이 있을 때만 concerns 에 적는다.',
      '끝에 `file_audit` 를 꼭 한 번 부른다.',
    ].join('\n\n');
  }

  async #gate(approvalId: number, ctx: JobContext): Promise<AgentRunResult | null> {
    const s = this.#c.store;
    const row = s.approval(approvalId);
    if (row.state !== 'PENDING') {
      s.updateApproval(approvalId, { briefState: null });
      return null;
    }
    const { root } = this.#c.projects.requireFolder(row.projectId);
    let brief: GateBrief | null = null;
    const run = await this.#agent(
      row.projectId,
      () => gatePrompt(row, this.checks(row)),
      (tree) => ({
        fileGate: (g) => {
          // 화면은 연구 폴더의 파일을 연다. 점검 폴더의 자리로 적었으면 연구 폴더의 자리로 바꾼다
          const at = (path: string) => relativeInside(tree, path) ?? path;
          const found = (path: string) => isInside(root, path);
          const figure = g.figure === null ? null : at(g.figure);
          brief = {
            ...g,
            figure: figure !== null && FIGURE.test(figure) && found(figure) ? figure : null,
            sources: g.sources.map((x) => ({ ...x, path: at(x.path) })).filter((x) => found(x.path)),
          };
          return '확인 자료를 받았습니다.';
        },
      }),
      ctx,
    );
    const made = brief as GateBrief | null;
    if (made === null) {
      throw new Error('점검 에이전트가 확인 자료(file_gate) 없이 끝났습니다.');
    }
    s.updateApproval(approvalId, { brief: made, briefState: 'READY' });
    return run;
  }

  /** 이 결정과 이어진 작업의 마지막 검증 의견. 서버가 기록에서 옮긴다. */
  checks(row: HarnessApprovalRow): CheckNote[] {
    const claims = row.claims ?? [];
    return this.#c.store
      .tasks(row.projectId, 300)
      .filter((t) => (claims.includes('CC') ? t.claims.length > 0 : t.claims.some((id) => claims.includes(id))))
      .flatMap((t) => {
        const last = this.#c.store.latestReport(t.id, t.iteration);
        return last === null ? [] : [{ taskId: t.id, title: t.title, verdict: last.verdict, summary: last.summary }];
      })
      .slice(0, NOTES);
  }
}

function isInside(root: string, path: string): boolean {
  const abs = insideRoot(root, path);
  return abs !== null && existsSync(abs);
}

function gatePrompt(row: HarnessApprovalRow, checks: readonly CheckNote[]): string {
  return [
    '연구자가 아래 요청을 정하기 전에 볼 확인 자료를 쓴다. 연구자는 이 자료만 읽고 정할 수 있어야 하고, 이 분야의 용어를 모를 수 있다.',
    `요청(${row.kind}): ${row.title}\n이유: ${row.reason}\n제안:\n${row.proposal}`,
    (row.options ?? []).length === 0 ? '' : `선택지:\n${(row.options ?? []).map((o) => `- ${o.label}: ${o.effect}`).join('\n')}`,
    `걸린 주장: ${(row.claims ?? []).join(', ') || '없음'}`,
    checks.length === 0 ? '' : `독립 검증 의견:\n${checks.map((c) => `- ${c.title}: ${c.verdict}. ${c.summary}`).join('\n')}`,
    '기준 문서와 결과 파일을 직접 읽고 쓴다. 제안한 쪽의 편을 들지 않고, 어느 쪽을 고르라고 권하지도 않는다. 약한 점은 실제로 있는 것을 적는다.',
    '전문 용어는 처음 나올 때 풀어 쓴다. 파일에 없는 숫자를 적지 않는다. 끝에 `file_gate` 를 꼭 한 번 부른다.',
  ]
    .filter((l) => l !== '')
    .join('\n\n');
}
