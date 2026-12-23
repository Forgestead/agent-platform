import type { MergeGateView } from '../../src/api/agent.ts';
import { parseMergeGate } from '../../src/issue/merge-gate-text.ts';
import { check, home } from './app.ts';
import type { PrRun } from './ci-fix.ts';
import { headOf, merges } from './fake-github.ts';
import { AUTO, MODEL_DEPENDENT_ITEMS, REVIEW } from './options.ts';
import { git, origin, root } from './remote.ts';
import { events, reviewComments, reviewsOf, type SessionJson, waitFor } from './sessions.ts';

/** CI 통과 뒤 리뷰와 관문이 끝난 모양. */
export interface ReviewEnd {
  t: SessionJson;
  autoMerged: boolean;
  reviewHandedOver: boolean;
}

/** PR 리뷰와 관문이 끝날 때까지 기다리고 관문 기록을 본다. */
export async function reviewAndGate(id2: number): Promise<ReviewEnd> {
  // 리뷰가 지적하면 리뷰 지적 반영 → CI → 리뷰를 한 바퀴(상한까지 두 바퀴) 더 돈다(바퀴마다 확인 주기 1분 × 2 + 세션들).
  // 리뷰 지적 반영 커밋이 가짜 CI 의 머리글 검사에 다시 걸리면 CI 수정도 한 번 더 돈다
  // 자동 병합(--auto)이 관문을 모두 지나면 병합 대기 없이 DONE 으로 끝난다(waitFor 는 DONE 에서도 돌아온다)
  const t = await waitFor(['MERGE_WAIT'], id2, REVIEW ? 20 * 60_000 : 4 * 60_000);
  const gate: MergeGateView | null = parseMergeGate(t.mergeGate);
  const autoMerged = AUTO && t.state === 'DONE' && t.mergeKind === 'auto';
  // haiku 의 리뷰 판정은 흔들린다: 처음부터 통과하기도, 지적 → 수정 → 통과하기도, 끝까지 지적해(상한·반박) 사람에게 넘어가기도 한다.
  // 셋 다 흐름은 온전히 돈 것이다 — 리뷰가 지적한 적이 있으면 「리뷰 지적으로 사람에게」도 받는다.
  // 리뷰가 통과하면 관문이 평가한다(3.7.0): 관찰 모드면 「자동이었다면 병합/보류」, on 이면 자동 병합하거나 보류(병합 대기)
  const gateReason = AUTO ? 'CI·리뷰 통과 — 자동 병합 보류(' : 'CI·리뷰 통과 — 관찰 모드: 자동이었다면 ';
  const reviewPassed = autoMerged || (t.state === 'MERGE_WAIT' && (t.waitReason ?? '').startsWith(gateReason));
  const reviewHandedOver =
    REVIEW &&
    !reviewPassed &&
    [/^리뷰 지적 — 자동 수정 \d+회를 다 씀$/, /^리뷰 지적에 반박 — 사람 판단: /, /^같은 리뷰 지적에 앞서 반박함 — 사람 판단$/].some((re) =>
      re.test(t.waitReason ?? ''),
    );
  if (REVIEW) {
    check(
      `CI 통과 → PR 리뷰 → ${AUTO ? '자동 병합(또는 관문 보류로 병합 대기)' : '병합 대기'}(리뷰 통과, 또는 리뷰 지적으로 사람에게)`,
      (t.state === 'MERGE_WAIT' || autoMerged) && (reviewPassed || reviewHandedOver),
      `${t.state} ${t.waitReason ?? t.lastError ?? ''}`,
    );
    if (reviewHandedOver) {
      console.log(`    (리뷰가 끝까지 지적해 사람에게 넘어감 — ${t.waitReason ?? ''})`);
    }
  } else {
    check(
      'CI 통과 → 병합 대기(리뷰 꺼짐)',
      t.state === 'MERGE_WAIT' && t.waitReason === 'CI 통과 — 리뷰 꺼짐, 사람 확인',
      t.waitReason ?? t.lastError ?? '',
    );
  }
  if (reviewPassed) {
    const held = (gate?.items ?? []).filter((i) => !i.ok);
    console.log(
      `    관문(${gate?.mode ?? '-'}): ${gate === null ? '기록 없음' : gate.wouldMerge ? '모두 통과' : held.map((i) => `${i.name} — ${i.detail ?? ''}`).join(' / ')}`,
    );
    check(
      '관문 기록(merge_gate)이 이 head 의 것이다(항목 일곱)',
      gate !== null && gate.headSha === t.headSha && gate.items.length === 7 && gate.mode === (AUTO ? 'on' : 'observe'),
      `${gate?.mode ?? '-'} ${gate?.headSha.slice(0, 7) ?? ''}`,
    );
    if (AUTO) {
      // 리뷰의 거부·내장 리뷰어로 대신함·모델이 더한 위험 경로 파일은 실행마다 다르다 — 그런 항목에만 걸렸으면 사람 병합으로 이어 간다
      check(
        '자동 병합: 관문을 모두 지나 병합했거나, 모델에 따라 걸리는 항목(리뷰·위험 규칙)에만 걸렸다',
        autoMerged ? gate?.wouldMerge === true : held.length > 0 && held.every((i) => MODEL_DEPENDENT_ITEMS.includes(i.key)),
        held.map((i) => i.key).join(', '),
      );
    } else {
      check('관찰 모드는 병합하지 않는다', merges.length === 0 && t.mergeAttemptKind === null, `${merges.length}건`);
      // 가짜 저장소에는 main 하나뿐이라 개발 브랜치를 정할 수 없다 — 대상 항목이 그것으로 걸려야 관문이 실제 값을 읽은 것이다
      const target = gate?.items.find((i) => i.key === 'target');
      check(
        '관찰 모드: 개발 브랜치를 정하지 않아 대상 항목이 걸린다',
        target?.ok === false && (target.detail ?? '').includes('개발 브랜치를 프로젝트 설정에 정하세요'),
        target?.detail ?? '',
      );
    }
  }
  return { t, autoMerged, reviewHandedOver };
}

/** 리뷰 기록과 PR 코멘트. 리뷰가 지적한 회차 수를 돌려준다. */
export async function reviewRecords({ id2, pr2 }: PrRun, { t, autoMerged, reviewHandedOver }: ReviewEnd): Promise<number> {
  /** 리뷰가 지적한 회차가 있었다 — 그러면 리뷰 지적 반영 커밋이 CI 에 다시 걸려 CI 수정이 한 번 더 돌았을 수 있다 */
  let reviewFailedRounds = 0;
  if ((t.state === 'MERGE_WAIT' || autoMerged) && pr2 !== undefined) {
    const reviews = await reviewsOf(id2);
    const comments = reviewComments(pr2.number);
    if (!REVIEW) {
      check(
        '리뷰를 껐으면 리뷰 기록·리뷰 코멘트가 없다',
        reviews.length === 0 && comments.length === 0,
        `기록 ${reviews.length} · 코멘트 ${comments.length}`,
      );
    } else {
      const evs = await events(id2);
      const last = reviews[0];
      console.log(
        `    리뷰 ${reviews.length}회차: ${[...reviews]
          .reverse()
          .map((r) => `${r.round}회차 ${r.engine}/${r.level} ${r.verdict}(지적 ${r.findings.length})`)
          .join(' → ')}`,
      );
      check('리뷰 기록이 있다(pr_review)', reviews.length >= 1, `${reviews.length}행`);
      // /code-review 가 범위 diff 를 읽지 못하고 끝나면 엔진이 내장 리뷰어로 대신한다 — 그것도 온전한 리뷰다
      check(
        '리뷰가 온전히 돌았다(/code-review 또는 내장 리뷰어)',
        reviews.every(
          (r) => (r.engine === 'code-review' || r.engine === 'builtin') && r.ranOk && (r.verdict === 'pass' || r.verdict === 'fail'),
        ),
        reviews.map((r) => `${r.engine} ${r.ranOk} ${r.verdict} ${r.why ?? ''}`).join(' / '),
      );
      // 마지막 리뷰는 지금 head 의 것이다: 통과로 끝났으면 통과, 리뷰 지적으로 사람에게 넘어갔으면 그 지적
      check(
        reviewHandedOver ? '마지막 리뷰는 지금 head 의 지적이다(사람에게 넘어감)' : '마지막 리뷰는 지금 head 를 통과시켰다',
        last !== undefined && last.verdict === (reviewHandedOver ? 'fail' : 'pass') && last.headSha === t.headSha,
        `${last?.verdict ?? '-'} ${last?.headSha.slice(0, 7) ?? ''}`,
      );
      check(
        '같은 head 를 두 번 리뷰하지 않았다',
        new Set(reviews.map((r) => r.headSha)).size === reviews.length,
        reviews.map((r) => r.headSha.slice(0, 7)).join(', '),
      );
      check(
        '회차 번호가 1부터 이어진다',
        reviews.map((r) => r.round).join(',') === reviews.map((_, i) => reviews.length - i).join(','),
        reviews.map((r) => r.round).join(','),
      );
      check(
        '활동 로그: PR 리뷰 1회차',
        evs.some((e) => (e.message ?? '').startsWith('▶ PR 리뷰 1회차 시작')) &&
          evs.some((e) => (e.message ?? '').startsWith('■ PR 리뷰 1회차 완료')),
      );
      check(
        'PR 코멘트가 회차마다 하나',
        comments.length === reviews.length && comments.every((b) => b.startsWith('🤖 **Dev Agent 리뷰 ')),
        `코멘트 ${comments.length} · 회차 ${reviews.length}`,
      );
      // 원문·실패 시나리오는 화면에만 있다 — PR 코멘트에는 요약의 첫 문장만 나간다
      const leaked = reviews.flatMap((r) => [
        ...(r.raw !== null && r.raw.trim().length > 60 ? [r.raw.trim()] : []),
        ...r.findings.flatMap((f) => (f.scenario !== null && f.scenario.trim().length > 30 ? [f.scenario.trim()] : [])),
      ]);
      check(
        'PR 코멘트에 원문·시나리오가 없다',
        leaked.every((text) => comments.every((b) => !b.includes(text.slice(0, 80)))),
        `견준 글 ${leaked.length}개`,
      );
      check(
        'PR 코멘트에 이 PC 의 경로가 없다',
        comments.every((b) => !b.includes(root) && !b.includes(home)),
      );
      const failed = reviews.filter((r) => r.verdict === 'fail');
      reviewFailedRounds = failed.length;
      if (failed.length === 0) {
        console.log('    (리뷰가 처음부터 통과 — 이번에는 리뷰 지적 반영 경로를 보지 못함)');
        check('리뷰 지적 수정 회차 0', t.reviewFixRounds === 0, String(t.reviewFixRounds));
      } else {
        const subjects = git(origin, 'log', '--format=%s', `main..${headOf(pr2)}`).split('\n'); // 자동 병합 뒤에는 브랜치가 지워져 있다 — SHA 로
        // 수정으로 넘긴 리뷰 행에는 처리(고침·반박)가 적힌다. 상한에 닿아 사람에게 넘어간 마지막 지적은 수정으로 넘기지 않았으니 처리가 없다
        const handled = failed.filter((r) => r.findings.some((f) => f.disposition === 'fix' || f.disposition === 'rebutted'));
        const fixedRows = failed.filter((r) => r.findings.some((f) => f.disposition === 'fix'));
        const dispositions = failed.map((r) => r.findings.map((f) => f.disposition ?? '-').join(',')).join(' / ');
        check(
          '리뷰 지적을 같은 수정 세션에 넘겼다(회차 = 처리를 적은 리뷰 행)',
          t.reviewFixRounds >= 1 && t.reviewFixRounds <= failed.length && handled.length === t.reviewFixRounds,
          `${t.reviewFixRounds}회 · 지적한 리뷰 ${failed.length}회 · 처리 ${dispositions}`,
        );
        if (fixedRows.length > 0) {
          check('고친 지적은 커밋을 더했다', subjects.includes('fix: 리뷰 지적 반영 (#2, 1회차)'), subjects.join(' | '));
        } else {
          console.log('    (수정 세션이 지적에 반박만 함 — 이번에는 리뷰 지적 반영 커밋이 없음)');
        }
        check(
          '활동 로그: 리뷰 지적 반영 1회차(세션 이어서)',
          evs.some((e) => (e.message ?? '').startsWith('▶ 리뷰 지적 반영 1회차 시작') && (e.message ?? '').includes('세션 이어서')),
        );
      }
    }
  }
  return reviewFailedRounds;
}
