/**
 * 엔진을 실제 Claude Code 로 돌려 본다(토큰을 쓴다 — CI 에서는 돌리지 않는다). SDK 버전을 올렸을 때 돌린다.
 * 사용: bun run engine:smoke [시험 이름…]   (이름을 주지 않으면 전부)
 *
 * 로그인된 Claude Code 가 설치돼 있어야 한다. 임시 폴더에서 haiku 로 짧게 돌리고, 끝나면 폴더를 지운다.
 */
import { basics, fallback } from './engine-smoke/basics.ts';
import { agent, check, database, failures, usage } from './engine-smoke/harness.ts';
import { review } from './engine-smoke/review.ts';
import { openScope } from './engine-smoke/scope-rig.ts';
import { gitScope, plantedSettingsScope, reviewScope } from './engine-smoke/scope-settings.ts';
import { stageScope } from './engine-smoke/scope-stages.ts';
import { workspaceScope } from './engine-smoke/scope-workspace.ts';

/**
 * 읽기 범위(3.8.2): 세션의 파일 도구가 작업 폴더와 부르는 쪽이 연 자리(참고 저장소·스킬·임시 파일 자리) 안만 읽고 쓰는지,
 * 플랫폼 알림 폴더가 막히는지. 모두 임시 루트 안에서 본다 — 사용자의 홈·알림 폴더(~/.forgestead)는 건드리지 않는다.
 * 함께 재는 것(판정 없이 적는다): 넘친 출력 파일(~/.claude/projects/…/tool-results) 읽기, 허용한 셸 명령(tail)의 밖 읽기,
 * 「바로 실행」의 밖 읽기.
 */
async function readscope(): Promise<void> {
  const s = openScope();
  const analyzePersisted = await stageScope(s);
  await workspaceScope(s);
  await reviewScope(s, analyzePersisted);
  await plantedSettingsScope(s);
  await gitScope(s);
  console.log(`    readscope 합계: $${s.total().toFixed(4)}`);
}

/** 돌리는 순서대로. */
const tests: Record<string, () => Promise<void>> = { ...basics, review, readscope, fallback };

const probe = await agent.selfTest();
console.log(`Claude Code: ${probe.message} (${agent.health().details.cli})`);
if (!probe.ok) {
  console.log('Claude Code 를 실행하지 못해 그만둡니다.');
  process.exit(1);
}
const wanted = process.argv.slice(2);
for (const [name, test] of Object.entries(tests)) {
  if (wanted.length > 0 && !wanted.includes(name)) {
    continue;
  }
  console.log(`\n[${name}]`);
  try {
    await test();
  } catch (e) {
    check(`${name}: 예외 없이 끝난다`, false, (e as Error).message.slice(0, 200));
  }
}
console.log(`\n구독 한도 정보: ${JSON.stringify(usage.plan()?.info ?? null)}`);
console.log(`연동 상태: ${JSON.stringify(agent.health())}`);
database.close();
console.log(failures.length === 0 ? '\n모두 확인했습니다.' : `\n실패 ${failures.length}건: ${failures.join(' / ')}`);
process.exit(failures.length === 0 ? 0 : 1);
