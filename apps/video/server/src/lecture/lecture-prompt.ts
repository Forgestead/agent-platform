import { type CheckFinding, findingText } from '../api/check.ts';
import { EPISODE_MAX_SEC, EPISODE_MIN_SEC, EPISODES_MAX } from '../api/lecture.ts';
import { BOX_SHAPES, CHART_KINDS, type EpisodeVisual, STAGE_COLS, STAGE_ROWS, TEXT_STYLES, TONES } from '../api/visual.ts';
import type { AssetRow, EpisodeRow, ProjectRow } from '../db/schema.ts';
import { BRIEFS_MAX_CHARS } from '../jobs/prompts.ts';
import { formatSeconds } from '../stage/markdown.ts';

/**
 * 강의 영상 작업의 프롬프트(설계 `docs/specs/2026-12-21-lecture-video.md`). 시스템 덧붙임에 규칙, 정리 노트 전문,
 * 강의자료 목록과 분석, (편 작업이면) 화면 설계 언어와 다른 편 목록을 싣는다.
 */

export interface LecturePromptContext {
  readonly project: ProjectRow;
  readonly notes: readonly { readonly row: AssetRow; readonly text: string }[];
  readonly materials: readonly AssetRow[];
  readonly episodes: readonly EpisodeRow[];
  readonly charsPerSec: number;
}

const RULES = [
  '# Video Agent 강의 영상 작업 규칙',
  '',
  '너는 대학원 강의 정리 노트로 유튜브 강의 영상(시각적으로 설명하는 AI 강의 영상)을 만든다. 작업 디렉터리는 이 프로젝트 폴더다.',
  '',
  '- 파일을 만들거나 고치지 않는다(쓰기 도구가 없다). 결과는 맞춤 도구(mcp__lecture__*)로만 기록한다.',
  '- 마지막 답은 5줄 이내로 짧게 쓴다(무엇을 기록했는지만).',
  '- 내용의 근거는 정리 노트다. 노트에 없는 사실을 지어내지 않는다. 노트가 틀린 듯하면 노트대로 쓰되 단정하지 않는다.',
  '- 강의자료(materials/)는 이해를 돕는 참고로만 읽는다. 공개 영상이라 자료의 그림, 표, 문장을 그대로 옮기지 않고 새로 그리고 새로 쓴다.',
  '- 교수 이름, 학교 이름, 시험 이야기(「시험에 나온다」 등)는 영상에 넣지 않는다. 일반 시청자를 위한 강의로 쓴다.',
];

export function lectureSystemAppend(ctx: LecturePromptContext, withVisualGuide: boolean): string {
  const parts = [RULES.join('\n'), notesBlock(ctx.notes), materialsBlock(ctx.materials)];
  if (withVisualGuide) {
    parts.push(visualGuide(ctx.charsPerSec));
  }
  if (ctx.episodes.length > 0) {
    parts.push(
      [
        '# 편 목록',
        '',
        ...ctx.episodes.map(
          (e) => `${e.number}. ${e.title} (목표 ${formatSeconds(e.targetSec)}) - ${e.goal}\n   다룰 절: ${e.covers.join(', ')}`,
        ),
      ].join('\n'),
    );
  }
  return parts.join('\n\n');
}

function notesBlock(notes: LecturePromptContext['notes']): string {
  let left = BRIEFS_MAX_CHARS * 2;
  const out = ['# 정리 노트(briefs/)'];
  for (const { row, text } of notes) {
    const body =
      text.length > left ? `${text.slice(0, Math.max(0, left))}\n\n(뒤를 잘랐다. 나머지는 briefs/${row.file} 를 Read 로 읽는다.)` : text;
    left -= body.length;
    out.push(`## briefs/${row.file}`, ...(row.comment === null ? [] : [`사람의 코멘트: ${row.comment}`]), body);
  }
  return out.join('\n\n');
}

export function materialsBlock(materials: readonly AssetRow[]): string {
  if (materials.length === 0) {
    return '# 강의자료\n\n없음';
  }
  const lines = materials.map((m) => {
    const summary = m.analysis === null ? '(분석 없음, 필요하면 Read 로 읽는다)' : m.analysis.summary;
    return `- 자료 ${m.id}: materials/${m.file}${m.pages === null ? '' : `, ${m.pages}쪽`}. ${summary}`;
  });
  return ['# 강의자료(참고로만)', '', ...lines].join('\n');
}

/** 화면 설계 언어 안내(편 작업). 모양은 `visual-schema.ts`, 검사는 `visual-check.ts` 와 같아야 한다. */
export function visualGuide(charsPerSec: number): string {
  return [
    '# 화면 설계 언어(save_episode_visual)',
    '',
    `화면은 ${STAGE_COLS} x ${STAGE_ROWS} 칸이다(x 0~${STAGE_COLS}, y 0~${STAGE_ROWS}). 장면 제목(heading)이 있으면 y 1 아래에, 바닥 0.25칸은 비운다.`,
    '서버가 맨 앞에 제목 화면을 붙인다. 장면은 요소(elements)와 박자(beats)로 되어 있다.',
    '',
    '## 요소(id 는 영문 소문자로 시작, 장면 안에서 겹치지 않게)',
    '',
    `- text: at, size, text(**굵게**, \`코드\`, 줄바꿈 \\n), style(${TEXT_STYLES.join(', ')}), align(left, center)`,
    '- bullets: at, size, items(8개까지). 항목 하나는 <id>.<번호>(1부터)',
    `- box: at, size, label, sub(작은 둘째 줄), tone, shape(${BOX_SHAPES.join(', ')}). 개념, 장치, 계층을 그린다`,
    '- arrow: from, to(요소나 부분 id), label, tone, dashed. 자리는 서버가 두 요소 사이에 긋는다',
    '- grid: at, size, rows(칸 글 2차원), tones(칸 색, rows 와 같은 모양, null 은 기본), colLabels, rowLabels.',
    '  배열, 디스크 줄무늬, 메모리 블록, 행렬에 쓴다. 부분: <id>.r<줄>, <id>.c<칸>, <id>.r<줄>c<칸>(1부터)',
    '- table: at, size, header, rows. 줄 하나는 <id>.r<번호>',
    '- formula: at, size, tex(KaTeX). 수식은 이것으로만 쓴다',
    `- chart: at, size, chart(${CHART_KINDS.join(', ')}), labels, series(name, values, tone), unit. 계열 하나는 <id>.s<번호>`,
    '- code: at, size, code',
    `- tone: ${TONES.join(', ')}`,
    '',
    '## 박자',
    '',
    '- say: 이 박자의 내레이션(1~3문장). 읽는 그대로 쓴다. 기호, 괄호, 약어는 말로 풀어 쓴다(예: N x C -> 엔 곱하기 씨).',
    '- show: 이 박자에 나타날 요소나 부분. show 에 한 번도 없는 요소는 장면 시작부터 보인다.',
    '- focus: 이 박자 동안 강조할 것(지금 말하는 대상). hide: 이 박자에 사라질 것(같은 자리에 다른 요소를 띄울 때).',
    `- 박자 길이는 음성 길이로 정해진다. 내레이션은 초당 ${charsPerSec}자(공백 제외)로 어림하고, 편 목표 길이의 ±35% 안이어야 저장된다.`,
    '',
    '## 잘 만드는 법',
    '',
    '- 한 장면에 개념 하나. 장면은 보통 4~8박자, 편 하나는 장면 8~20개.',
    '- 말하는 순서대로 하나씩 나타나게 한다(전부 처음부터 보이지 않게). 지금 말하는 것은 focus 로 강조한다.',
    '- 글보다 그림: 구조는 box 와 arrow, 배치는 grid, 비교는 table 이나 chart, 계산은 formula. 화면 글은 짧은 핵심어만 쓴다.',
    '- 같은 때 보이는 요소끼리 자리가 겹치면 거절된다. 글이 자리에 크게 넘쳐도 거절된다. 자리를 넉넉히 잡는다.',
    '- 첫 장면은 이 편에서 무엇을 알게 되는지, 마지막 장면은 정리(핵심 두세 줄)로 끝낸다.',
    '- 저장이 거절되면 돌려받은 고칠 것을 모두 고쳐 다시 부른다.',
    '',
    '## 예(장면 하나)',
    '',
    '```json',
    JSON.stringify(EXAMPLE_SCENE),
    '```',
  ].join('\n');
}

const EXAMPLE_SCENE = {
  id: 'striping',
  heading: 'RAID-0: Striping',
  elements: [
    {
      id: 'layout',
      kind: 'grid',
      at: [1, 1.6],
      size: [8, 5.6],
      rows: [
        ['0', '1', '2', '3'],
        ['4', '5', '6', '7'],
      ],
      colLabels: ['Disk 0', 'Disk 1', 'Disk 2', 'Disk 3'],
      rowLabels: ['stripe 0', 'stripe 1'],
    },
    { id: 'notes', kind: 'bullets', at: [9.8, 2], size: [5.6, 3], items: ['블록을 디스크에 **번갈아** 놓는다', '가로 한 줄 = **stripe**'] },
  ],
  beats: [
    { say: '디스크 네 개에 블록을 번갈아 놓습니다.', show: ['layout.r1', 'notes.1'], focus: ['layout.r1'] },
    {
      say: '사번 블록은 다시 첫 디스크로 돌아옵니다. 이 가로 한 줄을 스트라이프라고 부릅니다.',
      show: ['layout.r2', 'notes.2'],
      focus: ['layout.r2c1'],
    },
  ],
};

export function topicsPrompt(): string {
  return [
    '정리 노트를 유튜브 강의 영상 여러 편으로 나눠 save_topics 로 기록하라.',
    '',
    `- 편 하나는 주제 하나, 목표 길이 ${formatSeconds(EPISODE_MIN_SEC)}~${formatSeconds(EPISODE_MAX_SEC)}(10분 안팎이 기본). 편은 ${EPISODES_MAX}개까지.`,
    '- 노트의 흐름을 따르고, 앞 편을 본 사람이 다음 편을 이어 볼 수 있게 순서를 정한다. 편마다 혼자 봐도 이해되게 한다.',
    '- 노트의 예습, 복습 체크리스트, 시험 대비, 용어표 같은 절은 따로 편으로 만들지 않는다(필요하면 관련 편에 녹인다).',
    '- covers 에는 그 편이 다룰 노트의 절 제목을 노트 글 그대로 적는다.',
  ].join('\n');
}

export function episodePrompt(row: EpisodeRow): string {
  return [
    `${row.number}편 「${row.title}」의 대본과 화면 설계를 save_episode_visual 로 기록하라.`,
    '',
    `- 목표: ${row.goal}`,
    `- 다룰 노트 절: ${row.covers.join(', ')}`,
    `- 목표 길이: ${formatSeconds(row.targetSec)}`,
    '- 다른 편이 다루는 내용은 짧게 언급만 하고 넘어간다(편 목록 참고).',
    `- title 은 「${row.title}」을 그대로 쓰거나 더 나은 유튜브 제목으로 쓴다.`,
  ].join('\n');
}

/** 내용 검증의 지적을 반영해 고쳐 쓴다. 새 세션이라 지금 화면 설계를 함께 준다. */
export function fixPrompt(row: EpisodeRow, visual: EpisodeVisual, findings: readonly CheckFinding[]): string {
  return [
    `${row.number}편 「${row.title}」의 대본과 화면 설계(아래)를 내용 검증의 지적대로 고쳐 save_episode_visual 로 전체를 다시 기록하라.`,
    '',
    '- 지적마다 노트나 자료를 직접 다시 읽고, 근거에 맞게 내레이션과 화면을 함께 고친다. 근거가 없는 말은 뺀다.',
    '- 지적이 닿지 않은 장면은 그대로 둔다. 고치면서 새 사실을 더하지 않는다.',
    `- 목표 길이는 그대로 ${formatSeconds(row.targetSec)}이다.`,
    '',
    '## 지적',
    '',
    ...findings.map((f) => `- 장면 ${f.item}: ${findingText(f)}`),
    '',
    '## 지금 화면 설계',
    '',
    '```json',
    JSON.stringify(visual),
    '```',
  ].join('\n');
}
