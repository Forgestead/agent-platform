import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import {
  type PageRef,
  SHOT_LABELS,
  STAGE_LABELS,
  type ScenesData,
  type ScriptData,
  type StageData,
  type StageName,
} from '../api/stage-data.ts';
import { clockTime, spans } from '../api/timecode.ts';
import { type AssetNames, refs, stageFileName, stageMarkdown } from './markdown.ts';

/**
 * 내보내기: 승인한 기록을 촬영과 편집에 들고 나가는 파일로 만든다. 기록에서 그때그때 만들고 폴더에는 쓰지 않는다.
 * - `csv`: 장면표(장면 단계만). 스프레드시트에서 연다
 * - `txt`: 낭독 글(대본 단계만). 구성 제목과 내레이션만
 * - `md`: 단계 문서(`outputs/` 의 문서와 같은 글)
 *
 * 프롬프트에 실리는 `stageMarkdown` 은 여기서 고치지 않는다(부르기만 한다).
 */
export const EXPORT_FORMATS = ['csv', 'txt', 'md'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export interface ExportFile {
  /** 내려받는 파일 이름(한글 프로젝트 이름 포함). */
  readonly name: string;
  /** `filename*` 을 모르는 클라이언트에 주는 ASCII 이름. */
  readonly asciiName: string;
  readonly contentType: string;
  readonly body: string;
}

export interface ExportInput {
  readonly projectName: string;
  readonly stage: StageName;
  readonly version: number;
  readonly data: StageData;
  readonly assets: AssetNames;
  /** 장면의 구성 이름을 찾을 대본(없으면 구성 id 를 적는다). */
  readonly script: ScriptData | null;
}

/** 스프레드시트(Excel)가 UTF-8 로 읽게 하는 BOM. */
const BOM = '\uFEFF';
const CSV_EOL = '\r\n';
/** 수식으로 읽힐 수 있는 칸의 시작(`csvCell`). `\s` 는 BOM 과 전각 공백을 품고, 폭 없는 공백(U+200B)은 따로 넣는다. */
const FORMULA_START = /^[\s\u200B]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]|^[\t\r\n]/;
const CSV_HEADER = ['번호', '시작', '끝', '시작(초)', '끝(초)', '초', '종류', '구성', '화면', '내레이션', '자료', '메모'] as const;

/** 주소의 `format` 값을 읽는다. 모르는 값이면 400. */
export function exportFormat(value: string | undefined): ExportFormat {
  if (!(EXPORT_FORMATS as readonly string[]).includes(value ?? '')) {
    throw new InputError(`내보내기 형식이 아닙니다: ${value ?? ''} (csv, txt, md)`);
  }
  return value as ExportFormat;
}

/** 판 하나를 내보낼 파일로. 그 단계에 없는 형식이면 400. */
export function exportFile(format: ExportFormat, input: ExportInput): ExportFile {
  // 「<프로젝트> 장면 2판.csv」: 프로젝트 이름 부분만 줄여 전체가 FILE_NAME_MAX_BYTES 안에 들게 한다
  const stagePart = ` ${STAGE_LABELS[input.stage]} ${input.version}판`;
  const named = (tail: string) => fileName(input.projectName, `${stagePart}${tail}`);
  const base = stageFileName(input.stage, input.version).replace(/\.md$/, '');
  if (format === 'csv') {
    if (input.stage !== 'SCENES') {
      throw new InputError('장면표(CSV)는 장면 단계에서만 내보냅니다.');
    }
    return {
      name: named('.csv'),
      asciiName: `${base}.csv`,
      contentType: 'text/csv; charset=utf-8',
      body: scenesCsv(input.data as ScenesData, input.script, input.assets),
    };
  }
  if (format === 'txt') {
    if (input.stage !== 'SCRIPT') {
      throw new InputError('낭독 글(txt)은 대본 단계에서만 내보냅니다.');
    }
    return {
      name: named(' 낭독.txt'),
      asciiName: `${base}.txt`,
      contentType: 'text/plain; charset=utf-8',
      body: scriptText(input.data as ScriptData),
    };
  }
  return {
    name: named('.md'),
    asciiName: `${base}.md`,
    contentType: 'text/markdown; charset=utf-8',
    body: stageMarkdown(input.stage, input.version, input.data, input.assets, { withSettings: true }),
  };
}

/**
 * 장면표 CSV: 장면마다 한 줄(번호, 시작, 끝, 시작(초), 끝(초), 초, 종류, 구성, 화면, 내레이션, 자료, 메모).
 * 시작과 끝은 장면 초를 차례로 더한 시각이다. 글 칸은 늘 `h:mm:ss`(스프레드시트가 경과 시각으로 읽는다), 숫자 칸은
 * 초 그대로(편집 도구로 옮길 때). UTF-8 BOM 으로 시작하고 줄 끝은 CRLF 다(RFC 4180).
 */
export function scenesCsv(scenes: ScenesData, script: ScriptData | null, assets: AssetNames): string {
  const names = new Map((script?.sections ?? []).map((s) => [s.id, s.name]));
  const times = spans(scenes.scenes);
  const rows: (string | number)[][] = scenes.scenes.map((s, i) => [
    s.no,
    clockTime(times[i]!.start),
    clockTime(times[i]!.end),
    times[i]!.start,
    times[i]!.end,
    s.seconds,
    SHOT_LABELS[s.shot],
    s.sectionId === null ? '' : (names.get(s.sectionId) ?? s.sectionId),
    s.visual,
    s.narration,
    sourceText(s.sources, assets),
    s.note,
  ]);
  return BOM + [[...CSV_HEADER], ...rows].map((row) => row.map(csvCell).join(',') + CSV_EOL).join('');
}

/**
 * 장면표의 자료 칸: 화면의 출처 칩과 같이 PDF 는 `p.3`, PPTX 는 `슬라이드 3`. 단계 문서(`refs`)는 프롬프트에도 실리므로
 * 그 모양은 그대로 두고 여기서만 바꾼다.
 */
function sourceText(list: readonly PageRef[], assets: AssetNames): string {
  return list
    .map((r) => {
      const name = assets.get(r.assetId);
      if (name === undefined || r.page === null || !name.toLowerCase().endsWith('.pptx')) {
        return refs([r], assets);
      }
      return `${name} 슬라이드 ${r.page}`;
    })
    .join(', ');
}

/**
 * CSV 칸 하나. 숫자는 그대로, 글은:
 * - 첫 공백이 아닌 글자가 `=`, `+`, `-`, `@`(전각 `＝＋－＠` 포함)이거나 탭, CR, LF 로 시작하면 앞에 `'` 를 붙인다 —
 *   스프레드시트가 수식으로 읽지 않게(자료나 Claude 가 쓴 글이 그대로 들어오는 칸이다). 앞 공백은 공백을 다듬는
 *   설정에서, 전각 기호는 일부 로캘에서 수식이 된다(OWASP CSV Injection). 공백에는 BOM, 전각 공백, 폭 없는 공백도 든다
 * - 쉼표, 따옴표, 줄바꿈이 있거나 앞뒤에 공백이 있으면 따옴표로 감싸고 안의 따옴표는 두 번 쓴다
 */
export function csvCell(value: string | number): string {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  const guarded = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]|^\s|\s$/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

/** 낭독 글: 구성마다 번호와 제목, 그 아래 내레이션만. 화면 글, 초, 읽는 시간은 넣지 않는다. */
export function scriptText(script: ScriptData): string {
  return script.sections
    .map((s, i) => {
      const narration = s.narration.replace(/\r\n?/g, '\n').trim();
      return `${i + 1}. ${s.name.replace(/\s+/g, ' ').trim()}\n\n${narration === '' ? '(내레이션 없음)' : narration}\n`;
    })
    .join('\n');
}

/**
 * 파일 이름에 쓸 수 없는 글자(Windows 기준 `\ / : * ? " < > |` 와 제어 문자)와 글 방향을 바꾸는 글자(RLO 처럼
 * 확장자를 숨기는 데 쓰인다)를 `_` 로 바꾸고 공백을 모은다. 끝의 점과 공백은 뗀다(Windows 가 버린다).
 * 남는 글자가 없으면 `영상`.
 */
export function safeFileName(name: string): string {
  const clean = name
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')
    .replace(BIDI_CONTROLS, '_')
    .replace(/[. ]+$/, '')
    .trim();
  return clean === '' ? '영상' : clean;
}

/** 글 방향을 바꾸는 글자(U+202A~202E, U+2066~2069). */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;

/** 내려받는 파일 이름의 최대 바이트(UTF-8, 확장자 포함). 리눅스 ext4 같은 파일 시스템의 이름 상한 255바이트 안쪽. */
export const FILE_NAME_MAX_BYTES = 200;
const encoder = new TextEncoder();
const graphemes = new Intl.Segmenter('ko', { granularity: 'grapheme' });

/** `<프로젝트 이름><꼬리>`: 프로젝트 이름 부분만 줄여 전체가 `FILE_NAME_MAX_BYTES` 안에 들게 한다. */
function fileName(projectName: string, tail: string): string {
  return `${cutBytes(safeFileName(projectName), FILE_NAME_MAX_BYTES - encoder.encode(tail).length)}${tail}`;
}

/** UTF-8 로 `max` 바이트 안에 드는 앞부분. 글자(결합 글자, 그림 문자 포함) 중간에서 자르지 않는다. */
function cutBytes(text: string, max: number): string {
  if (encoder.encode(text).length <= max) {
    return text;
  }
  let out = '';
  let used = 0;
  for (const { segment } of graphemes.segment(text)) {
    const size = encoder.encode(segment).length;
    if (used + size > max) {
      break;
    }
    out += segment;
    used += size;
  }
  const cut = out.replace(/[. ]+$/, '');
  return cut === '' ? '영상' : cut;
}

/**
 * 첨부로 내려받게 하는 `Content-Disposition` 값. 한글 이름은 `filename*`(RFC 5987, UTF-8 퍼센트 인코딩)로,
 * 그것을 모르는 클라이언트에는 ASCII 이름을 준다.
 */
export function attachmentDisposition(file: Pick<ExportFile, 'name' | 'asciiName'>): string {
  const ascii = file.asciiName.replace(/[^\x20-\x7e]|["\\]/g, '_');
  // encodeURIComponent 가 남기는 ' ( ) * 도 RFC 5987 의 attr-char 가 아니라 인코딩한다
  const encoded = encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
