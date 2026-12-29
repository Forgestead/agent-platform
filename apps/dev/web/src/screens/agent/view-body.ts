import type { IssueSessionView } from '@api/agent.ts';
import { type DesignGlance, type DesignQuestion, glanceOf, questionsOf, typeName } from '@forgestead/ui/design/brief.ts';

import { isActive, PR_STATES, stateName } from './view-base.ts';
import type { RiderView, StepView } from './view-steps.ts';

/** 작업 화면의 본문 계산: 단계 막대, 단계에 맞는 본문, 설계안과 변경 요약의 절 나누기(순수 함수, 시험한다). */

// ---------------------------------------------------------------- 단계 막대

export interface PhaseView {
  readonly k: 'design' | 'build' | 'verify' | 'merge';
  readonly n: string;
  /** '' · done · cur · cur wait · fail */
  readonly cls: string;
  readonly note: string;
}

const PHASES: readonly { readonly k: PhaseView['k']; readonly n: string; readonly steps: readonly string[] }[] = [
  { k: 'design', n: '설계', steps: ['ANALYZING', 'DESIGN_WAIT'] },
  { k: 'build', n: '개발', steps: ['FIXING'] },
  { k: 'verify', n: '검증', steps: ['VERIFYING', 'REVIEW_WAIT'] },
  { k: 'merge', n: '병합', steps: ['PUSHING', 'CI_WAIT', 'PR_REVIEWING', 'MERGE_WAIT', 'DONE'] },
];

/** 스테퍼의 칸을 네 단계로 묶는다. PR 만 올리고 끝나는 세션(`merges` = false)의 마지막 단계 이름은 「PR」 이다. */
export function phasesView(state: string, steps: readonly StepView[], merges: boolean): PhaseView[] {
  return PHASES.map((p) => {
    const mine = steps.filter((x) => p.steps.includes(x.k));
    const has = (cls: string) => mine.some((x) => x.cls.split(' ').includes(cls));
    const n = p.k === 'merge' && !merges ? 'PR' : p.n;
    if (has('fail')) {
      return { k: p.k, n, cls: 'fail', note: stateName(state) };
    }
    if (has('wait')) {
      return { k: p.k, n, cls: 'cur wait', note: '확인 필요' };
    }
    if (has('cur')) {
      return { k: p.k, n, cls: 'cur', note: stateName(state) };
    }
    if (mine.length > 0 && mine.every((x) => x.cls.startsWith('done'))) {
      return { k: p.k, n, cls: 'done', note: '완료' };
    }
    return { k: p.k, n, cls: '', note: isActive(state) ? '대기 중' : '' };
  });
}

/** 이 세션이 병합까지 가는지: PR 뒤 자동화 세션이거나, PR 을 올리기 전이고 지금 설정이 켜져 있다. */
export const goesToMerge = (s: Pick<IssueSessionView, 'state' | 'prAutomation' | 'prUrl'>, setting: boolean): boolean =>
  s.prAutomation === true || PR_STATES.has(s.state) || (setting && isActive(s.state) && !s.prUrl);

/** 단계 막대 위 아바타의 가로 위치(0~100%). 한 단계에 칸이 여럿이면 그 안에서 칸 순서대로 나아간다. */
export function riderOnPhases(v: Pick<RiderView, 'step' | 'frac'>, steps: readonly StepView[]): string {
  const p = PHASES.findIndex((x) => x.steps.includes(v.step));
  const mine = steps.filter((x) => PHASES[p]?.steps.includes(x.k));
  const at = mine.findIndex((x) => x.k === v.step);
  if (p < 0 || at < 0) {
    return '0%';
  }
  return `${(((p + (at + 0.5 + v.frac / 2) / mine.length) / PHASES.length) * 100).toFixed(2)}%`;
}

// ---------------------------------------------------------------- 본문

/** 본문에 무엇을 보일지: 읽을 설계안이 아직 없으면 활동 로그, 코드 수정까지는 설계안, 그 뒤는 변경 내용. */
export function bodyOf(s: Pick<IssueSessionView, 'state' | 'designText' | 'changeSummary'>): 'log' | 'design' | 'result' {
  const designing = ['NEW', 'PREPARING', 'ANALYZING', 'READY', 'DESIGN_WAIT', 'FIXING'].includes(s.state);
  if (s.changeSummary && !(designing && s.designText)) {
    return 'result';
  }
  return s.designText ? 'design' : 'log';
}

export interface DocSection {
  /** 절 제목(첫 절 앞의 글이면 '') */
  readonly title: string;
  /** 제목 줄을 뺀 본문 */
  readonly body: string;
}

/** 마크다운을 `#`·`##` 절로 나눈다. 코드 블록 안의 `#` 는 제목이 아니다. */
export function docSections(src: string): DocSection[] {
  const out: { title: string; lines: string[] }[] = [{ title: '', lines: [] }];
  let code = false;
  for (const l of src.replace(/\r/g, '').split('\n')) {
    if (l.startsWith('```')) {
      code = !code;
    }
    const m = code ? null : /^#{1,2}\s+(.*)$/.exec(l);
    if (m !== null) {
      out.push({ title: (m[1] ?? '').trim(), lines: [] });
    } else {
      out[out.length - 1]?.lines.push(l);
    }
  }
  return out.map((x) => ({ title: x.title, body: x.lines.join('\n').trim() })).filter((x) => x.title !== '' || x.body !== '');
}

/** 절을 다시 마크다운으로 */
export const sectionsText = (list: readonly DocSection[]): string =>
  list.map((x) => (x.title === '' ? x.body : `## ${x.title}\n${x.body}`)).join('\n\n');

export interface DesignView {
  /** 먼저 읽을 것: 수정 설계, 영향, 모르는 절 */
  readonly lead: string;
  /** 사용자에게 묻는 것(「없음」이면 '') */
  readonly questions: string;
  /** 묻는 것을 선택지로 읽은 것. 모양이 다르면 null 이고 `questions` 를 글로 보인다 */
  readonly choices: readonly DesignQuestion[] | null;
  /** 표와 그림으로 보일 「한눈에」. 없거나 읽지 못하면 null 이고 `lead` 를 본문으로 보인다 */
  readonly glance: DesignGlance | null;
  /** 작업 유형의 이름(기능 추가, 버그 수정) */
  readonly type: string | null;
  /** 접어 두는 것: 원인, 검증 방법, 작업 유형, 근거 문서 */
  readonly folded: readonly DocSection[];
}

const LEAD_ORDER = [/수정 설계/, /영향|위험/];
const GLANCE = '한눈에';
const FOLDED = /^(작업 유형|원인|검증 방법|근거 문서)/;

/** 설계안을 읽는 순서로 나눈다. 정해진 틀(`## 수정 설계`)이 아니면 쓰인 그대로 다 보인다. 어떤 절도 빠뜨리지 않는다. */
export function designView(src: string): DesignView {
  const all = docSections(src);
  const ask = all.filter((x) => x.title.startsWith('확인 필요'));
  const questions = ask
    .map((x) => x.body)
    .filter((b) => b !== '' && !/^[-*\s]*없음[.\s]*$/.test(b))
    .join('\n\n');
  const at = all.find((x) => x.title === GLANCE);
  const glance = at === undefined ? null : glanceOf(at.body);
  const type = typeName(all.find((x) => x.title === '작업 유형')?.body ?? '');
  const extra = { questions, choices: questions === '' ? null : questionsOf(questions), glance, type };
  const rest = all.filter((x) => !ask.includes(x) && (glance === null || x !== at));
  if (!rest.some((x) => /수정 설계/.test(x.title))) {
    return { ...extra, lead: sectionsText(rest), folded: [] };
  }
  const folded = rest.filter((x) => FOLDED.test(x.title));
  const rank = (x: DocSection) => {
    const i = LEAD_ORDER.findIndex((r) => r.test(x.title));
    return i < 0 ? LEAD_ORDER.length : i;
  };
  const lead = rest.filter((x) => !folded.includes(x)).sort((a, b) => rank(a) - rank(b));
  return { ...extra, lead: sectionsText(lead), folded };
}

/** 화면만 쓰는 「한눈에」를 뺀 설계안(다른 곳에 글로 넘길 때) */
export const withoutGlance = (src: string): string => sectionsText(docSections(src).filter((x) => x.title !== GLANCE));

/** 변경 요약: 커밋 메시지와 작업 세션이 스스로 확인한 결과는 접어 둔다. */
export function summaryView(src: string): { readonly lead: string; readonly folded: readonly DocSection[] } {
  const all = docSections(src);
  const folded = all.filter((x) => /^(커밋 메시지|검증 결과)/.test(x.title));
  return { lead: sectionsText(all.filter((x) => !folded.includes(x))), folded };
}

export interface CheckRow {
  readonly name: string;
  readonly text: string;
  readonly cls: 'ok' | 'err' | 'gray';
}

/** 검증 보고(`## 봇 검사`, `## 독립 리뷰`)의 결론 두 줄. 보고가 없으면 빈 목록. */
export function verifyRows(report: string | null): CheckRow[] {
  if (!report?.includes('## 봇 검사')) {
    return [];
  }
  const i = report.indexOf('\n## 독립 리뷰');
  const checks = i < 0 ? report : report.slice(0, i);
  const rows: CheckRow[] = [
    /^- \[FAIL\]/m.test(checks)
      ? { name: '자동 검사', text: '실패', cls: 'err' }
      : /^- \[OK\]/m.test(checks)
        ? { name: '자동 검사', text: '통과', cls: 'ok' }
        : { name: '자동 검사', text: '실행하지 않음', cls: 'gray' },
  ];
  if (i >= 0) {
    const [head = '', ...lines] = report.slice(i + 1).split('\n');
    // 서버가 판정을 읽지 못했으면 제목에 적어 둔다. 읽었으면 PASS 나 FAIL 로 시작하는 첫 줄이 판정이다
    const verdict = head.includes('판정 불명')
      ? undefined
      : lines
          .map((l) => /^[^A-Za-z]*(PASS|FAIL)/i.exec(l)?.[1])
          .find(Boolean)
          ?.toUpperCase();
    rows.push(
      verdict === 'PASS'
        ? { name: '독립 리뷰', text: '통과', cls: 'ok' }
        : verdict === 'FAIL'
          ? { name: '독립 리뷰', text: '수정 필요', cls: 'err' }
          : { name: '독립 리뷰', text: '결과를 읽지 못함', cls: 'gray' },
    );
  }
  return rows;
}
