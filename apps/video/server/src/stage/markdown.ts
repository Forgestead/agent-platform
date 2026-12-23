import { CHARS_PER_SECOND } from '../api/reading.ts';
import {
  CATEGORY_LABELS,
  type PageRef,
  type PlanData,
  type ProjectSettings,
  type ScenesData,
  type ScriptData,
  SHOT_LABELS,
  STAGE_LABELS,
  type StageData,
  type StageName,
} from '../api/stage-data.ts';

/**
 * 단계 문서(설계 6.1, 6.4). 서버가 기록에서 `outputs/plan.v<판>.md`, `script.v<판>.md`, `scenes.v<판>.md` 를 만든다.
 * Claude 는 이 파일을 쓰지 않는다(파일 쓰기 도구가 없다).
 */

const FILE_PREFIX: Readonly<Record<StageName, string>> = { PLAN: 'plan', SCRIPT: 'script', SCENES: 'scenes' };

/** `outputs/` 안의 파일 이름. */
export function stageFileName(stage: StageName, version: number): string {
  return `${FILE_PREFIX[stage]}.v${version}.md`;
}

/** 자료 id -> 파일 이름(지운 자료는 `자료 #id`). */
export type AssetNames = ReadonlyMap<number, string>;

/**
 * 단계 문서 한 판. `withSettings` 는 기획을 만들 때의 프로젝트 설정 줄(`- 만들 때 설정: …`)을 넣을지다:
 * 폴더에 쓰는 문서(`StageService.writeMarkdown`)만 넣는다. 프롬프트에 싣는 문서(`jobs/prompts.ts`)는 넣지 않는다 —
 * 옛 설정이 지금 설정(「영상 설정」)과 함께 가거나, 대본과 장면에 목표 길이가 실리지 않게.
 */
export function stageMarkdown(
  stage: StageName,
  version: number,
  data: StageData,
  assets: AssetNames,
  options: { readonly withSettings?: boolean } = {},
): string {
  const head = `# ${STAGE_LABELS[stage]} v${version}`;
  switch (stage) {
    case 'PLAN':
      return planMarkdown(head, data as PlanData, assets, options.withSettings === true);
    case 'SCRIPT':
      return scriptMarkdown(head, data as ScriptData);
    default:
      return scenesMarkdown(head, data as ScenesData, assets);
  }
}

function planMarkdown(head: string, plan: PlanData, assets: AssetNames, withSettings: boolean): string {
  const total = plan.sections.reduce((sum, s) => sum + s.seconds, 0);
  return lines(
    `${head}: ${plan.title}`,
    '',
    `- 대상 시청자: ${plan.audience}`,
    `- 목표: ${plan.goal}`,
    `- 길이: ${formatSeconds(plan.durationSec)}`,
    `- 말투: ${plan.tone}`,
    ...(!withSettings || plan.madeWith === undefined ? [] : [`- 만들 때 설정: ${settingsText(plan.madeWith)}`]),
    '',
    '## 핵심 메시지',
    '',
    ...plan.keyMessages.map((m, i) => `${i + 1}. ${m}`),
    '',
    '## 구성',
    '',
    '| # | 구성 | 초 | 요약 | 쓸 자료 |',
    '|---|---|---|---|---|',
    ...plan.sections.map(
      (s, i) => `| ${i + 1} | ${cell(s.name)} (${s.id}) | ${s.seconds} | ${cell(s.summary)} | ${cell(refs(s.materials, assets))} |`,
    ),
    '',
    `구성 합계 ${formatSeconds(total)} / 길이 ${formatSeconds(plan.durationSec)}`,
  );
}

/** 그 판을 만들 때의 프로젝트 설정 한 줄(「분류 발표, 목표 길이 10분」). */
function settingsText(s: ProjectSettings): string {
  const category = s.category === null ? '분류 없음' : `분류 ${CATEGORY_LABELS[s.category]}`;
  const target = s.targetSec === null ? '목표 길이는 Claude 가 정함' : `목표 길이 ${formatSeconds(s.targetSec)}`;
  return `${category}, ${target}`;
}

function scriptMarkdown(head: string, script: ScriptData): string {
  const out = [
    head,
    '',
    `배정 ${formatSeconds(script.totalSec)}, 읽는 시간 ${formatSeconds(script.readingTotalSec)}(한국어 초당 ${script.charsPerSec ?? CHARS_PER_SECOND}자, 공백 제외).`,
    '',
  ];
  script.sections.forEach((s, i) => {
    out.push(
      `## ${i + 1}. ${s.name} (${s.id}): ${s.seconds}초, 읽는 시간 ${s.readingSec}초${s.overflow ? ' (넘침)' : ''}`,
      '',
      '내레이션:',
      '',
      ...quote(s.narration),
      '',
      `화면 텍스트: ${s.onScreenText.trim() === '' ? '(없음)' : s.onScreenText.replace(/\s*\n\s*/g, ' / ')}`,
      '',
    );
  });
  return lines(...out);
}

function scenesMarkdown(head: string, scenes: ScenesData, assets: AssetNames): string {
  return lines(
    head,
    '',
    `장면 ${scenes.scenes.length}개, 모두 ${formatSeconds(scenes.totalSec)}.`,
    '',
    '| 번호 | 초 | 종류 | 화면 | 내레이션 | 자료 | 메모 |',
    '|---|---|---|---|---|---|---|',
    ...scenes.scenes.map(
      (s) =>
        `| ${s.no} | ${s.seconds} | ${SHOT_LABELS[s.shot]} | ${cell(s.visual)} | ${cell(s.narration)} | ${cell(refs(s.sources, assets))} | ${cell(s.note)} |`,
    ),
  );
}

/** 자료 자리 목록(`a.pdf p.3, deck.pptx p.2`). */
export function refs(list: readonly PageRef[], assets: AssetNames): string {
  return list.map((r) => `${assets.get(r.assetId) ?? `자료 #${r.assetId}`}${r.page === null ? '' : ` p.${r.page}`}`).join(', ');
}

/** 초를 「1분 30초」 꼴로. */
export function formatSeconds(sec: number): string {
  const rounded = Math.round(sec * 10) / 10;
  const minutes = Math.floor(rounded / 60);
  const rest = Math.round((rounded - minutes * 60) * 10) / 10;
  if (minutes === 0) {
    return `${rest}초`;
  }
  return rest === 0 ? `${minutes}분` : `${minutes}분 ${rest}초`;
}

function cell(text: string): string {
  return text
    .replace(/\|/g, '\\|')
    .replace(/\s*\n\s*/g, ' ')
    .trim();
}

function quote(text: string): string[] {
  return text.split('\n').map((line) => `> ${line}`.trimEnd());
}

function lines(...parts: string[]): string {
  return `${parts.join('\n')}\n`;
}
