/**
 * 설계안의 `## 한눈에` 와 `## 확인 필요` 를 화면이 그릴 칸으로 읽는다(순수 함수, 시험한다).
 * 에이전트는 그림을 그리지 않고 `- 칸 | 칸 | 칸` 줄만 적는다. 읽지 못한 묶음은 버리지 않고 `rest` 로 돌려줘 글로 보이게 한다.
 */

export type ChangeKind = '새로' | '수정' | '삭제' | '그대로';
export type Place = '위' | '왼쪽' | '가운데' | '오른쪽' | '아래' | '창';
export type Shape = '지도' | '표' | '목록' | '입력' | '버튼' | '차트' | '글';

export interface ChangeRow {
  readonly what: string;
  readonly now: string;
  readonly next: string;
}
export interface ScreenArea {
  readonly place: Place;
  readonly name: string;
  /** 이름 뒤의 `(새로)`, `(수정)` */
  readonly kind: ChangeKind | null;
  readonly shape: Shape;
  readonly items: readonly string[];
}
export interface FlowStep {
  readonly what: string;
  readonly where: string;
  readonly kind: ChangeKind;
}
export interface FileRow {
  readonly group: string;
  readonly path: string;
  readonly kind: ChangeKind;
  readonly what: string;
}
export interface DesignGlance {
  readonly conclusion: string;
  readonly changes: readonly ChangeRow[];
  /** 그릴 화면의 이름(`### 화면: 이름`). 없으면 '' */
  readonly screenName: string;
  readonly screen: readonly ScreenArea[];
  readonly flow: readonly FlowStep[];
  readonly files: readonly FileRow[];
  readonly cautions: readonly string[];
  /** 모양이 달라 그리지 못한 묶음 */
  readonly rest: readonly { readonly title: string; readonly body: string }[];
}

export interface QuestionOption {
  readonly label: string;
  readonly effect: string;
  readonly recommended: boolean;
}
export interface DesignQuestion {
  readonly title: string;
  readonly why: string;
  readonly options: readonly QuestionOption[];
}

const KINDS: readonly string[] = ['새로', '수정', '삭제', '그대로'] satisfies ChangeKind[];
const PLACES: readonly string[] = ['위', '왼쪽', '가운데', '오른쪽', '아래', '창'] satisfies Place[];
const SHAPES: readonly string[] = ['지도', '표', '목록', '입력', '버튼', '차트', '글'] satisfies Shape[];
const isKind = (s: string | undefined): s is ChangeKind => s !== undefined && KINDS.includes(s);
const isPlace = (s: string | undefined): s is Place => s !== undefined && PLACES.includes(s);
const isShape = (s: string | undefined): s is Shape => s !== undefined && SHAPES.includes(s);

interface Group {
  readonly title: string;
  readonly body: string;
}

/** `### 제목` 으로 나눈다. 첫 제목 앞의 글은 제목이 빈 묶음이다. */
function groupsOf(body: string): Group[] {
  const out: { title: string; lines: string[] }[] = [{ title: '', lines: [] }];
  for (const line of body.replace(/\r/g, '').split('\n')) {
    const title = /^###\s+(.+?)\s*#*$/.exec(line)?.[1];
    if (title === undefined) {
      out.at(-1)?.lines.push(line);
    } else {
      out.push({ title, lines: [] });
    }
  }
  return out.map((g) => ({ title: g.title, body: g.lines.join('\n').trim() })).filter((g) => g.title !== '' || g.body !== '');
}

/** 모든 줄이 `- ` 항목이면 그 글들, 아니면 null */
function bullets(body: string): string[] | null {
  const lines = body.split('\n').filter((l) => l.trim() !== '');
  const items = lines.map((l) => /^[-*]\s+(.+)$/.exec(l)?.[1]?.trim());
  return items.length > 0 && items.every((x) => x !== undefined) ? (items as string[]) : null;
}

/** 줄마다 칸으로 나눠 읽는다. 하나라도 읽지 못하면 null(묶음을 통째로 글로 보인다). 넘치는 칸은 마지막 칸에 붙인다. */
function rows<T>(body: string, columns: number, read: (cells: readonly string[]) => T | null): T[] | null {
  const out: T[] = [];
  for (const line of bullets(body) ?? []) {
    const all = line.split(/\s+\|\s+/).map((c) => c.trim());
    const cells = all.length > columns ? [...all.slice(0, columns - 1), all.slice(columns - 1).join(' | ')] : all;
    const row = cells.length < columns || cells.includes('') ? null : read(cells);
    if (row === null) {
      return null;
    }
    out.push(row);
  }
  return out.length > 0 ? out : null;
}

const MARK = /\s*\((새로|수정|삭제|그대로)\)$/;

/** `자리 | 이름 | 모양 | 담는 내용`. 에이전트가 이름과 모양을 바꿔 적거나 `(새로)` 를 줄 끝에 붙여도 읽는다. */
function areaOf([place, second = '', third = '', text = '']: readonly string[]): ScreenArea | null {
  const kind = [second, third, text].map((c) => MARK.exec(c)?.[1]).find(isKind) ?? null;
  const a = second.replace(MARK, '');
  const b = third.replace(MARK, '');
  const [name, shape] = isShape(b) ? [a, b] : [b, a];
  if (!isPlace(place) || !isShape(shape)) {
    return null;
  }
  const items = text
    .replace(MARK, '')
    .split(/,\s+/)
    .map((x) => x.trim())
    .filter((x) => x !== '');
  return { place, name, kind, shape, items };
}

const NOTHING = /^[-*\s]*(없음|없습니다|해당 없음)[.\s]*$/;

/** `## 한눈에` 의 본문. 결론이나 달라지는 점을 읽지 못하면 null(화면은 앞 판처럼 글로 보인다). */
export function glanceOf(body: string): DesignGlance | null {
  let conclusion = '';
  let changes: ChangeRow[] | null = null;
  let screenName = '';
  let screen: ScreenArea[] | null = null;
  let flow: FlowStep[] | null = null;
  let files: FileRow[] | null = null;
  let cautions: string[] | null = null;
  const rest: Group[] = [];
  for (const g of groupsOf(body)) {
    if (g.body === '' || NOTHING.test(g.body)) {
      continue;
    }
    let read: unknown = null;
    if (g.title === '결론' && conclusion === '') {
      read = conclusion = g.body.replace(/\s*\n\s*/g, ' ');
    } else if (g.title === '달라지는 점' && changes === null) {
      read = changes = rows(g.body, 3, ([what = '', now = '', next = '']) => ({ what, now, next }));
    } else if (/^화면(\s*:|$)/.test(g.title) && screen === null) {
      read = screen = rows(g.body, 4, areaOf);
      screenName = screen === null ? '' : g.title.replace(/^화면\s*:?\s*/, '');
    } else if (g.title === '흐름' && flow === null) {
      read = flow = rows(g.body, 3, ([what = '', where = '', kind]) => (isKind(kind) ? { what, where, kind } : null));
    } else if (g.title === '바뀌는 파일' && files === null) {
      read = files = rows(g.body, 4, ([group = '', path = '', kind, what = '']) => (isKind(kind) ? { group, path, kind, what } : null));
    } else if (g.title === '주의할 점' && cautions === null) {
      read = cautions = bullets(g.body);
    }
    if (read === null) {
      rest.push(g);
    }
  }
  return conclusion === '' || changes === null
    ? null
    : { conclusion, changes, screenName, screen: screen ?? [], flow: flow ?? [], files: files ?? [], cautions: cautions ?? [], rest };
}

/** `## 확인 필요` 의 본문을 질문과 선택지로. 하나라도 모양이 다르면 null(글로 보인다). */
export function questionsOf(body: string): readonly DesignQuestion[] | null {
  const out: DesignQuestion[] = [];
  for (const g of groupsOf(body)) {
    const lines = g.body.split('\n').filter((l) => l.trim() !== '');
    const first = lines.findIndex((l) => /^[-*]\s/.test(l));
    if (g.title === '' || first < 0) {
      return null;
    }
    const options = rows(lines.slice(first).join('\n'), 2, ([name = '', effect = '']) => {
      const label = name.replace(/\s*\(추천\)$/, '');
      return { label, effect, recommended: label !== name };
    });
    if (options === null || options.length < 2 || options.filter((o) => o.recommended).length > 1) {
      return null;
    }
    out.push({ title: g.title, why: lines.slice(0, first).join(' ').trim(), options });
  }
  return out.length > 0 ? out : null;
}

/** 질문마다 고른 선택지의 번호. 고르지 않았으면 추천, 추천이 없으면 null */
export const pickedOf = (questions: readonly DesignQuestion[], picks: Readonly<Record<number, number>>): readonly (number | null)[] =>
  questions.map((q, i) => {
    const at = picks[i] ?? q.options.findIndex((o) => o.recommended);
    return at < 0 ? null : at;
  });

/** 고른 답을 에이전트에게 보낼 글. 고른 것이 없으면 '' */
export function answersText(questions: readonly DesignQuestion[], picks: Readonly<Record<number, number>>): string {
  const at = pickedOf(questions, picks);
  const lines = questions.flatMap((q, i) => {
    const o = q.options[at[i] ?? -1];
    return o === undefined ? [] : [`- ${q.title} → ${o.label}`];
  });
  return lines.length === 0 ? '' : `확인 필요에 대한 답:\n${lines.join('\n')}`;
}

const TYPES: Readonly<Record<string, string>> = {
  feature: '기능 추가',
  fix: '버그 수정',
  refactor: '리팩터링',
  doc: '문서',
  hotfix: '긴급 수정',
};
/** 「작업 유형」 절의 첫 단어를 사람이 읽는 말로. 모르면 null */
export const typeName = (body: string): string | null => TYPES[/^[\s*`]*([a-z]+)/i.exec(body)?.[1]?.toLowerCase() ?? ''] ?? null;
