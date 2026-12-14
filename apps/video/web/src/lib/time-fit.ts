import type { ScenesData, ScriptData, ScriptSection } from '@api/stage-data.ts';
import { millis } from '@api/timecode.ts';

/**
 * 시간 맞춤 표시의 계산(화면만, 기록은 그대로). 서버는 대본의 넘침만 본다 — 여기서는 모자란 쪽과 장면 합을 본다.
 * 기준값(절반, 10%)은 어림이다: 실제 기록에서 얼마나 잦은지 본 뒤 저장 때 검사로 옮길지 정한다.
 */

/** 읽는 시간이 배정한 초의 이 비율 아래면 「여유」로 적는다. */
export const SLACK_RATIO = 0.5;
/** 구성의 장면 초 합이 대본의 구성 초와 이 폭(%)을 넘게 다르면 주의로 적는다. */
export const SCENE_FIT_PERCENT = 10;

/** 대본 전체의 말 없는 시간(초): 배정 합 - 읽는 시간 합. 읽는 시간이 더 길면 0. */
export function silentSeconds(script: Pick<ScriptData, 'totalSec' | 'readingTotalSec'>): number {
  return Math.max(0, round1(script.totalSec - script.readingTotalSec));
}

/**
 * 구성의 여유(초): 읽는 시간이 배정의 절반 아래일 때 남는 시간, 아니면 null.
 * 화면만 보여 주는 구간일 수 있어 오류가 아니다(화면은 회색으로 적는다).
 */
export function slackSeconds(section: Pick<ScriptSection, 'seconds' | 'readingSec'>): number | null {
  if (section.seconds <= 0 || section.readingSec >= section.seconds * SLACK_RATIO) {
    return null;
  }
  return round1(section.seconds - section.readingSec);
}

/** 구성 하나의 장면 초 합과 대본 구성 초. */
export interface SectionFit {
  readonly id: string;
  readonly name: string;
  readonly scriptSec: number;
  readonly sceneSec: number;
  /** 이 구성에 붙은 장면 수. */
  readonly scenes: number;
  /** 장면 합 - 대본(초). */
  readonly diffSec: number;
  /** 허용 폭을 넘게 다르다. */
  readonly off: boolean;
}

export interface ScenesFit {
  /** 대본의 구성 순서대로. 장면이 구성을 하나도 가리키지 않으면 비어 있다(견줄 수 없다). */
  readonly sections: readonly SectionFit[];
  /** 구성을 가리키지 않거나 대본에 없는 구성을 가리키는 장면. */
  readonly unassigned: { readonly scenes: number; readonly seconds: number };
  /** 장면 전체 합과 대본 전체. */
  readonly total: { readonly scriptSec: number; readonly sceneSec: number; readonly diffSec: number; readonly off: boolean };
}

/** 장면 초 합을 대본과 견준다: 구성별, 전체. */
export function scenesFit(scenes: ScenesData, script: ScriptData): ScenesFit {
  const known = new Set(script.sections.map((s) => s.id));
  const sums = new Map<string, { ms: number; scenes: number }>();
  // 밀리초 정수로 더하고 반올림은 마지막에 한 번(장면마다 먼저 반올림하면 7.25초 x 40 이 292초가 된다)
  let looseMs = 0;
  let looseCount = 0;
  for (const scene of scenes.scenes) {
    const ms = millis(scene.seconds);
    if (scene.sectionId === null || !known.has(scene.sectionId)) {
      looseMs += ms;
      looseCount++;
      continue;
    }
    const sum = sums.get(scene.sectionId) ?? { ms: 0, scenes: 0 };
    sums.set(scene.sectionId, { ms: sum.ms + ms, scenes: sum.scenes + 1 });
  }
  const sections =
    sums.size === 0
      ? []
      : script.sections.map((s) => {
          const sum = sums.get(s.id) ?? { ms: 0, scenes: 0 };
          return { id: s.id, name: s.name, scenes: sum.scenes, ...compare(round1(sum.ms / 1000), s.seconds) };
        });
  return {
    sections,
    unassigned: { scenes: looseCount, seconds: round1(looseMs / 1000) },
    total: compare(scenes.totalSec, script.totalSec),
  };
}

function compare(sceneSec: number, scriptSec: number): { scriptSec: number; sceneSec: number; diffSec: number; off: boolean } {
  const diffSec = round1(sceneSec - scriptSec);
  // 0.1초 단위 정수로 견준다: |차이| * 100 > 대본 * 10(%)
  const off = Math.round(Math.abs(diffSec) * 10) * 100 > Math.round(scriptSec * 10) * SCENE_FIT_PERCENT;
  return { scriptSec, sceneSec, diffSec, off };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
