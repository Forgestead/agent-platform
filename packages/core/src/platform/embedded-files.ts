/**
 * 실행 파일에 넣은 파일(화면 파일은 `http/embedded-static.ts`). 이름 → 실행 파일 안의 경로(`/$bunfs/root/…`).
 * 빌드(`product/build-executable.ts` 의 `files`)가 만든 진입점이 기동 전에 넣는다. 소스로 돌 때는 비어 있어 제품이
 * `node_modules` 의 파일을 쓴다. 이 경로는 이 프로세스만 읽을 수 있다: 다른 프로그램(브라우저 등)에 주려면 꺼내 써야 한다.
 */
let files: ReadonlyMap<string, string> = new Map();

export function registerEmbeddedFiles(list: Readonly<Record<string, string>>): void {
  files = new Map(Object.entries(list));
}

/** 넣은 파일 전부(소스로 돌면 비어 있다). */
export function embeddedFiles(): ReadonlyMap<string, string> {
  return files;
}
