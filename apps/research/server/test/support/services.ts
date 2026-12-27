import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { callSdkTool } from '@forgestead/agent-core/testing/fake-claude.ts';

import type { JobKind } from '../../src/api/research.ts';
import type { ReferenceRow } from '../../src/db/schema.ts';
import { ExperimentService } from '../../src/experiment/experiment-service.ts';
import { DecisionStore } from '../../src/harness/decisions.ts';
import { lookupRecords } from '../../src/harness/find-records.ts';
import { HandoffStore } from '../../src/harness/handoff.ts';
import { HarnessStore } from '../../src/harness/store.ts';
import { RecordService } from '../../src/record/record-service.ts';
import type { Address, Work } from '../../src/reference/address.ts';
import { CandidateService } from '../../src/reference/candidate-service.ts';
import { type Downloaded, DownloadError } from '../../src/reference/download.ts';
import { PaperTextService } from '../../src/reference/paper-text.ts';
import { ReferenceService } from '../../src/reference/reference-service.ts';
import { SetupStore } from '../../src/setup/setup-store.ts';
import {
  createResearchServer,
  RESEARCH_SERVER,
  type ResearchToolName,
  TOOL_NAMES,
  type ToolContext,
  type ToolServices,
} from '../../src/tools/research-tools.ts';
import type { Fixture } from './fixture.ts';

export interface TestServices extends ToolServices {
  readonly analyzed: ReferenceRow[];
  readonly harnessStore: HarnessStore;
}

/** 시험용 서비스 묶음. 내려받기는 기본으로 거부하고, 분석 접수는 기록만 한다. */
export function services(
  f: Fixture,
  options: {
    readonly windows?: boolean;
    readonly sandboxMissing?: readonly string[];
    readonly download?: (url: string) => Promise<Downloaded>;
    readonly lookup?: (address: Address) => Promise<Work>;
  } = {},
): TestServices {
  const analyzed: ReferenceRow[] = [];
  const references = new ReferenceService(f.database.db, f.events, f.projects);
  const candidates = new CandidateService(f.database.db, f.events, f.projects, references, {
    download:
      options.download ??
      (async () => {
        throw new DownloadError('시험: 내려받기 없음');
      }),
    // 시험은 밖에 묻지 않는다
    lookup:
      options.lookup ??
      (async () => {
        throw new InputError('시험: 서지 정보 묻기 없음');
      }),
    analyze: (ref) => analyzed.push(ref),
  });
  const records = new RecordService(f.database.db, f.events, f.projects, references);
  // 샌드박스 도구는 기본으로 있다고 본다(CI 의 Linux 에 bwrap 이 없어도 시험이 돌게)
  const experiments = new ExperimentService(f.database.db, f.events, f.projects, {
    windows: () => options.windows === true,
    sandboxMissing: () => options.sandboxMissing ?? [],
    // 실행 환경은 고정 값(실제 git 은 run-info.test.ts 가 본다)
    runInfo: () => ({ gitCommit: 'a'.repeat(40), gitDirty: false, platform: 'test x64' }),
  });
  const harnessStore = new HarnessStore(f.database.db, f.events);
  const decisions = new DecisionStore(f.database.db, f.events);
  return {
    decisions,
    findRecords: (projectId, query) =>
      lookupRecords(
        {
          decisions: decisions.list(projectId),
          tasks: harnessStore.tasks(projectId, 1000),
          report: (taskId) => harnessStore.reports(taskId).at(-1) ?? null,
          runs: harnessStore.runs(projectId, 1000),
          experiments: experiments.list(projectId),
          findings: records.findings(projectId),
        },
        query,
      ),
    projects: f.projects,
    references,
    texts: new PaperTextService(f.database.db, f.events, f.projects, references),
    candidates,
    records,
    experiments,
    setup: new SetupStore(f.database.db, f.events, f.projects),
    handoffs: new HandoffStore(f.database.db, f.events, f.projects),
    harnessStore,
    analyzed,
  };
}

export interface ToolCall {
  readonly text: string;
  readonly isError: boolean;
}

/**
 * 맞춤 도구 하나를 MCP 클라이언트로 실제로 부른다(입력 검사 포함). 서버는 부를 때마다 새로 만든다.
 */
export async function callTool(
  s: ToolServices,
  ctx: Partial<Omit<ToolContext, 'services'>> & { readonly projectId: number },
  name: ResearchToolName,
  input: Record<string, unknown>,
): Promise<ToolCall & { readonly context: ToolContext }> {
  const context: ToolContext = {
    jobId: null,
    kind: 'CHAT' as JobKind,
    experimentId: null,
    proposed: [],
    claims: [],
    ...ctx,
    services: s,
  };
  const server = createResearchServer(context, TOOL_NAMES);
  const result = await callSdkTool({ [RESEARCH_SERVER]: server }, `mcp__${RESEARCH_SERVER}__${name}`, input);
  const text = result.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n');
  return { text, isError: result.isError === true, context };
}
