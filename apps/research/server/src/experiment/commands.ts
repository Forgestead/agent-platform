import type { JobEventRow } from '@forgestead/agent-core/jobs/schema.ts';

/** 「실행한 명령」 한 줄(설계 5.4). */
export interface CommandRun {
  /** 도구 호출 id(TOOL 과 TOOL_RESULT 의 짝). */
  readonly id: string;
  readonly command: string;
  /** Claude 가 붙인 짧은 설명(있으면). */
  readonly description: string | null;
  readonly startedAt: number;
  /** 결과까지 걸린 시간. 아직 결과가 없으면(도는 중) null. */
  readonly durationMs: number | null;
  /** 결과가 오류였는가. 아직 결과가 없으면 null. */
  readonly ok: boolean | null;
  /**
   * 종료 코드: 오류 아닌 결과는 0, 오류 결과는 본문 머리 `Exit code N` 의 N. 아직 결과가 없거나 명령이 돌지 않고
   * 거부됐으면(권한) null.
   */
  readonly exitCode: number | null;
  /** 돌지 않고 권한 규칙에 거부됐다(결과가 「… has been denied」). 시간 초과, 중단 같은 다른 오류와 가른다. */
  readonly denied: boolean;
  /** 출력의 끝 20줄. */
  readonly outputTail: string;
  /** 출력이 20줄보다 길었다. */
  readonly moreLines: number;
}

export const OUTPUT_TAIL_LINES = 20;

interface ToolDetail {
  readonly toolUseId?: string;
  readonly name?: string;
  readonly input?: { readonly command?: unknown; readonly description?: unknown };
  readonly inputPreview?: string;
}

/**
 * 실험 실행 작업의 이벤트에서 Bash 호출과 결과를 도구 id 로 짝지어 명령, 출력 끝 20줄, 걸린 시간을 뽑는다.
 * TOOL 의 detail 은 실행기가 남긴 `{toolUseId, name, input}` JSON(core `claude/tool-detail.ts`)이다.
 */
export function commandTimeline(events: readonly JobEventRow[]): CommandRun[] {
  const results = new Map<string, JobEventRow>();
  for (const e of events) {
    if (e.kind === 'TOOL_RESULT' && e.toolUseId !== null && !results.has(e.toolUseId)) {
      results.set(e.toolUseId, e);
    }
  }
  const out: CommandRun[] = [];
  for (const e of events) {
    if (e.kind !== 'TOOL' || e.detail === null) {
      continue;
    }
    const detail = parse(e.detail);
    if (detail === null || detail.name !== 'Bash') {
      continue;
    }
    const id = e.toolUseId ?? detail.toolUseId ?? `event-${e.id}`;
    const command =
      typeof detail.input?.command === 'string'
        ? detail.input.command
        : (detail.inputPreview ?? e.message.replace(/^Bash\s+/, ''));
    const description = typeof detail.input?.description === 'string' && detail.input.description.trim() !== '' ? detail.input.description : null;
    const result = results.get(id);
    const { tail, more } = tailLines(result?.detail ?? '', OUTPUT_TAIL_LINES);
    out.push({
      id,
      command,
      description,
      startedAt: e.at.getTime(),
      durationMs: result === undefined ? null : Math.max(0, result.at.getTime() - e.at.getTime()),
      ok: result === undefined ? null : !result.message.startsWith('⚠'),
      exitCode: exitCodeOf(result),
      denied: result !== undefined && result.message.startsWith('⚠') && DENIED.test(`${result.message}\n${result.detail ?? ''}`),
      outputTail: tail,
      moreLines: more,
    });
  }
  return out;
}

/** Claude Code 가 권한 규칙으로 명령을 거부할 때의 말(「Permission to use Bash with command … has been denied.」). */
const DENIED = /Permission to use \w+[^\n]* has been denied/;

function exitCodeOf(result: JobEventRow | undefined): number | null {
  if (result === undefined) {
    return null;
  }
  if (!result.message.startsWith('⚠')) {
    return 0;
  }
  const m = /^Exit code (\d+)/.exec(result.detail ?? '');
  return m === null ? null : Number(m[1]);
}

function parse(detail: string): ToolDetail | null {
  try {
    const value = JSON.parse(detail) as unknown;
    return typeof value === 'object' && value !== null ? (value as ToolDetail) : null;
  } catch {
    return null;
  }
}

/** 끝 n줄과 그 앞에 남은 줄 수. 끝의 빈 줄은 뗀다. */
export function tailLines(text: string, n: number): { readonly tail: string; readonly more: number } {
  const lines = text.replace(/\s+$/, '').split(/\r?\n/);
  if (lines.length === 1 && lines[0] === '') {
    return { tail: '', more: 0 };
  }
  return { tail: lines.slice(-n).join('\n'), more: Math.max(0, lines.length - n) };
}
