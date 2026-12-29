/** `--python`: Python 저장소에서도 「자동 검사」가 도구를 찾아 받고, 새 실패만 돌려보내고, 에이전트가 그것을 고치는가. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';

import { SYSTEM_PYTHON } from '../../src/checks/python.ts';
import { check, home } from './app.ts';
import { checkRounds, reviewWithChecks } from './checks.ts';
import { PY_MARK, PY_OLD_TEST, PY_REQUIREMENTS } from './python-seed.ts';
import { git } from './remote.ts';

export async function pythonRun(): Promise<void> {
  const s = await reviewWithChecks('가상 환경, 설치, 린트, 테스트를 찾았다');
  if (s.state !== 'REVIEW_WAIT') {
    return;
  }
  await checkRounds(s);

  const tree = join(home, 'work', 'acme__demo__wt', 'issue-1');
  const source = readFileSync(join(tree, 'greet.py'), 'utf8');
  console.log(`--- greet.py\n${source}\n---`);
  const said = Bun.spawnSync([SYSTEM_PYTHON, '-B', '-c', "import greet; print(greet.farewell('A'))"], { cwd: tree, env: cleanEnv() });
  const out = said.stdout.toString().trim();
  check('요청한 함수가 동작한다', out === 'Bye, A!', out || said.stderr.toString().slice(-300));
  check('새 함수에 규칙의 주석이 있다', new RegExp(`${PY_MARK}\\r?\\n(async )?def farewell`).test(source));
  check('옛 시험을 고치지 않았다', git(tree, 'status', '--porcelain', '--', PY_OLD_TEST, PY_REQUIREMENTS).trim() === '');
  check('이슈 작업트리에 의존성을 받지 않았다', !existsSync(join(tree, '.venv')));
}
