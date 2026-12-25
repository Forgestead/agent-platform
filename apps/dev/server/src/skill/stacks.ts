import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { listFiles } from '../checks/files.ts';

/** 스킬을 골라 실을 때 쓰는 기술 스택. 작업 폴더의 빌드 파일로 알아낸다(명령을 돌리지 않는다). */
export const STACKS: readonly string[] = ['java', 'spring', 'mybatis', 'node', 'typescript', 'vue', 'react', 'python', 'go'];

const DEPTH = 3;
const MAX_READ = 40;
const JVM = /(^|\/)(pom\.xml|build\.gradle(\.kts)?|libs\.versions\.toml)$/;
const BUILD_FILE =
  /(^|\/)(pom\.xml|build\.gradle(\.kts)?|libs\.versions\.toml|package\.json|tsconfig[^/]*\.json|pyproject\.toml|requirements[^/]*\.txt|setup\.py|go\.mod)$/;

/** 폴더에서 찾은 스택. 읽을 수 없는 파일은 이름만으로 본다. */
export async function detectStacks(root: string): Promise<ReadonlySet<string>> {
  const found = new Set<string>();
  const files = await listFiles(root, DEPTH, (p) => BUILD_FILE.test(p));
  for (const file of files.slice(0, MAX_READ)) {
    if (JVM.test(file)) {
      found.add('java');
      const text = await read(join(root, file));
      if (/springframework/i.test(text)) {
        found.add('spring');
      }
      if (/mybatis/i.test(text)) {
        found.add('mybatis');
      }
    } else if (file.endsWith('package.json')) {
      found.add('node');
      const deps = dependencies(await read(join(root, file)));
      for (const name of ['typescript', 'vue', 'react']) {
        if (deps.has(name)) {
          found.add(name);
        }
      }
    } else if (file.endsWith('.json')) {
      found.add('typescript');
    } else if (file.endsWith('go.mod')) {
      found.add('go');
    } else {
      found.add('python');
    }
  }
  return found;
}

function dependencies(text: string): ReadonlySet<string> {
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    return new Set(['dependencies', 'devDependencies', 'peerDependencies'].flatMap((k) => Object.keys(Object(json[k]))));
  } catch {
    return new Set();
  }
}

const read = (file: string): Promise<string> => readFile(file, 'utf8').catch(() => '');

/** 고른 스택(아는 이름만, 정한 순서로). 비었으면 모든 저장소에 적용한다. */
export function stackList(stacks: string | null | undefined): string[] {
  const picked = new Set((stacks ?? '').toLowerCase().split(/[,\s]+/));
  return STACKS.filter((s) => picked.has(s));
}
