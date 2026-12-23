/** 자식이 찍은 글의 끝부분만 쥔다. 켜지 못했을 때 까닭을 보여 주는 데 쓴다(전체는 플랫폼의 로그 파일에 있다). */
export class OutputTail {
  static readonly MAX_LINES = 40;
  static readonly MAX_LINE = 500;
  #lines: string[] = [];
  #reading: Promise<unknown>[] = [];

  clear(): void {
    this.#lines = [];
    this.#reading = [];
  }

  lines(): readonly string[] {
    return this.#lines;
  }

  /** 끝까지 읽는다. 읽지 않으면 파이프가 차서 자식이 멈춘다. */
  follow(stream: ReadableStream<Uint8Array>): void {
    const lines = this.#lines;
    this.#reading.push(
      (async () => {
        const decoder = new TextDecoder();
        let rest = '';
        for await (const chunk of stream) {
          const parts = (rest + decoder.decode(chunk, { stream: true })).split('\n');
          rest = parts.pop()!.slice(-OutputTail.MAX_LINE);
          push(lines, parts);
        }
        push(lines, [rest]);
      })().catch(() => {}),
    );
  }

  /** 자식이 끝난 뒤 남은 글까지 읽었을 때. 손자가 파이프를 쥐고 있을 수 있어 오래 기다리지 않는다. */
  async settled(limitMs = 500): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise((done) => {
      timer = setTimeout(done, limitMs);
    });
    await Promise.race([Promise.all(this.#reading), limit]);
    clearTimeout(timer);
  }
}

function push(lines: string[], more: readonly string[]): void {
  // 터미널 색 글자는 화면에서 깨져 보인다

  const clean = more.map((l) =>
    l
      .replace(/\u001b\[[0-9;]*m/g, '')
      .trimEnd()
      .slice(0, OutputTail.MAX_LINE),
  );
  lines.push(...clean.filter((l) => l !== ''));
  lines.splice(0, Math.max(0, lines.length - OutputTail.MAX_LINES));
}
