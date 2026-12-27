import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { changesChecks, type CheckPlan, detectChecks, withCommand } from '../src/checks/detect.ts';
import { failureLines, newFailures } from '../src/checks/failures.ts';
import { checkMappers, mapperMethods, scanXml } from '../src/checks/mapper-check.ts';
import { isTestFile, testsToProve } from '../src/checks/new-tests.ts';
import type { CommandOutcome } from '../src/checks/run-command.ts';
import { GateMemory, runSteps } from '../src/checks/run-steps.ts';

let root: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'checks-')));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const put = (path: string, text: string | object) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), typeof text === 'string' ? text : JSON.stringify(text));
};
const names = (plan: CheckPlan) => plan.steps.map((s) => `${s.kind} ${s.dir}| ${s.display}`);

describe('검사 찾기', () => {
  test('Maven 여러 모듈은 맨 위에서 한 번, 화면 폴더의 스크립트는 따로', async () => {
    put('pom.xml', '<project/>');
    put('api/pom.xml', '<project/>');
    put('web/package.json', { scripts: { serve: 'x', build: 'vue-cli-service build', lint: 'vue-cli-service lint', 'test:unit': 'jest' } });
    put('web/package-lock.json', '{}');
    expect(names(await detectChecks(root))).toEqual([
      'install web| npm ci --no-audit --no-fund',
      'lint web| npm run lint -- --no-fix',
      'build | mvn -B -q test-compile',
      'build web| npm run build',
      'test | mvn -B -q -fae test',
      'test web| npm run test:unit',
    ]);
  });

  test.skipIf(process.platform === 'win32')('Gradle 래퍼와 매퍼 XML', async () => {
    put('settings.gradle', '');
    put('app/build.gradle', '');
    put('gradlew', '');
    put('app/src/main/resources/mapper/A.xml', '<mapper namespace="a.A"></mapper>');
    expect(names(await detectChecks(root))).toEqual([
      'mapper | XML 문법, 인터페이스 메서드와 id 짝',
      'build | ./gradlew --no-daemon -q testClasses',
      'test | ./gradlew --no-daemon --console=plain --continue test',
    ]);
  });

  test('TypeScript 는 스크립트가 없으면 tsc, 나눠 둔 설정이면 뺀다. 파일을 고치는 린트는 표시한다', async () => {
    put('a/package.json', { scripts: { lint: 'eslint . --fix' }, devDependencies: { typescript: '5' } });
    put('a/tsconfig.json', '{}');
    put('b/package.json', { devDependencies: { typescript: '5' } });
    put('b/tsconfig.json', '{"references": []}');
    const plan = await detectChecks(root);
    expect(names(plan)).toEqual([
      'install a| npm install --no-package-lock --no-audit --no-fund',
      'typecheck a| npx --no-install tsc --noEmit',
      'lint a| npm run lint',
    ]);
    expect(plan.steps.map((s) => s.rewrites)).toEqual([false, false, true]);
  });

  test('워크스페이스의 하위 폴더는 위의 잠금 파일로 한 번만 설치한다', async () => {
    put('package.json', { workspaces: ['packages/*'], scripts: { lint: 'eslint .' } });
    put('yarn.lock', '');
    put('packages/a/package.json', { scripts: { test: 'jest' } });
    expect(names(await detectChecks(root))).toEqual([
      'install | yarn install --frozen-lockfile',
      'lint | yarn run lint',
      'test packages/a| yarn run test',
    ]);
  });

  test('끝나지 않는 시험과 비어 있는 시험은 뺀다', async () => {
    put('a/package.json', { scripts: { test: 'jest --watch' } });
    put('b/package.json', { scripts: { test: 'echo "Error: no test specified" && exit 1' } });
    const plan = await detectChecks(root);
    expect(plan.steps).toEqual([]);
    expect(plan.notes).toEqual(['a/package.json의 test: 끝나지 않는 명령(watch)이라 뺐습니다']);
  });

  test('정해 둔 명령이 있으면 설치와 그 명령만', async () => {
    put('package.json', { scripts: { lint: 'eslint .', test: 'jest' } });
    const plan = withCommand(await detectChecks(root), 'make check');
    expect(plan.steps.map((s) => s.kind)).toEqual(['install', 'custom']);
    expect(plan.steps[1]!.needs).toEqual([plan.steps[0]!.id]);
  });

  test('검사를 바꾸는 파일', () => {
    const yes = [
      'package.json',
      'web/.eslintrc.js',
      'eslint.config.mjs',
      'tsconfig.app.json',
      'pom.xml',
      'app/build.gradle.kts',
      'gradlew',
    ];
    const no = ['src/App.vue', 'src/main/java/A.java', 'docs/package.md', 'src/eslintRules/index.html'];
    expect(yes.filter((f) => !changesChecks(f))).toEqual([]);
    expect(no.filter(changesChecks)).toEqual([]);
  });
});

describe('MyBatis 매퍼', () => {
  const XML = (body: string) =>
    `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE mapper PUBLIC "-//mybatis.org//DTD Mapper 3.0//EN" "http://mybatis.org/dtd/mybatis-3-mapper.dtd">\n<mapper namespace="com.acme.UserMapper">\n${body}\n</mapper>\n`;
  const check = async (body: string, java: string) => {
    put('src/main/resources/mapper/UserMapper.xml', XML(body));
    put('src/main/java/com/acme/UserMapper.java', java);
    return checkMappers(root);
  };

  test('올바른 매퍼는 문제가 없다', async () => {
    const xml = `<!-- a < b && c -->
      <sql id="cols">id, name</sql>
      <select id="find" resultType="map">SELECT <include refid="cols"/> FROM u WHERE a &lt; 1 <![CDATA[ AND b < 2 && c ]]> AND d > 3
        <if test="name != null and age &gt; 3">AND name = #{name}</if></select>`;
    expect(await check(xml, 'interface UserMapper { List<Map<String, Object>> find(@Param("name") String name, int age); }')).toEqual([]);
  });

  test('SQL 에 그대로 쓴 부등호와 짝이 맞지 않는 태그를 줄 번호와 함께 알린다', async () => {
    expect(await check('<select id="a">\nWHERE x < 3</select>', '')).toEqual([
      'src/main/resources/mapper/UserMapper.xml:5 「<」는 「&lt;」나 CDATA로 써야 합니다',
    ]);
    expect((await check('<select id="a"><if test="x"></select>', ''))[0]).toContain(
      '태그의 짝이 맞지 않습니다: </select>(4번째 줄의 <if>)',
    );
    expect(scanXml('<a><b></a>').error?.message).toContain('짝');
    expect(scanXml('<a x="1" x="2"/>').error?.message).toContain('겹칩니다');
    expect(scanXml('<a>').error?.message).toBe('<a>이 닫히지 않았습니다');
  });

  test('id 가 없는 메서드와 겹친 id', async () => {
    const java = 'public interface UserMapper {\n  User find(long id);\n  int remove(long id);\n}';
    expect(await check('<select id="find">x</select>\n<select id="find">y</select>', java)).toEqual([
      'src/main/resources/mapper/UserMapper.xml:5 id가 겹칩니다: find',
      'src/main/java/com/acme/UserMapper.java remove()에 맞는 id가 매퍼 XML에 없습니다',
    ]);
  });

  test('애너테이션 SQL, default, static, 상수는 XML 이 없어도 된다', () => {
    const java = `
      /** find(long) */
      @Mapper
      public interface UserMapper extends BaseMapper<User> {
        String T = String.valueOf(1); // old();
        @Select({"<script>", "SELECT ';' FROM u WHERE id = #{id}", "</script>"})
        User byAnnotation(@Param("id") long id);
        @SelectProvider(type = P.class, method = "x") User byProvider();
        default User one(long id) { return find(id, "a;b"); }
        static int zero() { return 0; }
        @Deprecated
        List<User> find(@Param("id") long id, @Param("name") String name);
        <T extends User> T generic(Class<T> type) throws java.io.IOException;
      }`;
    expect(mapperMethods(java)).toEqual(['find', 'generic']);
    expect(mapperMethods('class A { void x(); }')).toEqual([]);
  });
});

describe('실패 견주기', () => {
  const keys = (out: string) => failureLines(out, '/w').map((f) => f.key);

  test('줄 번호와 폴더가 달라도 같은 실패다', () => {
    const before = failureLines('/w/src/a.ts(3,5): error TS2322: Type mismatch.', '/w');
    const after = failureLines('/x/src/a.ts(9,1): error TS2322: Type mismatch.\n/x/src/b.ts(1,1): error TS2304: No name.', '/x');
    expect(newFailures(before, after).map((f) => f.text)).toEqual(['src/b.ts(1,1): error TS2304: No name.']);
  });

  test('같은 글이 늘어난 만큼 새 실패다', () => {
    const line = 'src/a.ts(1,1): error TS2304: No name.';
    expect(newFailures(failureLines(line, '/w'), failureLines(`${line}\n${line}`, '/w'))).toHaveLength(1);
  });

  test('ESLint 는 파일 이름을 붙이고 경고와 합계는 뺀다', () => {
    expect(
      keys("/w/src/a.vue\n  3:1  error  'x' is not defined  no-undef\n  4:1  warning  y  z\n\n✖ 2 problems (1 error, 1 warning)"),
    ).toEqual(["src/a.vue: 0:0 error 'x' is not defined no-undef"]);
  });

  test('Maven 의 안내 줄은 실패가 아니다', () => {
    expect(
      keys(
        '[ERROR] Tests run: 2, Failures: 1, Errors: 0, Skipped: 0\n[ERROR] Failures: \n[ERROR]   CalcTest.adds:11 expected: <3> but was: <-1>\n[ERROR] \n[ERROR] There are test failures.\n[ERROR] -> [Help 1]',
      ),
    ).toEqual(['[ERROR] CalcTest.adds:0 expected: <0> but was: <-0>']);
  });

  test('모르는 도구면 error, failed 같은 말이 든 줄', () => {
    expect(keys('ok\nModule not found: Error: cannot resolve x')).toEqual(['Module not found: Error: cannot resolve x']);
  });
});

describe('새 시험 가리기', () => {
  test('시험 파일', () => {
    const yes = [
      'src/test/java/a/FooTest.java',
      'a/src/test/resources/x.json',
      'src/a.spec.ts',
      'src/__tests__/a.js',
      'test/a.ts',
      'FooIT.java',
    ];
    const no = ['src/main/java/a/Latest.java', 'src/contest/a.js', 'src/test-utils.ts', 'src/main/java/a/Audit.java', 'src/inspect.ts'];
    expect(yes.filter((f) => !isTestFile(f))).toEqual([]);
    expect(no.filter(isTestFile)).toEqual([]);
  });

  test('가까운 폴더의 시험 명령에 나누고, 시험이나 문서만 바뀌었으면 보지 않는다', async () => {
    put('package.json', { scripts: { test: 'jest' } });
    put('web/package.json', { scripts: { test: 'vitest run' } });
    const { steps } = await detectChecks(root);
    const wanted = (...changed: string[]) => [...testsToProve(steps, changed)].map(([s, files]) => [s.dir, ...files]);
    expect(wanted('src/a.ts', 'test/a.test.ts', 'web/src/b.spec.ts')).toEqual([
      ['', 'test/a.test.ts'],
      ['web', 'web/src/b.spec.ts'],
    ]);
    expect(wanted('README.md', 'test/a.test.ts')).toEqual([]);
    expect(wanted('src/a.ts')).toEqual([]);
  });
});

describe('검사 실행', () => {
  /** 놓인 코드(`which`)와 명령으로 답을 고르는 가짜 실행기. */
  const gate = async (answers: Record<string, string | null>, memory = new GateMemory()) => {
    let which = '';
    const ran: string[] = [];
    const plan = await detectChecks(root);
    const results = await runSteps({
      root,
      steps: plan.steps,
      timeoutMs: 1000,
      aborted: () => false,
      compare: {
        memory,
        use: async (w) => {
          which = w;
        },
      },
      run: async (cmd): Promise<CommandOutcome> => {
        const key = `${which} ${cmd.filter((c) => c !== 'cmd' && c !== '/c').join(' ')}`;
        ran.push(key);
        const out = answers[key] ?? null;
        return { end: 'exit', code: out === null ? 0 : 1, output: out ?? '', elapsedMs: 1 };
      },
    });
    return { ran, results: results.map((r) => `${r.status} ${r.name.split(':')[0]}`), outputs: results.map((r) => r.output) };
  };
  const INSTALL = 'npm ci --no-audit --no-fund';

  beforeEach(() => {
    put('package.json', { scripts: { lint: 'eslint .', test: 'jest' } });
    put('package-lock.json', '{}');
  });

  test('모두 통과하면 수정 전 코드를 돌리지 않는다', async () => {
    const r = await gate({});
    expect(r.ran).toEqual([`after ${INSTALL}`, 'after npm run lint', 'after npm run test']);
    expect(r.results).toEqual(['ok 의존성 설치', 'ok 린트', 'ok 테스트']);
  });

  test('실패한 것만 수정 전 코드에서 다시 돌리고, 새 실패만 실패로 적는다', async () => {
    const r = await gate({
      'after npm run lint': 'a.js(1,1): error TS1: old',
      'before npm run lint': 'a.js(9,9): error TS1: old',
      'after npm run test': '  ● old case\n  ● new case',
      'before npm run test': '  ● old case',
    });
    expect(r.ran.slice(3)).toEqual(['before npm run lint', 'before npm run test']); // 잠금 파일이 같아 다시 설치하지 않는다
    expect(r.results).toEqual(['ok 의존성 설치', 'skip 린트', 'fail 테스트']);
    expect(r.outputs[1]).toContain('수정 전 코드에서도 같은 실패입니다');
    expect(r.outputs[2]).toBe('새 실패 1개(수정 전에도 있던 실패는 뺐습니다)\n● new case');
  });

  test('다음 회차에는 수정 전 결과와 설치를 다시 쓴다', async () => {
    const memory = new GateMemory();
    const answers = { 'after npm run test': '● a', 'before npm run test': '● a' };
    await gate(answers, memory);
    expect((await gate(answers, memory)).ran).toEqual(['after npm run lint', 'after npm run test']);
  });

  test('설치가 수정 전에도 안 되면 모두 돌지 못함, 수정 뒤에만 안 되면 실패', async () => {
    expect((await gate({ [`after ${INSTALL}`]: 'npm error x', [`before ${INSTALL}`]: 'npm error x' })).results).toEqual([
      'skip 의존성 설치',
      'skip 린트',
      'skip 테스트',
    ]);
    expect((await gate({ [`after ${INSTALL}`]: 'npm error x' })).results).toEqual(['fail 의존성 설치', 'skip 린트', 'skip 테스트']);
  });
});
