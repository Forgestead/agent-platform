import { DEFAULT_DISALLOWED_TOOLS } from './denied-tools.ts';
import { askSilently, type SilentDeps } from './silent-session.ts';

/** 구독 사용률을 묻는 상한. Claude Code 가 구독 서버에 다녀오는 시간까지 든다. */
const PLAN_LIMITS_TIMEOUT_MS = 20_000;

/**
 * Claude Code 에게 `/usage` 의 구독 사용률을 묻는다(토큰을 쓰지 않는다). 로그인 정보는 Claude Code 가 스스로 읽으므로 macOS 처럼
 * 키체인에 든 때도 된다. 이 앱은 키체인을 읽지 않는다. 답은 구독 API 와 같은 이름의 칸(`five_hour`, `seven_day`)이다.
 * 구독 로그인이 아니거나(API 키) 모르면 null. 물음이 실패하면 던진다.
 */
export async function readPlanLimits(
  deps: SilentDeps,
  disallowedTools: readonly string[] = DEFAULT_DISALLOWED_TOOLS,
  timeoutMs: number = PLAN_LIMITS_TIMEOUT_MS,
): Promise<unknown> {
  const answer = await askSilently(
    deps,
    {
      settingSources: [],
      settings: { autoMemoryEnabled: false },
      extraArgs: { 'disable-slash-commands': null },
      persistSession: false,
      disallowedTools: [...disallowedTools],
      allowedTools: [],
      permissionMode: 'dontAsk',
    },
    timeoutMs,
    // 최근 7일의 대화 기록을 훑는 부분은 뺀다(사용률에는 필요 없다)
    (handle) => handle.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?.({ skipBehaviors: true }),
  );
  return (answer as { readonly rate_limits?: unknown } | null)?.rate_limits ?? null;
}
