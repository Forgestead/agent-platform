/** `--python` 이 쓰는 프로젝트. `--checks` 처럼 린트와 시험은 처음부터 실패하고, 새 함수가 어길 규칙은 저장소 밖의 flake8 플러그인에만 있다. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** 함수 바로 위 줄에 있어야 하는 주석(실행마다 다르다. 실패한 린트의 출력을 봐야만 안다). */
export const PY_MARK = `# policy: ${crypto.randomUUID().slice(0, 8)}`;
export const PY_OLD_TEST = 'tests/test_legacy.py';
export const PY_REQUIREMENTS = 'requirements.txt';

const POLICY = `import ast


class SourcePolicy:
    name = 'source-policy'
    version = '1.0.0'

    def __init__(self, tree, filename, lines):
        self.tree, self.filename, self.lines = tree, filename, lines

    def run(self):
        if 'test' in self.filename:
            return
        for node in self.tree.body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                above = self.lines[node.lineno - 2].rstrip() if node.lineno > 1 else ''
                if above != ${JSON.stringify(PY_MARK)}:
                    yield node.lineno, 0, f'SP100 {node.name}() 바로 위 줄에 ${PY_MARK} 주석이 있어야 합니다', type(self)
`;
const SETUP = `from setuptools import setup

setup(
    name='source-policy',
    version='1.0.0',
    py_modules=['source_policy'],
    entry_points={'flake8.extension': ['SP1 = source_policy:SourcePolicy']},
)
`;

export function seedPython(repo: string, tool: string): void {
  mkdirSync(tool);
  writeFileSync(join(tool, 'setup.py'), SETUP);
  writeFileSync(join(tool, 'source_policy.py'), POLICY);
  writeFileSync(join(repo, 'greet.py'), 'def greet(name):\n    return "Helo, " + name + "!"\n');
  writeFileSync(join(repo, PY_REQUIREMENTS), `flake8\npytest\nsource-policy @ ${pathToFileURL(tool).href}\n`);
  writeFileSync(join(repo, '.gitignore'), '.venv\n__pycache__\n.pytest_cache\n');
  mkdirSync(join(repo, 'tests'));
  writeFileSync(join(repo, PY_OLD_TEST), 'from greet import greet\n\n\ndef test_legacy():\n    assert greet("A") == "Hi, A!"\n');
}
