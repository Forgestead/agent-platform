import { TERMINAL_TASK_STATES } from '../api/harness.ts';
import type { ChangedSentence, CommentState } from '../api/review.ts';
import type { HarnessTaskRow, ReviewCommentRow } from '../db/schema.ts';
import type { Sentence } from '../paper/manuscript.ts';
import type { CommentsInput } from './rebuttal-tools.ts';

/** 심사 의견의 계산(순수 함수). */

const flat = (t: string) => t.replace(/\s+/g, '');
/** 이보다 짧은 줄(번호, 이름, 구분선)은 빠져도 묻지 않는다. */
const MIN_LINE = 12;

/** 심사평에 없는 글을 의견이라고 했으면 그 번호. */
export function madeUp(letter: string, input: CommentsInput): number[] {
  const all = flat(letter);
  return input.comments.flatMap((c, i) => (all.includes(flat(c.quote)) ? [] : [i + 1]));
}

/** 어느 의견에도, 답할 것이 없다는 목록에도 들지 않은 줄. */
export function uncovered(letter: string, input: CommentsInput): string[] {
  const used = [...input.comments, ...input.skipped].map((c) => flat(c.quote)).filter((q) => q.length > 0);
  return letter.split(/\r?\n/).flatMap((line) => {
    let rest = flat(line);
    if (rest.length < MIN_LINE || used.some((q) => q.includes(rest))) {
      return [];
    }
    // 한 줄에 의견이 여럿이면 옮긴 것을 빼고 남은 글로 본다
    for (const q of used.filter((x) => x.length >= MIN_LINE / 2)) {
      rest = rest.replace(q, '');
    }
    // 여러 줄에 걸친 의견의 끝이 이 줄에서 시작하거나 끝난다
    const edge = used.some((q) => overlap(q, rest) >= rest.length * 0.7);
    return rest.length < MIN_LINE || edge ? [] : [line.trim()];
  });
}

/** `q` 의 끝과 `line` 의 앞, 또는 `line` 의 끝과 `q` 의 앞이 겹치는 길이. */
function overlap(q: string, line: string): number {
  for (let n = Math.min(q.length, line.length); n > 0; n--) {
    if (q.endsWith(line.slice(0, n)) || q.startsWith(line.slice(-n))) {
      return n;
    }
  }
  return 0;
}

/** 이만큼(빈칸 빼고) 이어서 같으면 옮긴 것으로 본다. */
const COPY_LENGTH = 30;

/** `text` 에 심사평의 문장이 그대로 있는가. */
export function copied(quote: string, text: string): boolean {
  const [q, t] = [flat(quote), flat(text)];
  const size = Math.min(COPY_LENGTH, q.length);
  if (size < MIN_LINE) {
    return false;
  }
  for (let i = 0; i + size <= q.length; i++) {
    if (t.includes(q.slice(i, i + size))) {
      return true;
    }
  }
  return false;
}

const NUMBER = /\d+(?:[.,]\d+)*/g;

/** 답변에 적었지만 자료 어디에도 없는 수. 한 자리 수(절, 표, 개수)는 보지 않는다. */
export function unknownNumbers(answer: string, sources: readonly string[]): string[] {
  const known = new Set(sources.flatMap((t) => t.match(NUMBER) ?? []));
  return [...new Set(answer.match(NUMBER) ?? [])].filter((n) => n.length > 1 && !known.has(n));
}

/** 낸 투고본에 없던 문장. */
export function changedSentences(before: readonly Sentence[], now: readonly Sentence[]): ChangedSentence[] {
  const had = new Set(before.map((s) => s.digest));
  return now.filter((s) => !had.has(s.digest)).map(({ path, section, line, text, digest }) => ({ path, section, line, text, digest }));
}

const reflected = (t: HarnessTaskRow) => t.state === 'MERGED' || t.state === 'CONCLUDED';

export function commentState(c: ReviewCommentRow, tasks: readonly HarnessTaskRow[]): CommentState {
  if (tasks.some((t) => !TERMINAL_TASK_STATES.includes(t.state))) {
    return 'WORKING';
  }
  const last = Math.max(0, ...tasks.filter(reflected).map((t) => t.updatedAt.getTime()));
  // 답을 쓴 뒤에 끝난 작업이 있으면 답을 다시 쓴다
  if (last > (c.answeredAt?.getTime() ?? 0)) {
    return 'READY';
  }
  return c.answer === '' || c.left !== '' ? 'OPEN' : c.confirmedAt === null ? 'ANSWERED' : 'CONFIRMED';
}
