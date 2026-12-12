/**
 * 도구 상세: 스트림의 `toolDetail` 을 켰을 때 TOOL 이벤트의 `detail` 에 싣는 JSON(「실행한 명령」 화면용).
 * 꼴은 `{"toolUseId","name","input"}` 이고, 줄였으면 `"truncated": true` 가 붙는다.
 *
 * 결과는 늘 `TOOL_DETAIL_MAX` 자 이하의 온전한 JSON 이다 — 작업 줄은 본문을 20,000자(`jobs/store.ts` `MAX_DETAIL`)에서
 * 앞과 끝만 남겨 자르므로, 그보다 길면 저장된 글이 JSON 이 아니게 된다. 그래서 여기서 먼저 줄인다.
 * 1. 입력의 긴 글을 칸마다 앞과 끝만 남기고 가운데를 줄인다. 남길 길이를 2,000자부터 줄여 가며 상한 안에 들 때까지.
 *    Bash 의 `command` 는 상한 안이면 줄이지 않는다.
 * 2. 그래도 넘으면(Bash 명령 자체가 길면) 그 명령을 남은 자리만큼 줄인다.
 * 3. 그래도 넘으면(짧은 글·칸이 아주 많음) 입력을 빼고 입력 JSON 의 앞부분(`inputPreview`)과 원래 길이(`inputChars`)만 남긴다.
 */

/** 도구 상세의 상한. 작업 이벤트 본문 상한(20,000자)보다 작아야 한다. */
export const TOOL_DETAIL_MAX = 18_000;
/** 긴 글 하나에 남기는 길이(앞 절반 + 끝 절반). 앞의 것부터 해 보고 넘으면 다음으로 줄인다. */
const STRING_KEEPS = [2_000, 1_000, 500, 200, 100] as const;
/** 가장 짧게 남기는 길이(`STRING_KEEPS` 의 끝). */
const SMALLEST_KEEP = 100;
/** 입력을 뺄 때 남기는 입력 JSON 의 앞부분. */
const PREVIEW_KEEP = 2_000;
/** 줄이지 않고 남기려는 칸(도구 이름 -> 입력의 칸 이름). */
const KEEP_WHOLE: Readonly<Record<string, string>> = { Bash: 'command' };

export function toolInputDetail(id: string, name: string, input: Record<string, unknown>): string {
  try {
    const full = JSON.stringify({ toolUseId: id, name, input });
    if (full.length <= TOOL_DETAIL_MAX) {
      return full;
    }
    const whole = KEEP_WHOLE[name];
    // 1) 긴 글을 칸마다 줄인다(지킬 칸은 그대로)
    for (const keep of STRING_KEEPS) {
      const out = shrunk(id, name, input, keep, whole);
      if (out.length <= TOOL_DETAIL_MAX) {
        return out;
      }
    }
    // 2) 지킬 칸이 너무 길다: 다른 글을 가장 짧게 줄이고 남은 자리만큼 그 칸을 줄인다
    const kept = whole === undefined ? undefined : input[whole];
    if (whole !== undefined && typeof kept === 'string') {
      const out = fitWhole(id, name, input, whole, kept);
      if (out !== null) {
        return out;
      }
    }
    // 3) 짧은 글·칸이 너무 많다: 입력을 빼고 앞부분만
    return JSON.stringify({ toolUseId: id, name, truncated: true, inputChars: full.length, inputPreview: full.slice(0, PREVIEW_KEEP) });
  } catch {
    // 직렬화할 수 없는 입력(순환 등) — 이벤트는 그래도 남긴다
    return JSON.stringify({ toolUseId: id, name, truncated: true });
  }
}

/** 입력의 `keep` 자보다 긴 글을 줄인 상세. `whole` 칸(입력 바로 아래)은 그대로 둔다. */
function shrunk(id: string, name: string, input: Record<string, unknown>, keep: number, whole: string | undefined, override?: string): string {
  const wrapper = { toolUseId: id, name, truncated: true, input };
  return JSON.stringify(wrapper, function (this: unknown, key: string, value: unknown) {
    if (this === input && key === whole) {
      return override ?? value;
    }
    if (this === wrapper || typeof value !== 'string' || value.length <= keep) {
      return value;
    }
    return cutString(value, keep);
  });
}

/** 지킬 칸을 남은 자리만큼 줄여 상한 안에 넣는다. 자리가 거의 없으면 null. */
function fitWhole(id: string, name: string, input: Record<string, unknown>, whole: string, value: string): string | null {
  const rest = shrunk(id, name, input, SMALLEST_KEEP, whole, '').length;
  let keep = TOOL_DETAIL_MAX - rest - 100; // 줄임 표시 자리
  // JSON 이스케이프(따옴표·줄바꿈 등)로 길어지면 넘친 만큼 더 줄여 다시 해 본다
  for (let i = 0; i < 4 && keep >= SMALLEST_KEEP; i++) {
    const out = shrunk(id, name, input, SMALLEST_KEEP, whole, cutString(value, keep));
    if (out.length <= TOOL_DETAIL_MAX) {
      return out;
    }
    keep -= out.length - TOOL_DETAIL_MAX + 100;
  }
  return null;
}

/** 글의 앞과 끝을 `keep` 자만큼(절반씩) 남기고 가운데를 줄인다. 줄인 자리에 원래 길이를 적는다. */
export function cutString(s: string, keep: number): string {
  if (s.length <= keep) {
    return s;
  }
  const head = Math.ceil(keep / 2);
  const tail = keep - head;
  return `${s.slice(0, head)}…(${s.length}자 중 가운데 ${s.length - keep}자 줄임)…${tail > 0 ? s.slice(-tail) : ''}`;
}
