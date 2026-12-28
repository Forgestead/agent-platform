import { isWindows, viaShell } from '@forgestead/agent-core/platform/os.ts';

/** 검사 단계의 모양과, 스택마다 단계를 만들 때 함께 쓰는 것. */

export type CheckKind = 'install' | 'mapper' | 'typecheck' | 'lint' | 'build' | 'test' | 'custom';

export interface CheckStep {
  /** 계획 안에서 겹치지 않는 이름. */
  readonly id: string;
  readonly kind: CheckKind;
  /** 돌릴 폴더(루트 기준, 루트면 빈 글). */
  readonly dir: string;
  /** 사람이 읽는 명령. */
  readonly display: string;
  /** null 이면 플랫폼이 스스로 본다(매퍼). */
  readonly command: readonly string[] | null;
  /** 먼저 끝나야 하는 설치 단계의 `id`(이 차례로 설치한다). */
  readonly needs: readonly string[];
  /** 설치 단계: 이 파일들의 내용이 그대로면 다시 설치하지 않는다(루트 기준). */
  readonly inputs: readonly string[];
  /** 파일을 고쳐 쓰는 명령(`eslint --fix`). 사용자의 폴더에서는 돌리지 않는다. */
  readonly rewrites: boolean;
  /** 이 명령에만 더 줄 환경변수. */
  readonly env?: Readonly<Record<string, string>>;
}

export interface CheckPlan {
  readonly steps: readonly CheckStep[];
  /** 검사에서 뺀 것과 이유. */
  readonly notes: readonly string[];
}

export const KIND_LABEL: Readonly<Record<CheckKind, string>> = {
  install: '의존성 설치',
  mapper: 'MyBatis 매퍼',
  typecheck: '타입 검사',
  lint: '린트',
  build: '빌드',
  test: '테스트',
  custom: '검사 명령',
};

/** 화면과 보고에 쓰는 이름. */
export function stepName(s: CheckStep): string {
  return `${KIND_LABEL[s.kind]}: ${s.display}${s.dir === '' ? '' : ` (${s.dir})`}`;
}

export const BLANK = { dir: '', command: null, needs: [], inputs: [], rewrites: false } as const;

/** 스택 하나의 검사를 찾을 때 받는 것. */
export interface Finder {
  readonly root: string;
  /** 루트에서 몇 단계 아래까지 찾은 빌드 파일(상대 경로). */
  readonly files: readonly string[];
  /** 사용자의 폴더다: 의존성을 받지 않고, 받아 둔 것을 그대로 쓴다. */
  readonly installed: boolean;
  /** PATH 에서 실행 파일 찾기. */
  readonly which: (name: string) => string | null;
  readonly steps: CheckStep[];
  readonly notes: string[];
}

/** 한 종류에서 검사할 폴더 수의 상한. */
const MAX_MODULES = 8;

export function limited(dirs: readonly string[], what: string, notes: string[]): readonly string[] {
  if (dirs.length > MAX_MODULES) {
    notes.push(`${what} 폴더 ${dirs.length}개 중 ${MAX_MODULES}개만 검사합니다`);
  }
  return dirs.slice(0, MAX_MODULES);
}

/** 위에 다른 후보가 없는 폴더(여러 모듈 프로젝트는 맨 위에서 한 번만 돌린다). */
export function topDirs(all: readonly string[]): string[] {
  const dirs = [...new Set(all)];
  return dirs.filter((d) => !dirs.some((o) => o !== d && isInside(d, o)));
}

export function isInside(dir: string, parent: string): boolean {
  return parent === '' || dir === parent || dir.startsWith(`${parent}/`);
}

/** 폴더 안 파일의 루트 기준 경로. */
export const inDir = (dir: string, file: string): string => (dir === '' ? file : `${dir}/${file}`);

/** 명령 하나를 그대로 돌리는 단계. `tool` 은 `id` 의 앞자리다. */
export function commandStep(
  tool: string,
  kind: CheckKind,
  dir: string,
  command: readonly string[],
  more: Partial<Pick<CheckStep, 'needs' | 'inputs' | 'rewrites' | 'env' | 'display'>> = {},
): CheckStep {
  return { ...BLANK, id: `${tool}:${kind}:${dir}`, kind, dir, display: command.join(' '), command: viaShell(...command), ...more };
}

/** `vendor/bin` 처럼 저장소 안의 실행 파일. Windows 의 `cmd /c` 는 역슬래시여야 찾는다. */
export const localTool = (path: string): string => (isWindows() ? path.replaceAll('/', '\\') : path);
