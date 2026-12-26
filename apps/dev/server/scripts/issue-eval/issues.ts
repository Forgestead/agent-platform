/** 품질 시험의 이슈(`apps/dev/evals/<스택>/issues/<이름>`). */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const EVALS = resolve(import.meta.dir, '../../../evals');

export interface EvalIssue {
  /** `<스택>/<이름>` */
  readonly id: string;
  readonly stack: string;
  readonly title: string;
  readonly body: string;
  /** 이슈를 고칠 저장소의 처음 내용. */
  readonly repo: string;
  /** 「코드 관례」에 넣을 글의 파일(`--draft` 가 만든다). 스택에 따라 없을 수 있다. */
  readonly conventions: string;
  /** 채점 때만 덮어 넣는 시험. */
  readonly hidden: string;
  /** 채점이 맞는지 보는 답: 통과해야 하는 것과 떨어져야 하는 것(저장소에 덮어 쓸 파일). */
  readonly good: string;
  readonly bad: string;
}

export function evalIssues(): EvalIssue[] {
  return folders(EVALS).flatMap((stack) =>
    folders(join(EVALS, stack, 'issues')).map((name) => {
      const dir = join(EVALS, stack, 'issues', name);
      const [title = '', ...body] = readFileSync(join(dir, 'issue.md'), 'utf8').trim().split('\n');
      return {
        id: `${stack}/${name}`,
        stack,
        title: title.trim(),
        body: body.join('\n').trim(),
        repo: join(EVALS, stack, 'repo'),
        conventions: join(EVALS, stack, 'conventions.md'),
        hidden: join(dir, 'hidden'),
        good: join(dir, 'good'),
        bad: join(dir, 'bad'),
      };
    }),
  );
}

export function evalIssue(id: string): EvalIssue {
  const found = evalIssues().find((i) => i.id === id);
  if (found === undefined) {
    throw new Error(`그런 이슈가 없습니다: ${id}`);
  }
  return found;
}

function folders(dir: string): string[] {
  return existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort()
    : [];
}
