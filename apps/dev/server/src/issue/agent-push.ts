import { log } from '@forgestead/agent-core/log.ts';

import { errorText } from '../ops/alerts.ts';
import type { AgentContext } from './agent-context.ts';
import { CLAUDE, ERROR, GIT, INFO, REMOTE } from './event-bus.ts';
import { GitHubError } from './github-shared.ts';
import { doneLine, messageOf, PFX } from './pr-shared.ts';
import { DONE, type IssueSession, PUSHING, REVIEW_WAIT, sessionRef } from './session.ts';
import {
  abbreviate,
  closesIssue,
  commitTypeFor,
  conventionalTitle,
  firstLine,
  hasRealSummary,
  section,
  shortSha,
  uniqueBranch,
} from './texts.ts';

/** 고친 뒤 다시 하면 될 실패인가. GitHub 가 요청을 거절한 것(이미 있는 PR, Draft 를 못 쓰는 저장소)은 다시 해도 같다. */
function retryable(e: unknown): e is GitHubError {
  return e instanceof GitHubError && e.kind !== 'REJECTED';
}

/** 커밋, 푸시, PR 만들기와 그 글. */
export class AgentPush {
  readonly #c: AgentContext;

  constructor(c: AgentContext) {
    this.#c = c;
  }

  async push(s: IssueSession, autoVerifyLine: string | null = null): Promise<void> {
    const { git, projects, events, sessions, github, notifier } = this.#c.d;
    const dir = this.#c.dirOf(s);
    // 브랜치는 올렸는데 PR 을 만들지 못해 돌아온 세션이면 그 브랜치를 이어 쓴다
    const pushed = s.prNumber === null && s.commitSha !== null ? s.branchName : null;
    const changed = await git.hasChanges(dir);
    if (!changed && pushed === null) {
      this.#c.toWait(s, REVIEW_WAIT);
      this.#c.notifyWait(`${PFX}작업트리에 변경이 없어 푸시할 내용이 없습니다. 피드백을 주시거나 '중단'해 주세요.`);
      return;
    }
    if (autoVerifyLine !== null && (await this.#c.verify.holdForMessage(s, autoVerifyLine))) {
      return; // 위의 기다림 사이에 온 말. 여기서 PUSHING 으로 바꿀 때까지는 기다림이 없다
    }
    // PR 뒤 자동화: PUSHING 에 들어가는 순간의 설정을 세션에 떠 둔다 — 진행 중 세션은 이 값을 따른다(§1-2)
    s.prAutomation = this.#c.prAutomationOn();
    this.#c.transition(s, PUSHING);
    const p = await projects.project(s.projectPath);
    let branch = git.branchName(s.workType ?? 'fix', s.issueNumber); // 컨벤션: {유형}/{이슈 번호}
    // PR 대상 = 세션 기준 브랜치(작업트리를 받은 곳)
    const prBase = s.baseBranch ?? (await this.#c.plannedBase(s));
    if (s.baseBranch === null) {
      s.baseBranch = prBase;
    }
    await this.#ensureChangeSummary(s); // 중단·한도로 보고가 없으면 diff 로 요약·커밋 메시지를 새로 만든다
    const commitMsg = this.#commitMessage(s);
    let sha = s.commitSha ?? '';
    try {
      // 사람이 같은 이슈 브랜치를 이미 쓰고 있거나 다시 실행한 경우: 덮지 않고 -ai(-r시각) 로 구분한다
      branch = pushed ?? (await uniqueBranch(branch, (b) => git.remoteBranchExists(dir, b), new Date(this.#c.now())));
      // 그 사이(요약 생성·원격 조회)에 들어온 중단은 여기서 멈춘다. 푸시한 뒤에는 끝까지 마친다 —
      // 브랜치만 올라가고 PR·코멘트가 없는 반쯤 된 상태를 남기지 않으려는 것이다.
      if (this.#c.pr.abortRequested.has(s.id)) {
        throw new Error('푸시 전 중단 요청');
      }
      if (changed) {
        events.emit(s.id, GIT, `브랜치 ${branch}${pushed === null ? ' 생성' : ''} · 커밋 · 푸시`, commitMsg);
        sha = await git.commitAndPush(dir, branch, commitMsg);
      }
    } catch (e) {
      if (this.#c.pr.abortRequested.has(s.id)) {
        throw e; // 부르는 쪽(`fail`)이 중단으로 처리한다
      }
      // 푸시 실패(네트워크·권한)는 세션을 죽이지 않는다 — 변경은 작업트리에 그대로 있으니 리뷰 대기로 돌아가 다시 시도할 수 있게
      events.emit(s.id, ERROR, `푸시 실패: ${abbreviate(messageOf(e), 300)}`, errorText(e));
      s.prAutomation = false; // PR 이 없는 리뷰 확인 대기다 — 켜 둔 채 남기면 화면이 PR 단계 세션으로 읽는다. 다시 올릴 때 그때의 설정을 뜬다
      this.#c.toWait(s, REVIEW_WAIT);
      this.#c.notifyWait(
        `${PFX}⚠️ 푸시 실패 ${sessionRef(s)}\n${abbreviate(messageOf(e), 500)}\n변경은 보존되어 있습니다. 「진행」으로 다시 시도하거나 「중단」해 주세요.`,
      );
      return;
    }
    s.branchName = branch;
    s.commitSha = sha;
    sessions.update(s);
    events.emit(
      s.id,
      GIT,
      changed ? `푸시 완료 ${shortSha(sha)} → origin/${branch}` : `올려 둔 브랜치 ${branch}(${shortSha(sha)})로 PR을 다시 만듭니다`,
    );

    const branchUrl = `${p.webUrl}/tree/${branch}`;
    const changeSummary = s.changeSummary ?? '';
    const summary = section(changeSummary, '변경 요약');
    let prUrl: string | null = null;
    let extra = '';
    const auto = s.prAutomation;
    // 자동 병합 모드(3.7.0)는 PR 본문·알림의 안내 글에만 쓴다 — 실제 병합 여부는 리뷰 뒤 관문이 그때의 모드로 정한다
    const autoMergeOn = auto && this.#c.d.automation.autoMerge() === 'on';
    if (this.#c.config.createPr) {
      try {
        const title = auto ? firstLine(commitMsg) : `Draft: ${firstLine(commitMsg)}`;
        const verify = section(changeSummary, '검증 결과');
        // PR 본문에는 이슈를 닫는 참조를 쓰지 않는다(이슈 번호 언급만). 닫기는 커밋 메시지의 Resolves 가 기본 브랜치 병합 때 한다.
        const desc =
          `이슈: #${s.issueNumber}\n브랜치 \`${branch}\` (${s.baseBranch} 기준) → \`${prBase}\`` +
          `\n\n## 변경 요약\n${summary}` +
          (verify.trim() === '' || verify === changeSummary.trim() ? '' : `\n\n## 검증 결과\n${verify}`) +
          `\n\n---\n_${this.#c.agentName()} 이슈 에이전트가 생성한 PR입니다. ` +
          (autoMergeOn
            ? 'CI와 리뷰를 확인하고 조건을 모두 지나면 봇이 병합합니다(아니면 병합 대기로 알립니다)._'
            : auto
              ? 'CI를 확인한 뒤 병합 대기로 알립니다(병합은 사람이 합니다)._'
              : '리뷰 후 Draft를 해제하세요._');
        const pr = await github.openPullRequest(p.path, branch, prBase, title, desc, !auto);
        prUrl = pr.url;
        s.prUrl = pr.url;
        s.prNumber = pr.number > 0 ? pr.number : null; // 번호를 못 읽었으면 지켜볼 수 없다(아래에서 자동화를 끈다)
        if (auto && s.prNumber !== null) {
          // PR 을 올린 시각(자동 병합 관문의 정책 시각과 견준다 — 이보다 뒤에 관문을 약하게 바꿨으면 이 PR 은 사람에게)
          s.prOpenedAt = new Date(this.#c.now());
        }
        sessions.update(s);
        events.emit(s.id, REMOTE, `${auto ? 'PR' : 'Draft PR'} 생성: ${pr.url}`);
      } catch (e) {
        events.emit(s.id, ERROR, `PR 생성 실패: ${abbreviate(messageOf(e), 200)}`);
        log.warn(`PR 생성 실패 ${sessionRef(s)}: ${errorText(e)}`);
        if (retryable(e) && !this.#c.pr.abortRequested.has(s.id)) {
          // 권한이나 연결 문제는 고친 뒤 다시 하면 된다 — 끝내면 작업트리가 지워져 PR 을 만들 길이 없다
          s.prAutomation = false; // 위의 푸시 실패와 같은 까닭
          this.#c.toWait(s, REVIEW_WAIT);
          this.#c.notifyWait(
            `${PFX}⚠️ PR 생성 실패 ${sessionRef(s)}\n${abbreviate(messageOf(e), 500)}\n` +
              `브랜치 ${branch}는 푸시했습니다(${branchUrl}). ` +
              (e.kind === 'NOT_ACCESSIBLE' ? '토큰의 Pull requests와 Issues 권한을 Read and write로 바꾼 뒤 ' : '') +
              '「진행」으로 다시 시도하거나 「중단」해 주세요. 중단해도 브랜치는 남습니다.',
          );
          return;
        }
        extra += `\n⚠️ PR 생성 실패: ${messageOf(e)}`;
      }
    }
    if (s.prAutomation && s.prNumber === null) {
      s.prAutomation = false; // PR 이 없으면(만들지 않음·실패) 지켜볼 것이 없다 — 지금처럼 끝낸다
      sessions.update(s);
    }
    const hasPr = prUrl !== null && prUrl.trim() !== '';
    if (this.#c.config.commentOnIssue) {
      try {
        const body =
          `:robot: 수정 브랜치를 푸시했습니다: \`${branch}\` (${shortSha(sha)})\n\n## 변경 요약\n${summary}` +
          (hasPr ? `\n\nPR: ${prUrl}` : `\n\n브랜치: ${branchUrl}`) +
          `\n\n_${this.#c.agentName()} 이슈 에이전트_`;
        await github.comment(p.path, s.issueNumber, body);
        events.emit(s.id, REMOTE, `이슈 #${s.issueNumber}에 코멘트 남김`);
      } catch (e) {
        events.emit(s.id, ERROR, `이슈 코멘트 실패: ${abbreviate(messageOf(e), 200)}`);
        log.warn(`이슈 코멘트 실패 ${sessionRef(s)}: ${errorText(e)}`);
        extra += `\n⚠️ 이슈 코멘트 실패: ${messageOf(e)}`;
      }
    }
    if (s.prAutomation) {
      // 작업트리를 남기고 CI 를 지켜본다. 칸을 비우므로 다음 건을 시작한다(§1-2)
      this.#c.pr.check.toCiWait(s, sha);
      if (this.#c.pr.abortRequested.delete(s.id)) {
        // 푸시한 뒤(PR·코멘트를 만드는 사이)에 온 중단(N5): 줄 선 `abort` 가 자리를 기다리는 동안 CI 확인이 끼어들지 않게 여기서 닫는다
        events.emit(s.id, INFO, '푸시 뒤에 온 중단 요청 — PR을 남기고 닫습니다');
        await this.#c.pr.wait.abortPr(s, '사용자 요청');
        return;
      }
      notifier.send(
        `${PFX}PR 올림 ${sessionRef(s)} — ${s.issueTitle}\nPR: ${prUrl} (head ${shortSha(sha)} → ${prBase})` +
          (autoMergeOn
            ? '\nCI·리뷰를 지켜보다가 자동 병합 조건을 모두 지나면 봇이 병합합니다(아니면 병합 대기로 알립니다).'
            : '\nCI를 지켜보다가 통과하면 병합 대기로 알립니다.') +
          extra,
      );
      this.#c.schedule.startNextIfIdle();
      return;
    }
    this.#c.transition(s, DONE);
    await this.#c.cleanup(s);
    notifier.send(
      `${PFX}완료 ${sessionRef(s)} — ${s.issueTitle}\n브랜치: ${branch} (${shortSha(sha)})\n${branchUrl}${hasPr ? `\nPR: ${prUrl}` : ''}${extra}`,
    );
    this.#c.schedule.startNextIfIdle();
  }

  /**
   * 푸시 직전: 변경 요약에 에이전트의 진짜 보고가 없으면(중단·한도로 끊김) 읽기 전용 에이전트 세션이 작업트리 diff 를 보고
   * 「## 변경 요약 / ## 커밋 메시지」를 새로 쓴다. 실패하면 있던 내용 그대로(커밋 메시지는 기본 제목).
   */
  async #ensureChangeSummary(s: IssueSession): Promise<void> {
    const { git, events, agent, prompts, sessions } = this.#c.d;
    if (hasRealSummary(s.changeSummary)) {
      return;
    }
    const id = s.id;
    const dir = this.#c.dirOf(s);
    const stat = await git.diffStat(dir);
    const diff = await git.diff(dir, 60_000);
    const prompt =
      `작업트리의 변경을 보고 보고서를 작성하세요(코드를 수정하지 마세요). 이 변경은 이슈 '${s.issueTitle}'에 대한 것입니다.\n\n` +
      `--- git diff --stat ---\n${stat}\n\n--- git diff (앞부분, 생략될 수 있음) ---\n${diff}` +
      '\n\n다음 형식으로만 출력하세요(전체 1500자 이내):\n## 변경 요약\n(모듈/파일 묶음별 한 줄씩, 무엇을 왜 바꿨는지)\n' +
      `## 커밋 메시지\n(첫 줄은 \`feat|fix|docs|style|refactor|test|chore: 제목\`(50자 이내, 이 작업은 ${commitTypeFor(s.workType)}` +
      ` 권장), 빈 줄, 본문 2~5줄. 마지막 줄에 'Resolves #${s.issueNumber}')`;
    events.emit(id, INFO, '변경 요약이 없어 diff로 다시 생성합니다(읽기 전용 세션)');
    const summarySession = this.#c.newId();
    this.#c.reviewerSessions.set(id, summarySession); // 중단이 이 세션도 끝낼 수 있게
    try {
      const r = await agent.run({
        cwd: dir,
        sessionId: summarySession,
        resume: false,
        allowedTools: this.#c.config.analyzeTools,
        readDirs: this.#c.readDirs(id),
        systemAppend: prompts.systemPrompt(s),
        prompt,
        listener: (kind, message, detail) => {
          events.emit(id, kind, message, detail);
        },
        stage: 'ANALYZE',
      });
      events.emit(id, CLAUDE, doneLine('변경 요약 생성', r, false), r.text);
      if (!r.error && hasRealSummary(r.text)) {
        const prev = s.changeSummary;
        const note = prev === null ? '' : section(prev, '중단 안내');
        s.changeSummary = r.text.trim() + (note.trim() === '' || note === prev?.trim() ? '' : `\n\n## 중단 안내\n${note}`);
        sessions.update(s);
      }
    } catch (e) {
      events.emit(id, ERROR, `변경 요약 생성 실패(기존 내용으로 진행): ${abbreviate(messageOf(e), 200)}`);
    } finally {
      this.#c.reviewerSessions.delete(id);
    }
  }

  #commitMessage(s: IssueSession): string {
    const summary = s.changeSummary;
    // 「## 커밋 메시지」 절이 없으면 section() 이 본문 전체를 돌려준다 → 그대로 쓰면 보고서 전체가 커밋 제목이 된다 → 기본 제목으로
    const hasCommitSection = summary !== null && /^##\s*커밋 메시지\s*$/m.test(summary);
    const sec = hasCommitSection ? section(summary, '커밋 메시지') : '';
    let msg = sec.replace(/^```.*$/gm, '').trim();
    if (msg.length < 8) {
      msg = `${commitTypeFor(s.workType)}: ${abbreviate(s.issueTitle, 60)} (#${s.issueNumber})\n\nResolves #${s.issueNumber}`;
    } else if (!closesIssue(msg, s.issueNumber)) {
      // 이슈는 GitHub 정책으로 닫는다: 이 커밋이 기본 브랜치에 병합되면 닫는 낱말(Resolves)이 이슈를 닫는다
      msg = `${msg}\n\nResolves #${s.issueNumber}`;
    }
    // 첫 줄을 컨벤션 유형 접두어로 맞춘다(모델이 빠뜨렸을 때)
    const nl = msg.indexOf('\n');
    const head = nl < 0 ? msg : msg.slice(0, nl);
    const rest = nl < 0 ? '' : msg.slice(nl);
    return conventionalTitle(head, s.workType) + rest;
  }
}
