import { type CheckFinding, findingText } from '../api/check.ts';
import { EPISODE_MAX_SEC, EPISODE_MIN_SEC, EPISODES_MAX } from '../api/lecture.ts';
import { BOX_SHAPES, CHART_KINDS, type EpisodeVisual, STAGE_COLS, STAGE_ROWS, TEXT_STYLES, TONES, WORLD_SHOTS } from '../api/visual.ts';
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
  '너는 대학원 강의 정리 노트로 유튜브 영상을 만든다. 수업을 옮기는 것이 아니라, 처음 보는 사람이 끝까지 빠져드는 3D 다큐멘터리처럼 만든다.',
  '작업 디렉터리는 이 프로젝트 폴더다.',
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
    '- hold: 말이 끝난 뒤 그림과 소리만 보여 줄 시간(0~4초).',
    `- 박자 길이는 음성 길이로 정해진다. 내레이션은 초당 ${charsPerSec}자(공백 제외)로 어림한다. 편은 목표 길이의 40~135% 면 저장된다. 길이를 채우려고 말을 늘리지 않는다.`,
    '',
    ...WORLD_GUIDE,
    '',
    '## 잘 만드는 법',
    '',
    '- 첫 장면은 3D 로 시작하고, 첫 문장은 놀라운 숫자나 물음이다. 인사, 목차, 「이번 시간에는」을 쓰지 않는다.',
    '- 말을 줄인다. 박자의 say 는 한두 문장, 문장은 30자 안팎이다. 그림으로 보이는 것은 말하지 않는다. 덧붙이는 설명, 되풀이, 접속사로 이어 붙인 긴 문장을 뺀다.',
    '- 말투는 힘 있는 구어체다. 쉼표로 끊어 긴장을 만들고, 물음을 던지고 다음 박자에서 답한다(예: 「전원을 끄면? 전부 날아갑니다!」).',
    '- 장면의 셋 중 둘 이상을 3D(world)로 한다. 평면 요소는 표, 수식, 코드처럼 정확히 보여야 하는 것에만 쓰고, 이어서 두 장면을 넘기지 않는다.',
    '- 한 장면에 이야기 하나. 장면은 2~5박자다. 이어지는 박자마다 다른 샷을 골라 카메라가 계속 움직이게 한다. 같은 종류의 3D 를 바로 이어 쓰지 않는다.',
    '- 중요한 일이 벌어지는 박자(꺼짐, 고장, 되살림, 읽기)에는 hold 를 0.5~1.5초 주어 그림과 소리가 말하게 한다.',
    '- 숫자는 number 로 크게 보여 준다. 노트에 없는 수치는 쓰지 않는다.',
    '- 평면 장면에서는 말하는 순서대로 하나씩 나타나게 하고 focus 로 강조한다. 화면 글은 짧은 핵심어만 쓴다.',
    '- 같은 때 보이는 요소끼리 자리가 겹치면 거절된다. 글이 자리에 크게 넘쳐도 거절된다. 자리를 넉넉히 잡는다.',
    '- 마지막 장면은 첫 물음의 답을 한 문장으로 돌려주고 끝낸다. 요약 목록을 읽지 않는다.',
    '- 저장이 거절되면 돌려받은 고칠 것을 모두 고쳐 다시 부른다.',
    '',
    '## 예(3D 장면과 평면 장면)',
    '',
    '```json',
    JSON.stringify(EXAMPLE_WORLD),
    JSON.stringify(EXAMPLE_SCENE),
    '```',
  ].join('\n');
}

/** 3D 장면 안내. 샷의 이름은 `WORLD_SHOTS`, 검사는 `world-check.ts` 와 같아야 한다. */
const WORLD_GUIDE: readonly string[] = [
  '## 3D 장면(world)',
  '',
  '장면에 world 를 주면 화면을 꽉 채우는 3D 가 되고 카메라가 그 속을 난다. elements 는 비우고, 박자마다 shot(카메라와 벌어지는 일)과 overlay(얹는 글 하나)를 정한다.',
  `- kind 마다 쓸 수 있는 shot: ${Object.entries(WORLD_SHOTS)
    .map(([kind, shots]) => `${kind}(${shots.join(', ')})`)
    .join(', ')}. N 은 items 의 번호(1부터, 예: fail:2)`,
  '- memory: 기판 위의 메모리. fly 메모리 사이로 날아든다, sticks 칩을 가까이, off 전원이 꺼져 비트가 쏟아진다, storage 옆의 저장장치로 간다, enter 저장장치 속으로',
  '- disk: 하드디스크 속. top 원판이 드러난다, spin 세게 돈다, track 트랙과 섹터가 보이고 팔이 온다, read 섹터 하나를 읽는다, enter 원판 속으로',
  '- chip: 낸드 플래시 칩. fly 칩 위의 도시, dive 칩 속으로 뛰어든다, cell 전자를 가두는 칸, fill 전자가 칸에 들어간다, off 전원이 꺼져도 남는다, many 수많은 칸',
  '- nodes: 어떤 주제에나 쓰는 장치들. items(label, sub, shape: box, disk, chip, server, tone, blocks: 위에 쌓는 데이터 이름)와 links, layout(row, ring, stack 은 위에서 아래로 계층, grid).',
  '  wide 전체, item:N 하나로 다가간다, fill 블록이 장치에 번갈아 날아든다, flow 이은 선으로 데이터가 흐른다, fail:N 고장 나 블록이 사라진다, rebuild:N 나머지가 되살린다(앞에 fail:N 이 있어야 한다), top 위에서',
  '- bars: 값의 크기를 견주는 기둥. items 의 value 는 높이(같은 단위로), display 는 적는 값이다. 노트에 있는 값만 display 에 적고, 크기의 느낌만 보여 줄 때는 비운다. wide 하나씩 솟는다, item:N, top',
  '- stream: 데이터의 물결 속을 나는 추상 장면. 물음, 숫자, 마무리에 쓴다. rush 빠르게, slow 느리게, burst 빛이 터진다',
  '- memory, disk, chip 은 그 부품 이야기일 때만 쓴다. 다른 주제는 nodes, bars, stream 으로 그린다.',
  '- overlay: number(from, to, unit, caption: 숫자가 돌아간다), label(title, sub: 왼쪽 아래 이름표), punch(text, sub: 크게 때리는 짧은 말). 말한 것을 그대로 적지 않는다.',
  '- 일이 벌어지는 샷(off, fail, rebuild, read, fill)은 그 일을 말하는 박자에 둔다. 한 장면 안에서 벌어진 일은 다음 박자에도 남는다.',
];

const EXAMPLE_WORLD = {
  id: 'hook',
  heading: null,
  world: { kind: 'memory', tone: 'green' },
  elements: [],
  beats: [
    {
      say: '지금, 컴퓨터 전원을 끄면?',
      shot: 'fly',
      overlay: { kind: 'number', from: 0, to: 34359738368, caption: '32GB RAM 에 담긴 바이트', tone: 'teal' },
      hold: 0.6,
    },
    { say: '전부 날아갑니다!', shot: 'off', overlay: { kind: 'punch', text: '전원 OFF', tone: 'red' }, hold: 1 },
    { say: '그런데 저장장치는, 멀쩡합니다.', shot: 'storage', overlay: { kind: 'label', title: '저장장치', sub: '전원이 꺼져도 그대로' } },
  ],
};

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
    `- 편 하나는 주제 하나, 목표 길이 ${formatSeconds(EPISODE_MIN_SEC)}~${formatSeconds(EPISODE_MAX_SEC)}(5분 안팎이 기본, 짧고 빠르게). 편은 ${EPISODES_MAX}개까지.`,
    '- 노트의 흐름을 따르고, 앞 편을 본 사람이 다음 편을 이어 볼 수 있게 순서를 정한다. 편 제목은 궁금해서 누르고 싶은 물음이나 놀라운 사실로 짓되, 내용과 다르게 부풀리지 않는다. 편마다 혼자 봐도 이해되게 한다.',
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
