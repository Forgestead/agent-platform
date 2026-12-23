import { afterEach, describe, expect, test } from 'bun:test';

import type { RunRequest } from '../src/agent/coding-agent.ts';
import { UsageLimitError } from '../src/agent/coding-agent.ts';
import { ciRun, DESIGN, editing, type Harness, harness, type HarnessOptions, issue, result, SUMMARY } from './support/issue-harness.ts';

/** 이슈 작업 중 대화(3.10.0): 단계마다 말이 어떻게 전해지고, 잃거나 보지 못한 결과를 승인하지 않는지. */

const PASS = result('## 판정\nPASS\n## 근거\n- 충족');
const INFO = { model: 'opus', effort: 'high', stage: 'ANALYZE' as const, startedAt: 1 };

let open: Harness[] = [];
afterEach(async () => {
  for (const h of open) {
    await h.settle();
    h.close();
  }
  open = [];
});

function setup(options: HarnessOptions = {}): Harness {
  const h = harness(options);
  h.github.add('acme/shop', [issue(1)]);
  open.push(h);
  return h;
}

async function toDesignWait(h: Harness): Promise<void> {
  h.agent.script.push(result(DESIGN));
  await h.service.scan();
  await h.settle();
  expect(h.session(1).state).toBe('DESIGN_WAIT');
}

/** 대화(버튼으로 보낸 「진행」은 뺀다). */
const chat = (h: Harness) =>
  h.service
    .chatOf(1)!
    .items.filter((i) => i.text !== '진행')
    .map((i) => [i.from, i.text, i.status]);
const states = (h: Harness) =>
  h
    .eventsOf(1)
    .filter((e) => e.kind === 'STATE')
    .map((e) => e.message);

describe('도는 중', () => {
  test('바로 넣고, 읽으면 전함으로 바뀌고, 「## 답변」이 대화에 남는다', async () => {
    const h = setup();
    h.agent.script.push((request: RunRequest) => {
      h.agent.running.set(request.sessionId, INFO);
      expect(h.service.chatOf(1)).toMatchObject({ delivery: 'live' });
      expect(h.service.sendMessage(1, '왜 A.java 인가요?')).toMatchObject({ ok: true, delivery: 'live' });
      expect(chat(h)).toEqual([['user', '왜 A.java 인가요?', 'waiting']]);
      const told = h.agent.told[0]!;
      expect(told.text).toContain('왜 A.java 인가요?');
      request.onTold!(told.id, true);
      request.listener!('TEXT', '## 답변 …', '## 답변\n널 확인이 거기 없어서입니다.');
      request.listener!('TEXT', '설계', DESIGN);
      h.agent.running.clear();
      return result(DESIGN);
    });
    await h.service.scan();
    await h.settle();
    expect(chat(h)).toEqual([
      ['user', '왜 A.java 인가요?', 'delivered'],
      ['agent', '널 확인이 거기 없어서입니다.', null],
    ]);
    expect(h.session(1)).toMatchObject({ state: 'DESIGN_WAIT', feedbackRounds: 0 });
  });

  test('읽지 못한 채 끝나면 확인 대기의 피드백으로 잇는다', async () => {
    const h = setup();
    h.agent.script.push((request: RunRequest) => {
      h.agent.running.set(request.sessionId, INFO);
      h.service.sendMessage(1, '로그도 남겨 주세요');
      h.agent.running.clear();
      return result(DESIGN);
    }, result(DESIGN));
    await h.service.scan();
    await h.settle();
    expect(h.agent.requests).toHaveLength(2);
    expect(h.agent.requests[1]!.prompt).toContain('로그도 남겨 주세요');
    expect(h.session(1)).toMatchObject({ state: 'DESIGN_WAIT', feedbackRounds: 1 });
    expect(chat(h)).toEqual([['user', '로그도 남겨 주세요', 'delivered']]);
  });

  test('분석이 사용량 한도로 처음부터 다시 돌면 읽은 말도 다시 싣는다', async () => {
    const h = setup();
    h.agent.script.push((request: RunRequest) => {
      h.agent.running.set(request.sessionId, INFO);
      h.service.sendMessage(1, 'B 도 봐 주세요');
      request.onTold!(h.agent.told[0]!.id, true);
      h.agent.running.clear();
      h.usage.limited = true;
      throw new UsageLimitError('한도', new Date(h.clock.now + 1000), 0);
    });
    await h.service.scan();
    await h.settle();
    expect(h.session(1).state).toBe('NEW');
    h.usage.limited = false;
    h.agent.script.push(result(DESIGN));
    await h.service.scan();
    await h.settle();
    expect(h.agent.requests[1]!.prompt).toContain('B 도 봐 주세요');
  });
});

describe('돌고 있지 않을 때', () => {
  test('확인 대기면 피드백으로 바로 전한다', async () => {
    const h = setup();
    await toDesignWait(h);
    h.agent.script.push(result(DESIGN));
    expect(h.service.sendMessage(1, '이슈 본문의 두 번째 항목도요')).toMatchObject({ ok: true, delivery: 'feedback' });
    await h.settle();
    // 「이슈 …」로 시작해도 명령으로 읽지 않는다
    expect(h.agent.requests[1]!.prompt).toContain('이슈 본문의 두 번째 항목도요');
    expect(h.session(1).feedbackRounds).toBe(1);
  });

  test('검증 중에 온 말은 검증 뒤에 전한다. 리뷰 확인 자동이어도 먼저 반영한다', async () => {
    const h = setup();
    h.automation.setAutoReview(true);
    await toDesignWait(h);
    let sent = false;
    h.verifier.during = () => {
      if (!sent) {
        sent = true;
        expect(h.service.sendMessage(1, '이름을 바꿔 주세요')).toMatchObject({ delivery: 'queued' });
      }
    };
    h.agent.script.push(editing(h.git, ['A.java'], result(SUMMARY)), PASS, result(SUMMARY), PASS);
    h.service.injectReply('진행', 1);
    await h.settle();
    expect(states(h)).toContain('REVIEW_WAIT → FIXING');
    expect(states(h).filter((s) => s === 'VERIFYING → PUSHING')).toHaveLength(1);
    expect(h.agent.requests[3]!.prompt).toContain('이름을 바꿔 주세요');
  });

  test('검증이 실패해 다시 고치면 그 실행에 싣는다', async () => {
    const h = setup();
    await toDesignWait(h);
    let round = 0;
    h.verifier.during = () => {
      if (++round === 1) {
        h.service.sendMessage(1, '이름을 바꿔 주세요');
      }
    };
    h.agent.script.push(editing(h.git, ['A.java'], result(SUMMARY)), result('## 판정\nFAIL\n## 근거\n- x'), result(SUMMARY), PASS);
    h.service.injectReply('진행', 1);
    await h.settle();
    expect(h.agent.requests[3]!.prompt).toContain('자동 검증에서 실패');
    expect(h.agent.requests[3]!.prompt).toContain('이름을 바꿔 주세요');
    expect(h.session(1)).toMatchObject({ state: 'REVIEW_WAIT', feedbackRounds: 0 });
  });

  test('한도 중이면 두었다가 풀린 뒤 전한다', async () => {
    const h = setup();
    await toDesignWait(h);
    h.usage.limited = true;
    expect(h.service.sendMessage(1, '하나 더')).toMatchObject({ ok: true, delivery: 'queued' });
    await h.settle();
    expect(h.agent.requests).toHaveLength(1);
    h.usage.limited = false;
    h.agent.script.push(result(DESIGN));
    await h.service.scan();
    await h.settle();
    expect(h.agent.requests[1]!.prompt).toContain('하나 더');
  });
});

describe('받지 않는 것', () => {
  test('승인·병합·중단 같은 결정, 빈 글, 너무 긴 글', async () => {
    const h = setup();
    await toDesignWait(h);
    for (const word of ['진행', '병합', '중단', '검증', 'diff', '상태', '  ', 'x'.repeat(8001)]) {
      expect(h.service.sendMessage(1, word), word).toMatchObject({ ok: false, delivery: null });
    }
    expect(h.session(1).state).toBe('DESIGN_WAIT');
    expect(chat(h)).toEqual([]);
  });

  test('끝난 세션·없는 세션. 끝날 때 남은 말은 전하지 못함으로 접고, 다시 시작하면 비운다', async () => {
    const h = setup();
    await toDesignWait(h);
    h.usage.limited = true;
    h.service.sendMessage(1, '하나 더');
    await h.service.abortSession(1);
    await h.settle();
    expect(h.session(1).state).toBe('ABORTED');
    expect(chat(h)).toEqual([['user', '하나 더', 'dropped']]);
    expect(h.log(1).some((l) => l.includes('전하지 못한 말 1개'))).toBe(true);
    expect(h.service.sendMessage(1, '또')).toMatchObject({ ok: false });
    expect(h.service.chatOf(1)).toMatchObject({ delivery: null });
    expect(h.service.sendMessage(99, '또')).toMatchObject({ ok: false });
    expect(h.service.chatOf(99)).toBeNull();
    await h.service.command('acme/shop#1');
    expect(h.messages.list(1)).toEqual([]);
  });
});

test('다시 띄우면 넣어 둔 채 끊긴 말을 줄로 되돌린다', async () => {
  const h = setup();
  await toDesignWait(h);
  const row = h.messages.insert(1, 1, '끊긴 말');
  h.messages.mark([row.id], 'SENT');
  await h.service.start();
  h.agent.script.push(result(DESIGN));
  await h.service.scan();
  await h.settle();
  expect(h.agent.requests[1]!.prompt).toContain('끊긴 말');
});

describe('전하다 실패했을 때', () => {
  test('오류 결과로 끝난 실행에 실은 말은 줄로 되돌리고, 피드백까지 실패하면 저절로 되풀이하지 않는다', async () => {
    const h = setup();
    await toDesignWait(h);
    let round = 0;
    h.verifier.during = () => {
      if (++round === 1) {
        h.service.sendMessage(1, '이름을 바꿔 주세요');
      }
    };
    const broken = result('', { error: true });
    h.agent.script.push(editing(h.git, ['A.java'], result(SUMMARY)), result('## 판정\nFAIL\n## 근거\n- x'), broken, broken);
    h.service.injectReply('진행', 1);
    await h.settle();
    // 자동 재수정(실패) → 리뷰 확인 → 피드백(실패) → 리뷰 확인에서 멈춘다
    expect(h.agent.requests).toHaveLength(5);
    expect(h.agent.requests[4]!.prompt.split('이름을 바꿔 주세요')).toHaveLength(2); // 한 번만 싣는다
    expect(h.session(1).state).toBe('REVIEW_WAIT');
    expect(chat(h)).toEqual([['user', '이름을 바꿔 주세요', 'waiting']]);
    await h.service.scan();
    await h.settle();
    expect(h.agent.requests).toHaveLength(5);
    // 다음 피드백 실행이 함께 싣는다
    h.agent.script.push(result(SUMMARY), PASS);
    h.service.injectReply('다시 해 주세요', 1);
    await h.settle();
    expect(h.agent.requests[5]!.prompt).toContain('이름을 바꿔 주세요');
    expect(chat(h).find((c) => c[1] === '이름을 바꿔 주세요')).toEqual(['user', '이름을 바꿔 주세요', 'delivered']);
  });

  test('선분석 중 다시 띄우면 읽은 말도 다시 싣는다', async () => {
    const h = setup();
    await toDesignWait(h);
    const row = h.messages.insert(1, 1, 'B 도 봐 주세요');
    h.messages.mark([row.id], 'DELIVERED');
    const s = h.session(1);
    s.state = 'PREPARING';
    h.sessions.update(s);
    await h.service.start();
    h.agent.script.push(result(DESIGN));
    await h.service.scan();
    await h.settle();
    expect(h.agent.requests[1]!.prompt).toContain('B 도 봐 주세요');
  });

  test('자동으로 올리기 직전에 온 말도 먼저 반영한다', async () => {
    const h = setup();
    h.automation.setAutoReview(true);
    await toDesignWait(h);
    const original = h.git.hasChanges.bind(h.git);
    let calls = 0;
    h.git.hasChanges = async (dir) => {
      const changed = await original(dir);
      if (h.session(1).state === 'VERIFYING' && ++calls === 2) {
        expect(h.service.sendMessage(1, '이름을 바꿔 주세요')).toMatchObject({ delivery: 'queued' });
      }
      return changed;
    };
    h.agent.script.push(editing(h.git, ['A.java'], result(SUMMARY)), PASS, result(SUMMARY), PASS);
    h.service.injectReply('진행', 1);
    await h.settle();
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(states(h)).toContain('REVIEW_WAIT → FIXING');
    expect(states(h).filter((x) => x === 'VERIFYING → PUSHING')).toHaveLength(1);
    expect(chat(h)[0]).toEqual(['user', '이름을 바꿔 주세요', 'delivered']);
  });
});

describe('PR 단계', () => {
  async function toCiWait(): Promise<Harness> {
    const h = setup();
    h.automation.setPrAutomation(true);
    h.automation.setReviewLevel('off');
    await toDesignWait(h);
    h.agent.script.push(result(SUMMARY), PASS);
    h.service.injectReply('진행', 1);
    await h.settle();
    h.service.injectReply('진행', 1);
    await h.settle();
    expect(h.session(1).state).toBe('CI_WAIT');
    return h;
  }
  async function check(h: Harness): Promise<void> {
    h.clock.now += 11 * 60_000;
    await h.service.checkPrs();
    await h.settle();
  }

  test('질문의 답이 「## 반박」에만 있어도 대화에 보인다', async () => {
    const h = await toCiWait();
    expect(h.service.sendMessage(1, '왜 바꿨나요?')).toMatchObject({ delivery: 'queued' });
    h.github.setPr(1, { checks: [ciRun('test', 'SUCCESS')] });
    h.agent.script.push(result('## 변경 요약\n없음\n## 반박\n널 확인이 없어서입니다.'));
    await check(h);
    expect(h.agent.requests.at(-1)!.prompt).toContain("'## 답변'");
    expect(chat(h)).toEqual([
      ['user', '왜 바꿨나요?', 'delivered'],
      ['agent', '널 확인이 없어서입니다.', null],
    ]);
  });

  test('다른 사람의 커밋이 들어온 병합 대기에는 저절로 넘기지 않는다', async () => {
    const h = await toCiWait();
    h.service.sendMessage(1, '로그도 남겨 주세요');
    const runs = h.agent.requests.length;
    const other = 'b'.repeat(40);
    h.github.setPr(1, { headRefOid: other });
    await check(h);
    await h.service.scan();
    await h.settle();
    expect(h.session(1)).toMatchObject({ state: 'MERGE_WAIT', headSha: other });
    expect(JSON.parse(h.session(1).pushedShas)).not.toContain(other);
    expect(h.agent.requests).toHaveLength(runs);
    expect(chat(h)).toEqual([['user', '로그도 남겨 주세요', 'waiting']]);
  });

  test('작업트리를 준비하지 못해 실행이 시작하지 않으면 전함으로 적지 않고, 되풀이하지도 않는다', async () => {
    const h = await toCiWait();
    h.service.sendMessage(1, '로그도 남겨 주세요');
    h.git.syncToRemote = async () => {
      throw new Error('끊김');
    };
    h.github.setPr(1, { checks: [ciRun('test', 'SUCCESS')] });
    await check(h);
    await h.service.scan();
    await h.settle();
    expect(states(h).filter((x) => x === 'MERGE_WAIT → PR_FIXING')).toHaveLength(1);
    expect(h.session(1).state).toBe('MERGE_WAIT');
    expect(chat(h)).toEqual([['user', '로그도 남겨 주세요', 'waiting']]);
  });
});
