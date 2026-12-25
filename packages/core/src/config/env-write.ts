import { chmodSync, existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';

/** `.env` 한 줄에 그대로 적을 수 있는 값(따옴표, 공백, 주석, 줄바꿈이 없다). */
const PLAIN = /^[A-Za-z0-9_./:@+=,-]*$/;

/**
 * `.env` 의 값 몇 개를 바꾼다. 다른 줄과 주석은 그대로 두고, 있는 키는 그 줄을 바꾸고 없는 키는 끝에 더한다.
 * 같은 키가 여러 줄이면 모두 바꾼다(읽는 쪽은 마지막 줄을 쓴다). 주석 처리된 줄(`# KEY=`)은 건드리지 않는다.
 * 옆에 쓴 뒤 이름을 바꿔 넣으므로 쓰다가 끊겨도 옛 파일이 남는다. 권한은 소유자만 읽고 쓰게(600) 둔다.
 * 적을 수 없는 값이나 쓰기 실패는 던진다. **오류 글에 값을 싣지 않는다.**
 */
export function writeEnvValues(file: string, values: Readonly<Record<string, string>>): void {
  for (const [key, value] of Object.entries(values)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(key) || !PLAIN.test(value)) {
      throw new Error(`설정 파일에 적을 수 없는 값입니다: ${key}`);
    }
  }
  // 링크로 둔 설정 파일이면 링크가 아니라 가리키는 파일을 바꾼다
  const target = existsSync(file) ? realpathSync(file) : file;
  const before = existsSync(target) && statSync(target).isFile() ? readFileSync(target, 'utf8') : '';
  const eol = before.includes('\r\n') ? '\r\n' : '\n';
  const left = new Set(Object.keys(values));
  const lines = before.split(/\r?\n/).map((raw) => {
    const eq = raw.indexOf('=');
    const key = eq > 0 ? raw.slice(0, eq).trim() : '';
    if (!Object.hasOwn(values, key)) {
      return raw;
    }
    left.delete(key);
    return `${key}=${values[key]}`;
  });
  if (left.size > 0) {
    if (lines.at(-1) === '') {
      lines.pop();
    }
    lines.push(...[...left].map((key) => `${key}=${values[key]}`), '');
  }
  const temp = `${target}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, lines.join(eol), { encoding: 'utf8', mode: 0o600 });
    chmodSync(temp, 0o600);
    renameSync(temp, target);
  } catch (e) {
    rmSync(temp, { force: true });
    throw e;
  }
}
