import { fromPage } from '@forgestead/agent-core/http/access-control.ts';
import { ParamError, Params } from '@forgestead/agent-core/http/params.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { Hono } from 'hono';

import type { AutoMergeMode } from '../api/agent.ts';
import type { ActionResult } from '../api/common.ts';
import type {
  AutomationReadiness,
  ConventionDraftView,
  IssueAutomationStats,
  IssueAutomationView,
  ProjectChecksView,
  ProjectSettingsView,
  WebDocList,
} from '../api/settings.ts';
import {
  type IssueAutomation,
  MAX_DIFF_FILES,
  MAX_DIFF_LINES,
  MERGE_DAILY_CAP,
  parseAutoMergeMode,
  parseReviewLevel,
  REVIEW_FIX_MAX,
  REVIEW_LEVELS,
  type ReviewLevelSetting,
  SYNC_MAX,
} from '../issue/automation.ts';
import { autoMergeNote, type MergePolicyLog } from '../issue/automation-notes.ts';
import type { ConventionDrafts } from '../issue/conventions.ts';
import { parseRiskLines, RISK_PATHS_BUILTIN } from '../issue/merge-risk.ts';
import { sameProject } from '../issue/project-settings.ts';
import type { IssueProjects } from '../issue/projects.ts';
import { parseStatsDays } from '../issue/stats.ts';
import type { VerifyService } from '../issue/verify.ts';

export interface IssueSettingsDeps {
  readonly projects: Pick<IssueProjects, 'settingsView' | 'saveSettings'>;
  /** 개발 브랜치에서 돌릴 검사를 찾는다(저장소를 받아 온다). */
  readonly findChecks: (path: string) => Promise<ProjectChecksView>;
  readonly conventions: ConventionDrafts;
  /** 저장된 참고 문서 가운데 웹 주소의 상태. `refresh` 면 지금 다시 받는다. */
  readonly webDocs: (path: string, refresh: boolean) => Promise<WebDocList>;
  readonly automation: IssueAutomation;
  readonly verify: Pick<VerifyService, 'enabled' | 'cfg' | 'envCommand'>;
  /** 이슈 에이전트가 켜져 있는가. 꺼져 있으면 자동 병합 관문이 돌지 않는다(`autoMergeNote`). */
  readonly enabled: () => boolean;
  /** `.env` 의 `ISSUE_CREATE_PR` — 꺼져 있으면 PR 을 만들지 않아 PR 뒤 자동화가 적용되지 않는다(화면이 알린다). */
  readonly createPr: boolean;
  /** 관문을 약하게 만든 변경의 기록(정책 시각·알림함 — `issue/automation.ts` 의 `mergePolicyLog`). */
  readonly policy: MergePolicyLog;
  /** 이슈 자동화 통계(`issue/stats.ts` 의 `automationStats` — 조립이 DB 와 지금 시각을 묶는다). */
  readonly stats: (days: number) => IssueAutomationStats;
  readonly readiness: () => AutomationReadiness;
}

const DESIGN_ON = '설계 확인 자동 켬 — 「## 확인 필요」가 없음인 설계안은 묻지 않고 수정을 시작합니다(hotfix·재설계 제외, 다음 설계안부터)';
const DESIGN_OFF = '설계 확인 자동 끔 — 설계안마다 확인을 기다립니다';
const REVIEW_ON = '리뷰 확인 자동 켬 — 봇 검사 통과 + 리뷰어 PASS면 묻지 않고 커밋·푸시·Draft PR을 올립니다(다음 검증부터)';
const REVIEW_OFF = '리뷰 확인 자동 끔 — 검증이 끝나면 리뷰 확인을 기다립니다';
const PR_ON = 'PR 뒤 자동화 켬 — 다음에 PR을 올리는 세션부터 일반 PR로 올리고 CI를 지켜봅니다';
/** PR 뒤 자동화를 켰을 때 붙이는 병합 안내 — 자동 병합 모드에 따라. */
const PR_ON_MERGE: Readonly<Record<AutoMergeMode, string>> = {
  off: '(병합은 사람이 합니다)',
  observe: '(자동 병합은 관찰 — 관문을 평가해 기록만 하고 병합은 사람이 합니다)',
  on: '(자동 병합 켬 — 관문을 모두 통과한 PR은 봇이 병합합니다)',
};
const PR_ON_NO_PR = 'PR 뒤 자동화 켬 — 단, ISSUE_CREATE_PR=false라 PR을 만들지 않아 적용되지 않습니다';
const PR_OFF =
  'PR 뒤 자동화 끔 — 다음에 PR을 올리는 세션부터 Draft PR을 올리고 끝냅니다(이미 PR을 올린 세션은 CI 결과가 나오면 수정하지 않고 사람에게 넘깁니다)';
/** 자동 병합이 꺼지지 않은 채 PR 뒤 자동화·리뷰를 끄면 덧붙인다. */
const GATE_STOPS = ' — 자동 병합 관문도 돌지 않습니다';
const DELETE_ON = '병합 뒤 브랜치 삭제 켬';
const DELETE_OFF = '병합 뒤 브랜치 삭제 끔 — 병합한 브랜치를 남깁니다';
const REVIEW_LEVEL_SAVED: Readonly<Record<ReviewLevelSetting, string>> = {
  off: 'PR 리뷰 끔 — CI가 통과하면 리뷰 없이 병합 대기로 알립니다',
  low: 'PR 리뷰 수준 low — CI가 통과하면 바뀐 줄의 버그를 봅니다(테스트 파일·CLAUDE.md는 보지 않음, 다음 리뷰부터)',
  medium: 'PR 리뷰 수준 medium — CI가 통과하면 버그와 CLAUDE.md 규칙을 봅니다(더 오래 걸림, 다음 리뷰부터)',
};

/** 자동 병합 설정은 화면에서만 바꾼다(9-4) — Origin 없는 호출(세션이 돌리는 curl 등)의 답. */
export const AUTO_MERGE_PAGE_ONLY = '자동 병합 설정은 화면에서만 바꿉니다.';
/** 참고 문서도 같다: PC 폴더를 세션에 읽기로 연다. */
export const DOC_PATHS_PAGE_ONLY = '참고 문서는 화면에서만 바꿉니다.';
/** 검사 관문도 같다: 저장소의 스크립트를 이 PC에서 돌리게 한다. */
export const CHECK_GATE_PAGE_ONLY = '자동 검사는 화면에서만 바꿉니다.';
/** 코드 관례도 같다: 모든 이슈 세션이 따르는 지침이다. */
export const CONVENTIONS_PAGE_ONLY = '코드 관례는 화면에서만 바꿉니다.';
/** 공식 문서 조회도 같다: 검색어가 외부 서비스로 나간다. */
export const DOC_LOOKUP_PAGE_ONLY = '공식 문서 조회는 화면에서만 바꿉니다.';
/** 정책 시각을 올린 저장의 답에 붙이는 한 줄. */
const POLICY_TOUCHED = ' — 이 시각 전에 PR을 올린 세션은 자동 병합하지 않고 사람에게 넘깁니다';
/** 모드 이름(알림·답). */
const MODE_NAME: Readonly<Record<AutoMergeMode, string>> = { off: '끔', observe: '관찰', on: '켬' };
const AUTO_MERGE_SAVED: Readonly<Record<AutoMergeMode, string>> = {
  off: '자동 병합 끔 — 관문을 평가하지 않습니다(리뷰를 통과한 PR은 지금처럼 병합 대기로 사람에게 넘깁니다)',
  observe: '자동 병합 관찰 — 리뷰를 통과한 PR마다 관문을 평가해 「자동이었다면 병합했을까」만 기록합니다(병합은 사람이 합니다)',
  on: '자동 병합 켬 — 관문을 모두 통과한 PR은 봇이 병합합니다',
};

/** 자동 병합의 숫자 칸 셋(`which` → 이름·단위·범위·읽기·쓰기). 셋 다 올리면 관문이 약해진다. */
const LIMITS = {
  mergeDailyCap: {
    label: '하루 자동 병합 상한',
    unit: '건',
    range: MERGE_DAILY_CAP,
    get: (a: IssueAutomation) => a.mergeDailyCap(),
    set: (a: IssueAutomation, n: number) => a.setMergeDailyCap(n),
  },
  maxDiffLines: {
    label: '자동 병합 변경 줄 수 상한',
    unit: '줄',
    range: MAX_DIFF_LINES,
    get: (a: IssueAutomation) => a.maxDiffLines(),
    set: (a: IssueAutomation, n: number) => a.setMaxDiffLines(n),
  },
  maxDiffFiles: {
    label: '자동 병합 변경 파일 수 상한',
    unit: '개',
    range: MAX_DIFF_FILES,
    get: (a: IssueAutomation) => a.maxDiffFiles(),
    set: (a: IssueAutomation, n: number) => a.setMaxDiffFiles(n),
  },
} as const;
type LimitKey = keyof typeof LIMITS;
const isLimitKey = (which: string): which is LimitKey => Object.hasOwn(LIMITS, which);

const WHICH_LIST =
  'design·review·pr·deleteBranch·ciTimeoutMin·ciFixMax·reviewLevel·reviewFixMax·syncMax·autoMerge·mergeDailyCap·maxDiffLines·maxDiffFiles·riskPaths·mergeResume';

/**
 * 설정 탭의 프로젝트 설정 칸(대상 프로젝트 구획 `#s=projects&p=…`)과 「이슈 자동화」 구획 API.
 * 저장은 재시작 없이 다음 판정·다음 세션부터 적용된다(진행 중 세션의 기준 브랜치는 그대로).
 * 플랫폼 관리 세션은 이 경로들을 부르지 못한다(`MAINTAIN_DENIED_APIS`). 자동 병합 설정(모드·숫자 셋·위험 경로·재개·「배포 브랜치로도 자동 병합」)은
 * 그것과 따로 화면에서 온 요청(`fromPage`)만 받는다 — 금지 목록은 글자 맞추기라 완전하지 않다.
 */
export function issueSettingsRoutes(d: IssueSettingsDeps): (app: Hono) => void {
  const pageOnly = (): ActionResult => ({ ok: false, result: AUTO_MERGE_PAGE_ONLY });
  /** 자동 병합이 꺼지지 않았으면 「관문도 돌지 않는다」를 붙인다(PR 뒤 자동화·리뷰를 끌 때). */
  const gateStops = (text: string): string => (d.automation.autoMerge() === 'off' ? text : text + GATE_STOPS);
  /** 지금 자동 병합이 돌지 않는 까닭이 있으면 「 · 단, …」. */
  const noteSuffix = (): string => {
    const note = autoMergeNote({ enabled: d.enabled(), createPr: d.createPr }, d.automation);
    return note === null ? '' : ` · 단, ${note}`;
  };

  return (app) => {
    app.get('/api/project-settings', async (c) => {
      const path = (await Params.of(c.req.raw)).required('path');
      const view = await d.projects.settingsView(path, (p) => d.verify.envCommand(p));
      return c.json(view satisfies ProjectSettingsView);
    });

    /** 검사 관문이 돌릴 검사(개발 브랜치 기준). 저장소를 받아 오므로 화면이 누를 때만 부른다. */
    app.get('/api/project-checks', async (c) => {
      const path = (await Params.of(c.req.raw)).required('path');
      return c.json((await d.findChecks(path)) satisfies ProjectChecksView);
    });

    app.get('/api/project-docs', async (c) => {
      const path = (await Params.of(c.req.raw)).required('path');
      return c.json((await d.webDocs(path, false)) satisfies WebDocList);
    });

    /** 저장된 주소만 받는다. 받지 못한 것은 항목마다 이유를 싣는다. */
    app.post('/api/project-docs/refresh', async (c) => {
      const path = (await Params.of(c.req.raw)).required('path');
      if (!fromPage(c.req.raw)) {
        return c.json({ ok: false, result: DOC_PATHS_PAGE_ONLY } satisfies ActionResult);
      }
      return c.json((await d.webDocs(path, true)) satisfies WebDocList);
    });

    app.get('/api/project-conventions', async (c) => {
      const path = (await Params.of(c.req.raw)).required('path');
      return c.json(d.conventions.view(path) satisfies ConventionDraftView);
    });

    /** 초안을 만드는 조사를 시작한다. 이미 만들고 있으면 그것을 그대로 둔다. */
    app.post('/api/project-conventions/draft', async (c) => {
      const path = (await Params.of(c.req.raw)).required('path');
      if (!fromPage(c.req.raw)) {
        return c.json({ ok: false, result: CONVENTIONS_PAGE_ONLY } satisfies ActionResult);
      }
      try {
        await d.conventions.start(path);
        return c.json({ ok: true, result: '코드 관례 초안 만들기를 요청했습니다' } satisfies ActionResult);
      } catch (e) {
        if (e instanceof InputError) {
          return c.json({ ok: false, result: e.message } satisfies ActionResult);
        }
        throw e;
      }
    });

    /**
     * 보내지 않은 값은 그대로, 빈 값은 지움(개발 = 기본 브랜치, 배포 = 자동, 검사 = .env·자동 감지).
     * `autoMergeDeploy=true|false`(빈 값 = 보내지 않음, 다른 글은 400)가 있으면 화면에서 온 요청만 받는다 — 아니면 요청 전체를 받지 않는다. `docPaths`, `checkGate`, `conventions`, `docLookupOff` 도 같다.
     * 관문에 닿는 변경(브랜치·검사 명령·켬)의 정책 시각·알림은 `IssueProjects.setOnPolicyChange` 가 한다(어디서 저장하든).
     */
    app.post('/api/project-settings', async (c) => {
      const params = await Params.of(c.req.raw);
      const path = params.required('path');
      const deployText = params.text('autoMergeDeploy');
      const autoMergeDeploy = deployText === null || deployText.trim() === '' ? null : params.bool('autoMergeDeploy', false);
      if (autoMergeDeploy !== null && !fromPage(c.req.raw)) {
        return c.json(pageOnly() satisfies ActionResult);
      }
      const docPaths = params.text('docPaths');
      if (docPaths !== null && !fromPage(c.req.raw)) {
        return c.json({ ok: false, result: DOC_PATHS_PAGE_ONLY } satisfies ActionResult);
      }
      const gateText = params.text('checkGate');
      const checkGate = gateText === null || gateText.trim() === '' ? null : params.bool('checkGate', false);
      if (checkGate !== null && !fromPage(c.req.raw)) {
        return c.json({ ok: false, result: CHECK_GATE_PAGE_ONLY } satisfies ActionResult);
      }
      const conventions = params.text('conventions');
      if (conventions !== null && !fromPage(c.req.raw)) {
        return c.json({ ok: false, result: CONVENTIONS_PAGE_ONLY } satisfies ActionResult);
      }
      const lookupText = params.text('docLookupOff');
      const docLookupOff = lookupText === null || lookupText.trim() === '' ? null : params.bool('docLookupOff', false);
      if (docLookupOff !== null && !fromPage(c.req.raw)) {
        return c.json({ ok: false, result: DOC_LOOKUP_PAGE_ONLY } satisfies ActionResult);
      }
      const result = await d.projects.saveSettings(path, {
        devBranch: params.text('devBranch'),
        deployBranch: params.text('deployBranch'),
        verifyCommand: params.text('verifyCommand'),
        mergeMethod: params.text('mergeMethod'),
        autoMergeDeploy,
        docPaths,
        checkGate,
        conventions,
        docLookupOff,
      });
      return c.json(result satisfies ActionResult);
    });

    app.get('/api/issue-automation', (c) =>
      c.json({
        autoDesign: d.automation.autoDesign(),
        autoReview: d.automation.autoReview(),
        verifyEnabled: d.verify.enabled(),
        reviewerEnabled: d.verify.enabled() && d.verify.cfg().reviewer,
        prAutomation: d.automation.prAutomation(),
        createPr: d.createPr,
        ciTimeoutMin: d.automation.ciTimeoutMin(),
        ciFixMax: d.automation.ciFixMax(),
        deleteBranch: d.automation.deleteBranch(),
        reviewLevel: d.automation.reviewLevel(),
        reviewFixMax: d.automation.reviewFixMax(),
        syncMax: d.automation.syncMax(),
        autoMerge: d.automation.autoMerge(),
        mergeDailyCap: d.automation.mergeDailyCap(),
        maxDiffLines: d.automation.maxDiffLines(),
        maxDiffFiles: d.automation.maxDiffFiles(),
        riskPaths: d.automation.riskPaths(),
        riskPathsBuiltin: RISK_PATHS_BUILTIN,
        mergePaused: d.automation.mergePaused(),
        autoMergeNote: autoMergeNote({ enabled: d.enabled(), createPr: d.createPr }, d.automation),
      } satisfies IssueAutomationView),
    );

    /** 이슈 자동화 통계(최근 `days` 일 — 1~365, 숫자가 아니면 30). 읽기만 한다. */
    app.get('/api/issue-automation/stats', async (c) => {
      const days = parseStatsDays((await Params.of(c.req.raw)).text('days'));
      return c.json(d.stats(days) satisfies IssueAutomationStats);
    });

    app.get('/api/issue-automation/readiness', (c) => c.json(d.readiness() satisfies AutomationReadiness));

    /**
     * 켜고 끄기(`on`) 또는 값 칸(`value` — 숫자와 리뷰 수준·자동 병합 모드·위험 경로 글), 재개(`project`). 응답은 `{ok, result}` —
     * 숫자가 범위 밖이면 저장하지 않고 ok:false(정한 것 (bj)). 형이 틀린 입력(정수가 아님·모르는 수준/모드·빠진 값)만 400.
     * 자동 병합 설정은 형을 본 뒤 화면에서 온 요청인지 보고, 관문을 약하게 만든 저장(모드 → 켬·숫자 올림·위험 경로 뺌·재개)은 정책 시각을 올리고 알린다.
     */
    app.post('/api/issue-automation', async (c) => {
      const params = await Params.of(c.req.raw);
      const which = params.required('which');
      const page = fromPage(c.req.raw);
      if (which === 'ciTimeoutMin' || which === 'ciFixMax') {
        const value = params.requiredInt('value'); // 숫자가 아니면 400
        const ok = which === 'ciTimeoutMin' ? d.automation.setCiTimeoutMin(value) : d.automation.setCiFixMax(value);
        if (!ok) {
          return c.json({
            ok: false,
            result: which === 'ciTimeoutMin' ? 'CI 대기 상한은 5~1440분입니다.' : 'CI 수정 반복 상한은 0~10회입니다.',
          } satisfies ActionResult);
        }
        return c.json({
          ok: true,
          result:
            which === 'ciTimeoutMin'
              ? `CI 대기 상한 ${value}분`
              : `CI 수정 반복 상한 ${value}회${value === 0 ? '(CI가 실패하면 항상 사람에게)' : ''}`,
        } satisfies ActionResult);
      }
      if (which === 'reviewLevel') {
        const level = parseReviewLevel(params.required('value'));
        if (level === null) {
          throw new ParamError(`value는 ${REVIEW_LEVELS.join('·')} 중 하나여야 합니다`);
        }
        const before = d.automation.reviewLevel();
        d.automation.setReviewLevel(level);
        let result = level === 'off' ? gateStops(REVIEW_LEVEL_SAVED.off) : REVIEW_LEVEL_SAVED[level];
        // 관문을 약하게 하는 변경: medium → low(리뷰가 덜 본다 — CLAUDE.md 규칙·시험 파일)와 off → low·medium(리뷰를 다시 켜 관문이 돈다 —
        // off 동안 CI 를 기다리던 세션도 관문을 받게 된다). medium → off → low 로 나눠 바꿔도 정책 시각이 오르게(PR #33 리뷰).
        // off 로 내리는 것은 관문이 돌지 않아 약해지지 않고, low → medium 은 강해진다
        if (level !== before && (before === 'off' || (before === 'medium' && level === 'low'))) {
          d.policy.weakened(`PR 리뷰 수준 ${before} → ${level}`);
          result += POLICY_TOUCHED;
        }
        return c.json({ ok: true, result } satisfies ActionResult);
      }
      if (which === 'reviewFixMax') {
        const value = params.requiredInt('value'); // 숫자가 아니면 400
        if (!d.automation.setReviewFixMax(value)) {
          return c.json({
            ok: false,
            result: `리뷰 수정 반복 상한은 ${REVIEW_FIX_MAX.min}~${REVIEW_FIX_MAX.max}회입니다.`,
          } satisfies ActionResult);
        }
        return c.json({
          ok: true,
          result: `리뷰 수정 반복 상한 ${value}회${value === 0 ? '(리뷰가 지적하면 항상 사람에게)' : ''}`,
        } satisfies ActionResult);
      }
      if (which === 'syncMax') {
        const value = params.requiredInt('value');
        if (!d.automation.setSyncMax(value)) {
          return c.json({
            ok: false,
            result: `기준 브랜치 합치기 상한은 ${SYNC_MAX.min}~${SYNC_MAX.max}회입니다.`,
          } satisfies ActionResult);
        }
        return c.json({
          ok: true,
          result: `기준 브랜치 합치기 상한 ${value}회${value === 0 ? '(뒤처짐·충돌은 항상 사람에게)' : ''}`,
        } satisfies ActionResult);
      }

      // ---- 자동 병합(3.7.0): 형 확인(400) → 화면에서 온 요청인지 → 저장 → 약해졌으면 정책 시각·알림(쓰기와 같은 동기 구간)
      if (which === 'autoMerge') {
        const mode = parseAutoMergeMode(params.required('value'));
        if (mode === null) {
          throw new ParamError('value는 off·observe·on 중 하나여야 합니다');
        }
        if (!page) {
          return c.json(pageOnly() satisfies ActionResult);
        }
        const before = d.automation.autoMerge();
        d.automation.setAutoMerge(mode);
        let result = AUTO_MERGE_SAVED[mode];
        if (mode === 'on') {
          result += `(하루 ${d.automation.mergeDailyCap()}건까지)`;
          if (before !== 'on') {
            d.policy.weakened(`자동 병합 모드 ${MODE_NAME[before]} → ${MODE_NAME.on}`);
            result += POLICY_TOUCHED;
          }
          const paused = d.automation.mergePaused();
          if (paused.length > 0) {
            result += ` · 자동 병합을 멈춘 저장소 ${paused.length}곳(${paused.map((p) => p.project).join(', ')})은 재개해야 병합합니다`;
          }
        }
        return c.json({ ok: true, result: mode === 'off' ? result : result + noteSuffix() } satisfies ActionResult);
      }
      if (isLimitKey(which)) {
        const value = params.requiredInt('value'); // 숫자가 아니면 400
        if (!page) {
          return c.json(pageOnly() satisfies ActionResult);
        }
        const f = LIMITS[which];
        const before = f.get(d.automation);
        if (!f.set(d.automation, value)) {
          return c.json({ ok: false, result: `${f.label}은 ${f.range.min}~${f.range.max}${f.unit}입니다.` } satisfies ActionResult);
        }
        let result = `${f.label} ${value}${f.unit}`;
        if (which === 'mergeDailyCap' && value === 0) {
          result += '(관문은 평가하지만 병합하지 않습니다)';
        }
        if (value > before) {
          d.policy.weakened(`${f.label} ${before}${f.unit} → ${value}${f.unit}`);
          result += POLICY_TOUCHED;
        }
        return c.json({ ok: true, result } satisfies ActionResult);
      }
      if (which === 'riskPaths') {
        const text = params.required('value'); // 빈 글은 받는다 = 사용자 줄 없음
        if (!page) {
          return c.json(pageOnly() satisfies ActionResult);
        }
        const before = parseRiskLines(d.automation.riskPaths());
        const saved = d.automation.setRiskPaths(text);
        if (!saved.ok) {
          return c.json({
            ok: false,
            result: `위험 경로를 저장하지 않았습니다(${saved.line}번째 줄): ${saved.why}`,
          } satisfies ActionResult);
        }
        let result = `위험 경로 저장 — 사용자 줄 ${saved.count}개(고정 목록과 함께 봅니다)`;
        if (saved.removed > 0 || saved.repaired) {
          const from = before.ok ? `${before.patterns.length}줄` : '받을 수 없는 값';
          d.policy.weakened(`사용자 위험 경로 ${from} → ${saved.count}줄${saved.removed > 0 ? `(${saved.removed}줄 빠짐)` : ''}`);
          result += POLICY_TOUCHED;
        }
        if (saved.bareNames > 0) {
          result += ` · 끝에 「/」가 없는 줄 ${saved.bareNames}개는 그 이름의 파일에만 맞습니다 — 폴더라면 「이름/」으로 입력하세요`;
        }
        return c.json({ ok: true, result } satisfies ActionResult);
      }
      if (which === 'mergeResume') {
        const project = params.required('project');
        if (!page) {
          return c.json(pageOnly() satisfies ActionResult);
        }
        const read = d.automation.mergePausedRead();
        if (!read.ok) {
          return c.json({
            ok: false,
            result: '멈춘 저장소 목록(issue_auto_merge_paused)이 손상돼 수정하지 않았습니다 — 관문은 그동안 모든 PR을 보류합니다.',
          } satisfies ActionResult);
        }
        // 알림·답에는 저장된 이름을 싣는다(보낸 글을 그대로 싣지 않는다)
        const entry = read.list.find((p) => sameProject(p.project, project));
        if (entry === undefined || !d.automation.resumeMerge(entry.project)) {
          return c.json({ ok: false, result: '자동 병합을 멈춘 저장소가 아닙니다.' } satisfies ActionResult);
        }
        d.policy.weakened(`${entry.project} 자동 병합 멈춤 → 재개`, '/settings#s=automation');
        return c.json({ ok: true, result: `${entry.project} 자동 병합을 다시 엽니다${POLICY_TOUCHED}` } satisfies ActionResult);
      }

      const on = params.requiredBool('on');
      if (which === 'design') {
        d.automation.setAutoDesign(on);
        return c.json({ ok: true, result: on ? DESIGN_ON : DESIGN_OFF } satisfies ActionResult);
      }
      if (which === 'review') {
        d.automation.setAutoReview(on);
        return c.json({ ok: true, result: on ? REVIEW_ON : REVIEW_OFF } satisfies ActionResult);
      }
      if (which === 'pr') {
        d.automation.setPrAutomation(on);
        const result = on ? (d.createPr ? PR_ON + PR_ON_MERGE[d.automation.autoMerge()] : PR_ON_NO_PR) : gateStops(PR_OFF);
        return c.json({ ok: true, result } satisfies ActionResult);
      }
      if (which === 'deleteBranch') {
        d.automation.setDeleteBranch(on);
        return c.json({ ok: true, result: on ? DELETE_ON : DELETE_OFF } satisfies ActionResult);
      }
      throw new ParamError(`which는 ${WHICH_LIST} 중 하나여야 합니다: ${which}`);
    });
  };
}
