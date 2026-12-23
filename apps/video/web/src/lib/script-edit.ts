import { SCRIPT_EDIT_LIMITS } from '@api/limits.ts';
import { CHARS_PER_SECOND, countChars } from '@api/reading.ts';
import type { ScriptSection } from '@api/stage-data.ts';

/**
 * 대본 직접 고치기의 화면 계산: 구성마다 고친 글(초는 입력 칸 글 그대로), 바로 보이는 읽는 시간과 넘침, 보낼 값.
 * 서버(`stage/script-edit.ts`)와 같은 상한(`SCRIPT_EDIT_LIMITS`)으로 먼저 거른다. 최종 검사는 서버가 한다.
 */
export interface SectionDraft {
  readonly narration: string;
  readonly onScreenText: string;
  /** 입력 칸의 글(숫자가 아닐 수 있다). */
  readonly seconds: string;
}

export function draftsOf(sections: readonly ScriptSection[]): Record<string, SectionDraft> {
  return Object.fromEntries(
    sections.map((s) => [s.id, { narration: s.narration, onScreenText: s.onScreenText, seconds: String(s.seconds) }]),
  );
}

export interface SectionPreview {
  readonly readingSec: number;
  /** 입력한 초(읽지 못하면 null). */
  readonly seconds: number | null;
  readonly overflow: boolean;
  readonly changed: boolean;
}

/** 고친 글로 다시 잰 읽는 시간(0.1초 반올림, 서버와 같은 셈). */
export function previewOf(section: ScriptSection, draft: SectionDraft, charsPerSec = CHARS_PER_SECOND): SectionPreview {
  const readingSec = Math.round((countChars(draft.narration) / charsPerSec) * 10) / 10;
  const seconds = /^\d+$/.test(draft.seconds.trim()) ? Number(draft.seconds.trim()) : null;
  return {
    readingSec,
    seconds,
    overflow: seconds !== null && readingSec > seconds,
    changed:
      draft.narration.trim() !== section.narration ||
      draft.onScreenText.trim() !== section.onScreenText ||
      draft.seconds.trim() !== String(section.seconds),
  };
}

export type EditPayload = { readonly id: string; readonly narration: string; readonly onScreenText: string; readonly seconds: number };

export type EditCheck =
  | { readonly ok: true; readonly sections: readonly EditPayload[]; readonly changed: number }
  | { readonly ok: false; readonly reason: string; readonly changed: number };

/** 보낼 값을 만든다. 처음 걸린 구성의 이유를 돌려준다(바뀐 구성이 없어도 거른다). */
export function editCheck(sections: readonly ScriptSection[], drafts: Readonly<Record<string, SectionDraft>>): EditCheck {
  const { secondsMax, narrationMax, onScreenTextMax } = SCRIPT_EDIT_LIMITS;
  const out: EditPayload[] = [];
  let changed = 0;
  let reason: string | null = null;
  for (const s of sections) {
    const d = drafts[s.id] ?? { narration: s.narration, onScreenText: s.onScreenText, seconds: String(s.seconds) };
    const p = previewOf(s, d);
    if (p.changed) {
      changed++;
    }
    const label = `「${s.name}」`;
    const narration = d.narration.trim();
    const onScreenText = d.onScreenText.trim();
    if (reason === null) {
      if (p.seconds === null || p.seconds < 1 || p.seconds > secondsMax) {
        reason = `${label} 구성의 초는 1~${secondsMax} 사이의 정수로 넣으세요.`;
      } else if (narration === '') {
        reason = `${label} 구성의 내레이션이 비었습니다.`;
      } else if ([...narration].length > narrationMax) {
        reason = `${label} 구성의 내레이션은 ${narrationMax}자까지입니다.`;
      } else if ([...onScreenText].length > onScreenTextMax) {
        reason = `${label} 구성의 화면 텍스트는 ${onScreenTextMax}자까지입니다.`;
      }
    }
    out.push({ id: s.id, narration, onScreenText, seconds: p.seconds ?? 0 });
  }
  if (reason !== null) {
    return { ok: false, reason, changed };
  }
  if (changed === 0) {
    return { ok: false, reason: '바뀐 것이 없습니다.', changed };
  }
  return { ok: true, sections: out, changed };
}
