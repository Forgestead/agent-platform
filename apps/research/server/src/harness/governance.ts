import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { type GovernanceEntry, type GovernanceRule, RUN_KINDS, type RunKind } from '../api/harness.ts';

/**
 * 연구 저장소의 기준 문서(`governance/`)를 읽는다. 모양은 연구 저장소의 `tools/governance/governance.py` 와 같다:
 * 구조 파일은 `## <ID> <제목>` 아래 `- 키: 값`, 규칙 등록부는 표(번호 | 파일 | 상태 | 제목).
 */
export const GOVERNANCE_DIR = 'governance';
export const CHARTER = 'governance/charter.md';
export const EVIDENCE = 'governance/evidence.md';
export const SCOPE = 'governance/scope.md';
export const CRITERIA = 'governance/criteria.md';
export const RULES = 'governance/rules.md';
export const RETIRED = 'governance/rules-retired.md';
export const EXPERIMENTS = 'governance/experiments.json';
export const PATHS = 'governance/paths.json';
export const AGENTS_DIR = 'governance/agents';

/**
 * 사람(연구자) 승인 없이 바꾸면 안 되는 자리(연구 저장소 규칙 R2). 저장소 훅의 목록에 실험 프로필을 더했다: 프로필이
 * 샌드박스 밖에서 도는 명령을 정하기 때문이다. 결과와 원고의 자리(훅이 지키는 범위)도 같다. 범위 대장은 따로 본다({@link scopeChangeNeedsApproval}).
 */
export const PROTECTED: readonly string[] = [
  CHARTER,
  CRITERIA,
  RULES,
  RETIRED,
  EXPERIMENTS,
  PATHS,
  `${AGENTS_DIR}/`,
  '.githooks/',
  'tools/governance/',
  '.github/',
  'CLAUDE.md',
];

/** 연구 폴더에 기준 문서가 있는가. 있어야 자동 흐름을 쓸 수 있다. */
export function hasGovernance(root: string | null): boolean {
  return root !== null && existsSync(join(root, CHARTER));
}

export function isProtected(path: string): boolean {
  return PROTECTED.some((p) => path === p || (p.endsWith('/') && path.startsWith(p)));
}

const ENTRY_RE = /^##\s+([A-Z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*)\s+(.*?)\s*$/;
const FIELD_RE = /^-\s+([^:：]+?)\s*[:：]\s*(.*?)\s*$/;

/** `## ID 제목` 아래 `- 키: 값` 목록. 필드 뒤 다른 줄이 오면 그 항목의 필드 읽기를 멈춘다. */
export function parseEntries(text: string): GovernanceEntry[] {
  const out: { id: string; title: string; fields: Record<string, string> }[] = [];
  let current: (typeof out)[number] | null = null;
  let reading = false;
  for (const line of text.split(/\r?\n/)) {
    const m = ENTRY_RE.exec(line);
    if (m !== null) {
      current = { id: m[1] ?? '', title: m[2] ?? '', fields: {} };
      out.push(current);
      reading = true;
      continue;
    }
    if (line.startsWith('#')) {
      current = null;
      reading = false;
      continue;
    }
    if (current === null || !reading) {
      continue;
    }
    const f = FIELD_RE.exec(line);
    if (f !== null) {
      current.fields[f[1] ?? ''] = f[2] ?? '';
    } else if (!(line.trim() === '' && Object.keys(current.fields).length === 0)) {
      reading = false;
    }
  }
  return out;
}

/** 근거 항목의 값과 파일. 새 연구의 양식은 「값」, 「파일」이고, 사람이 먼저 만든 연구는 「내용」, 「근거」로 적기도 한다. */
export const evidenceValue = (e: GovernanceEntry): string => e.fields['값'] ?? e.fields['내용'] ?? '';
export const evidenceFiles = (e: GovernanceEntry): string => e.fields['파일'] ?? e.fields['근거'] ?? '';

/** 지금 유효한 주장(핵심 주장 `CC` 와 하위 주장 `H1` …). 폐지한 항목은 뺀다. */
export function liveClaims(charter: readonly GovernanceEntry[]): { readonly id: string; readonly title: string }[] {
  return charter.filter((e) => e.fields['상태'] !== '폐지').map((e) => ({ id: e.id, title: e.title }));
}

/** 마크다운 표의 데이터 줄(머리 줄과 구분 줄 뺌). */
export function parseTable(text: string): string[][] {
  const rows: string[][] = [];
  let header = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('|') || !line.endsWith('|')) {
      header = false;
      continue;
    }
    const cells = line
      .slice(1, -1)
      .split('|')
      .map((c) => c.trim());
    if (cells.every((c) => c === '' || /^:?-{3,}:?$/.test(c))) {
      continue;
    }
    if (!header) {
      header = true;
      continue;
    }
    rows.push(cells);
  }
  return rows;
}

export function parseRegistry(text: string): GovernanceRule[] {
  const out: GovernanceRule[] = [];
  for (const cells of parseTable(text)) {
    const m = /^\[?R(\d+)\]?$/.exec((cells[0] ?? '').replace(/[`*]/g, ''));
    if (m === null || cells.length < 4) {
      continue;
    }
    out.push({ number: Number(m[1]), path: (cells[1] ?? '').replace(/`/g, ''), status: cells[2] ?? '', title: cells[3] ?? '' });
  }
  return out;
}

/**
 * 범위 대장의 변경이 사람 승인이 필요한지(연구 저장소 규칙 R7, 범위 변경은 승인). 에이전트는 **후속** 항목을 새로 더할 수
 * 있다. 있던 항목의 분류를 바꾸거나 지우는 것, 본류나 최소 처리 항목을 새로 만드는 것은 승인이 필요하다. 상태만 바꾸는 것은
 * 된다(진행 기록). 돌려주는 값은 승인이 필요한 까닭 목록(비면 승인 필요 없음).
 */
export function scopeChangeNeedsApproval(before: string, after: string): string[] {
  const old = new Map(parseEntries(before).map((e) => [e.id, e]));
  const now = new Map(parseEntries(after).map((e) => [e.id, e]));
  const reasons: string[] = [];
  for (const [id, e] of old) {
    const next = now.get(id);
    if (next === undefined) {
      reasons.push(`${id} 를 지웠습니다.`);
    } else if ((next.fields['분류'] ?? '') !== (e.fields['분류'] ?? '')) {
      reasons.push(`${id} 의 분류를 ${e.fields['분류'] ?? '(없음)'} 에서 ${next.fields['분류'] ?? '(없음)'} 로 바꿨습니다.`);
    }
  }
  for (const [id, e] of now) {
    if (!old.has(id) && (e.fields['분류'] ?? '') !== '후속') {
      reasons.push(`${id} 를 ${e.fields['분류'] ?? '(분류 없음)'} 로 새로 만들었습니다.`);
    }
  }
  return reasons;
}

/** 실험 실행 프로필(`governance/experiments.json`). */
export interface ProfileParam {
  readonly flag: string;
  readonly default?: string;
  readonly pattern?: string;
  readonly switch?: boolean;
}
export interface ExperimentProfile {
  readonly id: string;
  readonly label: string;
  readonly command: readonly string[];
  /** 적지 않으면 측정 실험으로 본다(PC 상태를 확인하고 시작한다). */
  readonly kind?: RunKind;
  readonly params: Readonly<Record<string, ProfileParam>>;
  readonly progress?: { readonly ledger: string; readonly key: string; readonly totalFrom?: readonly string[] };
  readonly series?: { readonly files: string; readonly time: string; readonly group: string; readonly metrics: readonly string[] };
  readonly requires?: readonly string[];
  readonly note?: string;
}

/** 프로필 파일을 읽는다. 모양이 틀리면 던진다(InputError 는 부르는 쪽이 바꾼다). */
export function parseProfiles(text: string): ExperimentProfile[] {
  const data = JSON.parse(text) as { profiles?: unknown };
  if (!Array.isArray(data.profiles)) {
    throw new Error('experiments.json 에 profiles 목록이 없습니다.');
  }
  return data.profiles.map((raw: unknown) => {
    const p = raw as Partial<ExperimentProfile>;
    if (typeof p.id !== 'string' || !Array.isArray(p.command) || p.command.some((c) => typeof c !== 'string')) {
      throw new Error('experiments.json 프로필에 id 와 command(글 목록)가 있어야 합니다.');
    }
    if (p.kind !== undefined && !RUN_KINDS.includes(p.kind)) {
      throw new Error(`experiments.json 프로필 ${p.id}의 kind는 measure나 compute여야 합니다.`);
    }
    return { label: p.id, params: {}, ...p } as ExperimentProfile;
  });
}

/**
 * 프로필과 인자로 명령을 만든다. 인자 값은 프로필의 pattern 을 지켜야 하고(없으면 쉼표 목록의 영문, 숫자만), 모르는 인자는
 * 거부한다. `{runDir}` 를 결과 폴더로 바꾼다. 셸을 거치지 않는 argv 이므로 값에 셸 문법이 있어도 해석되지 않는다.
 */
export function buildCommand(
  profile: ExperimentProfile,
  params: Readonly<Record<string, string>>,
  runDir: string,
): {
  readonly command: string[];
  readonly params: Record<string, string>;
} {
  for (const key of Object.keys(params)) {
    if (!(key in profile.params)) {
      throw new Error(`프로필 ${profile.id} 에 없는 인자입니다: ${key}`);
    }
  }
  const sub = (s: string) => s.replaceAll('{runDir}', runDir);
  const command = profile.command.map(sub);
  const used: Record<string, string> = {};
  for (const [key, spec] of Object.entries(profile.params)) {
    const value = params[key] ?? spec.default;
    if (value === undefined || value === '') {
      continue;
    }
    if (spec.switch === true) {
      if (value === 'true') {
        command.push(spec.flag);
        used[key] = 'true';
      }
      continue;
    }
    const pattern = new RegExp(spec.pattern ?? '^[A-Za-z0-9_.]+(,[A-Za-z0-9_.]+)*$');
    if (!pattern.test(value)) {
      throw new Error(`인자 ${key} 의 값 "${value}" 가 프로필 규칙(${pattern.source})에 맞지 않습니다.`);
    }
    command.push(spec.flag, value);
    used[key] = value;
  }
  return { command, params: used };
}

/** 진행 셈의 전체 칸 수: totalFrom 의 인자들(쉼표 목록은 길이, 숫자는 값)을 곱한다. 셀 수 없으면 null. */
export function totalCells(profile: ExperimentProfile, params: Readonly<Record<string, string>>): number | null {
  const from = profile.progress?.totalFrom;
  if (from === undefined || from.length === 0) {
    return null;
  }
  let total = 1;
  for (const key of from) {
    const value = params[key] ?? profile.params[key]?.default;
    if (value === undefined) {
      return null;
    }
    total *= /^\d+$/.test(value) ? Number(value) : value.split(',').filter((v) => v !== '').length;
  }
  return total;
}
