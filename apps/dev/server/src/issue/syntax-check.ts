import { join } from 'node:path';

import { SYSTEM_PYTHON, venvBin } from '../checks/python.ts';

/** 바뀐 파일의 문법만 보는 명령(파일을 실행하거나 고쳐 쓰지 않는다). */
export interface SyntaxCheck {
  readonly name: string;
  readonly command: readonly string[];
}

/** 명령 한 줄이 너무 길어지지 않게(Windows 는 32K) 한 번에 보는 파일 수. */
const MAX_FILES = 100;

/** `py_compile` 과 달리 `__pycache__` 를 남기지 않는다. */
const PYTHON = `import sys
bad = 0
for path in sys.argv[1:]:
    try:
        with open(path, 'rb') as f:
            compile(f.read(), path, 'exec', dont_inherit=True)
    except (SyntaxError, ValueError) as e:
        bad = 1
        print('%s:%s: error: %s' % (path, getattr(e, 'lineno', None) or 1, getattr(e, 'msg', e)))
print('Python %d.%d' % sys.version_info[:2])
sys.exit(bad)
`;

const RUBY = `bad = false
ARGV.each do |path|
  RubyVM::InstructionSequence.compile(File.read(path), path)
rescue SyntaxError => e
  bad = true
  puts e.message
end
puts "Ruby #{RUBY_VERSION}"
exit(bad ? 1 : 0)
`;

const PHP = `$bad = 0;
foreach (array_slice($argv, 1) as $path) {
  try { token_get_all(file_get_contents($path), TOKEN_PARSE); }
  catch (ParseError $e) { $bad = 1; echo $path, ':', $e->getLine(), ': error: ', $e->getMessage(), "\\n"; }
}
echo 'PHP ', PHP_VERSION, "\\n";
exit($bad);
`;

export async function syntaxChecks(root: string, changed: readonly string[]): Promise<SyntaxCheck[]> {
  const pick = (ext: string): string[] => changed.filter((f) => f.toLowerCase().endsWith(ext));
  const out: SyntaxCheck[] = [];
  const add = (language: string, files: readonly string[], command: readonly string[]): void => {
    if (files.length > 0) {
      const some = files.slice(0, MAX_FILES).map((f) => `./${f}`);
      const count = files.length > MAX_FILES ? `${files.length}개 중 ${MAX_FILES}개` : `${files.length}개`;
      out.push({ name: `${language} 문법 ${count}`, command: [...command, ...some] });
    }
  };
  const py = pick('.py');
  const venv = py.length > 0 ? await venvBin(root) : null;
  add('Python', py, [venv === null ? SYSTEM_PYTHON : join(venv, 'python'), '-W', 'ignore', '-I', '-c', PYTHON]);
  add('Ruby', pick('.rb'), ['ruby', '-e', RUBY, '--']);
  add('PHP', pick('.php'), ['php', '-r', PHP, '--']);
  return out;
}
