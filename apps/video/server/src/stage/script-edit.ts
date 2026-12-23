import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { SCRIPT_EDIT_LIMITS } from '../api/limits.ts';
import type { ScriptData } from '../api/stage-data.ts';
import type { ScriptSectionInput } from './reading-time.ts';

/**
 * 대본 직접 고치기(사람이 화면에서): 구성의 틀(id, 이름, 차례)은 그대로 두고 내레이션, 화면 글, 초만 바꾼다.
 * 상한은 `save_script` 도구의 입력 검사와 같은 값(`SCRIPT_EDIT_LIMITS`)이다. 검사에 걸리면 한국어 이유로 400.
 */
export interface ScriptSectionEdit {
  readonly id: string;
  readonly narration: string;
  readonly onScreenText: string;
  readonly seconds: number;
}

export function applyScriptEdits(current: ScriptData, edits: readonly ScriptSectionEdit[]): ScriptSectionInput[] {
  const ids = current.sections.map((s) => s.id);
  if (edits.length !== ids.length || edits.some((e, i) => e.id !== ids[i])) {
    throw new InputError('구성의 틀(구성 id와 차례)은 바꿀 수 없습니다. 구성을 더하거나 빼려면 피드백으로 수정하세요.');
  }
  const { secondsMax, narrationMax, onScreenTextMax } = SCRIPT_EDIT_LIMITS;
  const next = current.sections.map((s, i) => {
    const e = edits[i]!;
    const narration = e.narration.trim();
    const onScreenText = e.onScreenText.trim();
    const label = `「${s.name}」`;
    if (!Number.isInteger(e.seconds) || e.seconds < 1 || e.seconds > secondsMax) {
      throw new InputError(`${label} 구성의 초는 1~${secondsMax} 사이의 정수로 넣으세요.`);
    }
    if (narration === '') {
      throw new InputError(`${label} 구성의 내레이션이 비었습니다.`);
    }
    if ([...narration].length > narrationMax) {
      throw new InputError(`${label} 구성의 내레이션은 ${narrationMax}자까지입니다.`);
    }
    if ([...onScreenText].length > onScreenTextMax) {
      throw new InputError(`${label} 구성의 화면 텍스트는 ${onScreenTextMax}자까지입니다.`);
    }
    return { id: s.id, name: s.name, seconds: e.seconds, narration, onScreenText };
  });
  const same = next.every((n, i) => {
    const s = current.sections[i]!;
    return n.seconds === s.seconds && n.narration === s.narration && n.onScreenText === s.onScreenText;
  });
  if (same) {
    throw new InputError('바뀐 것이 없습니다.');
  }
  return next;
}
