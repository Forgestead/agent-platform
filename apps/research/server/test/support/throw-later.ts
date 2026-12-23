import { existsSync } from 'node:fs';

/**
 * 시험용 미리 불러오기(`bun run --preload`): 환경 `RA_TEST_THROW_FILE` 의 파일이 생기면 처리되지 않은 예외를 던진다.
 * 정리 단계(`shutdown`)를 거치지 않는 끝(`fatal` 의 `process.exit(1)`)에서도 플랫폼 알림이 지워지는지 보려는 것이다
 * (`test/peers.test.ts`). 시각에 기대지 않게 시험이 알림을 확인한 뒤 파일을 만든다.
 * 신호(SIGUSR2)로 부르지 않는다: `bun test` 가 띄운 자식은 SIGUSR1, SIGUSR2 처리기를 달아도 기본 동작으로 죽었다(Bun 1.3.14 실측).
 */
const trigger = process.env.RA_TEST_THROW_FILE;
if (trigger !== undefined && trigger !== '') {
  const timer = setInterval(() => {
    if (existsSync(trigger)) {
      clearInterval(timer);
      throw new Error('시험: 일부러 던진 처리되지 않은 예외');
    }
  }, 50);
}
