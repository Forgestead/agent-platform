import { countChars } from '../api/reading.ts';
import { timecode } from '../api/timecode.ts';
import type { EpisodeVisual } from '../api/visual.ts';
import type { Timeline } from './timeline.ts';

/**
 * 자막(SRT)과 유튜브 챕터. 내레이션 글과 시간표를 알고 있으니 음성 인식 없이 만든다.
 * 박자 하나는 문장으로 나누고, 박자의 음성 길이를 문장의 글자 수 비율로 나눠 준다.
 */

/** 자막 한 줄에 이 글자(공백 포함)를 넘기면 문장 안에서 쉼표나 띄어쓰기로 나눈다. */
const MAX_CUE_CHARS = 42;

export interface CaptionCue {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export function splitSentences(text: string): string[] {
  const sentences = text
    .split(/(?<=[.!?。…])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return sentences.flatMap((s) => wrap(s));
}

/** 긴 문장을 쉼표, 띄어쓰기에서 나눈다(조각마다 `MAX_CUE_CHARS` 아래로). */
function wrap(sentence: string): string[] {
  if (sentence.length <= MAX_CUE_CHARS) {
    return [sentence];
  }
  const out: string[] = [];
  let rest = sentence;
  while (rest.length > MAX_CUE_CHARS) {
    const head = rest.slice(0, MAX_CUE_CHARS + 1);
    const cut = Math.max(head.lastIndexOf(', '), head.lastIndexOf(' '));
    const at = cut > MAX_CUE_CHARS / 3 ? cut + 1 : MAX_CUE_CHARS;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest.length > 0) {
    out.push(rest);
  }
  return out;
}

export function captionCues(visual: EpisodeVisual, timeline: Timeline): CaptionCue[] {
  const cues: CaptionCue[] = [];
  visual.scenes.forEach((scene, i) => {
    scene.beats.forEach((beat, k) => {
      const time = timeline.scenes[i]!.beats[k]!;
      const parts = splitSentences(beat.say);
      const weights = parts.map((p) => Math.max(1, countChars(p)));
      const total = weights.reduce((a, b) => a + b, 0);
      let t = time.start;
      parts.forEach((text, j) => {
        const d = (time.speech * weights[j]!) / total;
        cues.push({ start: t, end: t + d, text });
        t += d;
      });
    });
  });
  return cues;
}

function srtTime(sec: number): string {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor(ms / 60_000) % 60;
  const s = Math.floor(ms / 1000) % 60;
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms % 1000, 3)}`;
}

export function toSrt(cues: readonly CaptionCue[]): string {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n');
}

export interface Chapter {
  readonly start: number;
  readonly title: string;
}

/**
 * 유튜브 챕터: 제목이 있는 장면마다 하나(같은 제목이 이어지면 하나로). 첫 챕터는 0:00 이어야 하므로 첫 장면 챕터를
 * 0 으로 당긴다. 유튜브는 챕터가 셋 이상이고 모두 10초 이상일 때만 챕터로 보여 주므로 그렇지 않으면 빈 목록이다.
 */
export function chapters(timeline: Timeline): Chapter[] {
  const list: Chapter[] = [];
  for (const scene of timeline.scenes) {
    if (scene.heading !== null && list.at(-1)?.title !== scene.heading) {
      list.push({ start: list.length === 0 ? 0 : scene.start, title: scene.heading });
    }
  }
  const ends = [...list.slice(1).map((c) => c.start), timeline.total];
  const longEnough = list.every((c, i) => ends[i]! - c.start >= 10);
  return list.length >= 3 && longEnough ? list : [];
}

/** 설명란에 붙이는 챕터 줄(`0:00 제목`). */
export function chapterLines(list: readonly Chapter[]): string {
  return list.map((c) => `${timecode(Math.floor(c.start))} ${c.title}`).join('\n');
}
