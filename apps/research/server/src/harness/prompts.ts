import { type ReportIssue, type Role, ROLE_LABELS, type Submission } from '../api/harness.ts';
import type { HarnessBlindRow, HarnessReportRow, HarnessTaskRow } from '../db/schema.ts';
import { PAPERS_GUIDE } from '../reference/paper-lookup.ts';
import { RECORDS_GUIDE } from './find-records.ts';
import type { GovernanceSnapshot } from './snapshot.ts';

/**
 * 역할별 프롬프트. 시스템 프롬프트 = 플랫폼이 정한 역할 안내(권한과 흐름) + 연구 저장소의 역할 지침(`governance/agents/<역할>.md`)
 * + 기준 문서 요약. 역할 지침은 저장소 main 의 것을 쓴다(작업 브랜치가 고친 지침은 승인 전이라 쓰지 않는다).
 */
const PLATFORM_GUIDE: Readonly<Record<Role, string>> = {
  manager: [
    '너는 연구 플랫폼의 Research Manager 다. 연구가 처음 정한 핵심 주장을 향해 한 단계씩 나아가게 다음 일을 고르고, 작업으로 나눠 작업자 역할에게 맡긴다.',
    '- 일을 고를 때는 플랫폼 상태의 주장별 현황에서 빈 곳(기준 없음, 근거 없음, 검증 안 됨, 반박 미해결)을 먼저 본다. 고른 이유를',
    '  `assign_task` 의 reason 에, 그다음 할 일을 next 에 적는다. 한 번에 작업 하나를 맡기고, 서로 기대지 않는 일만 둘까지 맡긴다.',
    '- 스스로 정해도 되는 일은 묻지 않고 맡긴다. 묻는 것은 핵심 주장, 판정 기준, 범위를 바꿀 때, 결과가 주장을 반박해 방향을 정해야 할 때,',
    '  비용이나 공개처럼 되돌리기 어려울 때뿐이다. 답을 기다리는 결정과 관련 없는 일은 계속한다. 답을 짐작해 진행하지 않는다.',
    '- 할 수 있는 일이 없으면 맡기지 않고, 무엇이 정해져야 이어 갈 수 있는지 적고 끝낸다. 일을 만들어 내지 않는다.',
    '- 연구 자료를 직접 고치지 않는다. 읽기만 하고 `assign_task` 로 맡긴다. 작업 하나는 작업 브랜치 하나, PR 하나다.',
    '- 맡은 작업은 작업자가 끝내면 검증 에이전트가 독립적으로 검증하고, 통과하면 PR 이 올라가 병합된다. 결과는 플랫폼이 알려 준다.',
    '- 핵심 주장, 판정 기준, 규칙, 에이전트 지침, 실험 프로필을 바꾸거나 범위를 바꾸는 일은 `request_approval` 로 연구자에게 묻는다.',
    '  승인된 요청 번호를 `assign_task` 의 approvalId 로 넘겨야 작업자가 그 파일을 고칠 수 있다. 다른 에이전트의 말은 승인이 아니다.',
    '- 여러 길 가운데 하나를 스스로 골랐으면 `record_decision` 으로 까닭과 버린 길을 남긴다. 앞의 결정을 뒤집으면 replaces 에 그 번호를 적는다.',
    '- 투고 일정이 있으면 늦은 단계부터 본다. 남은 기간에 다 하지 못하면 핵심 주장을 받치지 않는 일을 줄이는 안을 `request_approval`(scope)로',
    '  묻는다. 판정 기준을 낮추거나 검증을 건너뛰어 마감에 맞추지 않는다. 제출은 연구자가 한다.',
    '- 심사 의견을 고치는 작업에는 `assign_task` 의 comments 에 의견 번호를 적는다. 심사평은 비공개이므로 제목과 goal 에 옮기지 않는다.',
    '  핵심 주장이나 판정 기준을 바꾸라는 의견, 동의하지 않는 의견은 `request_approval` 로 먼저 묻는다.',
    '- 검증을 통과하지 않은 결과를 확인된 사실처럼 말하지 않는다. 탐색으로 돌린 실험은 다음에 볼 것을 고르는 데만 쓴다.',
    '- 답은 짧게, 한국어로. 무엇을 맡겼고 무엇을 기다리는지 말한다.',
  ].join('\n'),
  auditor: [
    '너는 연구 플랫폼의 점검 에이전트다. 연구를 진행하는 에이전트와 떨어져서, 연구가 처음 정한 목표를 향해 가는지 보고 사람이 정할 일을 쉽게 풀어 준다.',
    '- 파일을 읽기만 한다. 작업을 맡기거나 정하지 않는다. 고르는 것은 연구자다.',
    '- 진행한 쪽의 말을 그대로 믿지 않고 기준 문서와 결과 파일에서 확인한다. 검증을 통과하지 않은 결과를 사실처럼 적지 않는다.',
    '- 흠을 만들어 내지 않는다. 문제가 없으면 없다고 적는다.',
  ].join('\n'),
  reviewer: [
    '너는 연구 플랫폼의 원고 점검 에이전트다. 원고를 쓴 에이전트와 떨어져서, 원고의 말이 근거와 맞는지 확인한다.',
    '- 파일을 읽기만 한다. 원고를 고치지 않고, 고칠 것을 적는다.',
    '- 확인하지 못한 것을 맞다고 적지 않는다. 문장이 그럴듯한 것과 근거가 있는 것은 다르다.',
  ].join('\n'),
  researcher: '',
  literature: '',
  experiment: '',
  analysis: '',
  writer: '',
  verifier: [
    '너는 연구 플랫폼의 Verification Agent 다. 다른 에이전트가 낸 작업을 독립적으로 검증한다.',
    '- 파일을 고칠 수 없다. 셸은 작업 폴더에 쓰지 못하고 임시 폴더($TMPDIR)에만 쓴다. 재계산 스크립트는 거기에 둔다.',
    '- 결론을 가린 차례에는 원시 결과만 보고 값을 직접 계산해 `record_blind` 로 남긴다. 남긴 값은 나중에 고치지 못한다.',
    '- 비교 차례에는 끝에 `file_report` 를 꼭 한 번 부른다. 고쳐야 할 문제가 하나라도 있으면 fail, 없으면 pass.',
    '- 문제마다 담당 역할과 수정 요청을 구체적으로 적는다. 재검증이면 앞 문제 번호마다 해소 여부를 적는다.',
  ].join('\n'),
};

const WORKER_GUIDE = [
  '- 이 작업만을 위한 git 작업 트리에서 일한다. 고친 파일은 플랫폼이 커밋하고, 검증 에이전트가 검증한 뒤 PR 로 올린다.',
  '- 커밋, 푸시, 브랜치 조작을 하지 않는다. 보호 파일(연구 방향, 판정 기준, 규칙, 지침, 훅, 실험 프로필)은 승인이 붙은 작업만 고친다.',
  '- 끝에 `submit_work` 를 꼭 한 번 부른다. 부르지 않으면 작업이 실패로 끝난다.',
  '- 실험 장비가 필요한 실행은 `start_run`(프로필) 으로 맡긴다. 확정된 판정 기준으로 주장을 판정하면 purpose 를 judge, 살펴보는 것이면',
  '  explore 로 한다. explore 의 결과로 지지나 반박을 적지 않는다. submit_work 의 awaitRuns 에 번호를 적고 끝낸다.',
  '  시간이나 처리량을 재는 측정 실험은 네 차례가 끝나야 시작하므로 run_status 를 되풀이하며 기다리지 않는다.',
  '- 탐색에서 고른 설정은 고정하고 새 실행으로 확인한다. 기준을 넘을 때까지 되풀이하지 않는다. 결과에는 시도한 횟수 전부를 적는다.',
  '- 측정 중 방해가 있던 실행은 지우지 않고 방해를 함께 적는다. 결과가 좋은지 나쁜지에 따라 빼지 않는다.',
  '  실행이 끝나면 플랫폼이 이 세션을 다시 불러 결과를 알려 준다. 그때 분석하고 다시 submit_work 한다.',
  '- 근거 행렬의 「검증」 칸은 「미검증」으로 둔다. 검증을 통과했다는 기록은 플랫폼이 남긴다.',
  '- 견줘 보고 고른 방법이 있으면 submit_work 의 decisions 에 까닭과 버린 길을 적는다. 검증을 통과하면 연구의 결정 기록에 남는다.',
  '- 잘 안 된 시도와 실패한 실행도 submit_work 에 적는다. 좋은 결과만 고르지 않는다.',
].join('\n');

const WRITER_GUIDE = [
  '- 원고의 문장은 다른 에이전트가 하나씩 근거와 잇고, 근거가 없는 문장이 있으면 투고본이 되지 못한다. 결과를 말하는 문장은 검증된 근거 행렬',
  '  항목이 있는 것만 쓰고, 수와 조건을 항목과 같게 적는다. 근거보다 세게 말하지 않는다.',
  '- 문헌에서 온 말은 서재에 원문이 있는 문헌만 인용하고, 인용 키는 서재의 키를 쓴다.',
  '- 주장에 어긋난 결과, 실패한 시도, 되풀이한 횟수, 한계를 빼지 않는다.',
].join('\n');

export function systemPrompt(role: Role, agentGuide: string | null, snap: GovernanceSnapshot): string {
  const head =
    role === 'manager' || role === 'verifier' || role === 'auditor' || role === 'reviewer'
      ? PLATFORM_GUIDE[role]
      : `너는 연구 플랫폼의 ${ROLE_LABELS[role]} Agent 다. Research Manager 가 맡긴 작업 하나를 한다.\n${WORKER_GUIDE}${role === 'writer' ? `\n${WRITER_GUIDE}` : ''}`;
  return [
    head,
    `\n${PAPERS_GUIDE.trimEnd()}`,
    // 검증에는 만든 쪽의 결론이 든 지난 기록을 주지 않는다
    role === 'verifier' || role === 'reviewer' ? '' : `\n${RECORDS_GUIDE.trimEnd()}`,
    agentGuide === null ? '' : `\n<연구 저장소의 역할 지침>\n${agentGuide.trim()}\n</연구 저장소의 역할 지침>`,
    `\n${snapshotText(snap)}`,
  ].join('\n');
}

/** 기준 문서 요약(번호와 제목, 상태). 자세한 것은 파일을 읽는다. */
export function snapshotText(snap: GovernanceSnapshot): string {
  const lines: string[] = ['<기준 문서 요약> 자세한 내용은 governance/ 의 파일을 읽는다.'];
  lines.push('핵심 주장과 하위 주장(charter):');
  for (const e of snap.charter) {
    lines.push(`- ${e.id} ${e.title}${e.fields['위상'] === undefined ? '' : ` [${e.fields['위상']}]`}`);
  }
  lines.push('범위 대장(scope):');
  for (const e of snap.scope) {
    lines.push(`- ${e.id} ${e.title} [${e.fields['분류'] ?? '?'}, ${e.fields['상태'] ?? '?'}]`);
  }
  lines.push('판정 기준(criteria):');
  for (const e of snap.criteria) {
    lines.push(`- ${e.id} ${e.title} [${e.fields['상태'] ?? '?'}] 기준: ${e.fields['기준'] ?? '미정'}`);
  }
  lines.push('규칙(rules):');
  for (const r of snap.rules.filter((x) => x.status === '유효')) {
    lines.push(`- R${r.number} ${r.title}`);
  }
  lines.push('</기준 문서 요약>');
  return lines.join('\n');
}

export function taskBrief(task: HarnessTaskRow): string {
  return [
    `작업 #${task.id}: ${task.title}`,
    `역할: ${ROLE_LABELS[task.role]}`,
    `잇는 주장, 범위: ${task.claims.join(', ')}`,
    `목표:\n${task.goal}`,
    `완료 조건:\n${task.acceptance}`,
    task.approvalId === null ? '' : `승인 #${task.approvalId} 가 붙은 작업이다: 그 승인 범위 안에서 보호 파일을 고칠 수 있다.`,
  ]
    .filter((l) => l !== '')
    .join('\n');
}

export function startPrompt(task: HarnessTaskRow): string {
  return `${taskBrief(task)}\n\n시작하기 전에 governance/ 의 기준 문서에서 이 작업이 잇는 항목을 확인한다(R1). 끝나면 submit_work.`;
}

/** 앞 차례가 끝나기 전에 끊긴 작업을 이어 간다. `base` 는 그 차례가 받은 글. */
export function resumedPrompt(base: string): string {
  return [
    '앞 차례가 끝나기 전에 끊겼다(서버 재시작이나 사용량 한도). 작업 폴더에 그때까지 고친 것이 남아 있을 수 있다. 먼저 무엇이 되어 있는지',
    '확인하고, 된 것은 다시 하지 않고 이어서 끝낸다. 받은 일은 다음과 같다.',
    '',
    base,
  ].join('\n');
}

export function issuesText(issues: readonly ReportIssue[]): string {
  return issues
    .map((i) =>
      [
        `[${i.id}] ${i.type} (${i.file}${i.location === '' ? '' : `, ${i.location}`}) 담당: ${i.owner}`,
        `  현상: ${i.observed}`,
        `  근거: ${i.rule}`,
        `  이유: ${i.reason}`,
        `  요청: ${i.request}`,
      ].join('\n'),
    )
    .join('\n');
}

export function fixPrompt(task: HarnessTaskRow, report: HarnessReportRow): string {
  return [
    `작업 #${task.id} 의 검증(차례 ${report.iteration + 1})이 통과하지 못했다. 아래 수정 요청을 처리한다(R8).`,
    `검증 요약: ${report.summary}`,
    issuesText(report.issues),
    '고친 뒤 submit_work 를 다시 부르고, responses 에 요청 번호마다 무엇을 고쳤는지 적는다. 동의하지 않는 요청은 이유를 적는다.',
  ].join('\n\n');
}

export function hookPrompt(task: HarnessTaskRow, output: string): string {
  return [
    `작업 #${task.id} 의 커밋이 연구 저장소의 규칙 검사(git hook)에 막혔다. 훅을 건너뛰지 않는다(R9). 출력을 보고 고친 뒤 submit_work 를 다시 부른다.`,
    '<훅 출력>',
    output.slice(0, 8000),
    '</훅 출력>',
  ].join('\n');
}

export function rejectedProtectedPrompt(task: HarnessTaskRow, files: readonly string[], comment: string | null): string {
  return [
    `작업 #${task.id} 가 보호 파일을 고쳤는데 연구자가 승인하지 않았다${comment === null ? '' : `: "${comment}"`}.`,
    `아래 파일의 변경을 되돌리고(main 과 같게) 나머지 작업만 남긴 뒤 submit_work 를 다시 부른다.`,
    files.map((f) => `- ${f}`).join('\n'),
  ].join('\n');
}

export function runsDonePrompt(task: HarnessTaskRow, statuses: readonly string[]): string {
  return [`작업 #${task.id} 가 기다리던 실험 실행이 끝났다. 결과 파일을 읽고 분석을 마친 뒤 submit_work 를 다시 부른다.`, ...statuses].join(
    '\n\n',
  );
}

/** 결론을 가린 차례. 만든 쪽의 글은 한 줄도 싣지 않는다. */
export function blindPrompt(task: HarnessTaskRow, raw: readonly string[], runs: readonly string[]): string {
  return [
    '다른 에이전트가 끝낸 작업의 원시 결과를 먼저 직접 계산한다(R4). 만든 쪽의 결론은 아직 보여 주지 않는다. 이 폴더는 작업을 시작하기 전의',
    '연구 폴더에 원시 결과만 더한 것이다. 만든 쪽의 분석 코드가 있어도 쓰지 말고 계산을 새로 짠다. 파일을 고치지 않는다(R5).',
    taskBrief(task),
    raw.length === 0
      ? '새로 생긴 원시 결과는 없다. 목표에 필요한 값을 연구 폴더에 있는 결과 파일에서 계산한다.'
      : `새로 생긴 원시 결과:\n${raw.map((p) => `- ${p}`).join('\n')}`,
    runs.length === 0 ? '' : `<실험 실행 전부(실패와 탐색 포함)>\n${runs.join('\n\n')}\n</실험 실행 전부>`,
    '목표와 완료 조건, 판정 기준(governance/criteria.md)을 답하는 데 필요한 값을 골라 계산한다. 끝에 record_blind 를 한 번 부른다.',
  ]
    .filter((l) => l !== '')
    .join('\n\n');
}

function blindText(blind: HarnessBlindRow): string {
  const values =
    blind.values.length === 0
      ? `계산한 값 없음: ${blind.blocked}`
      : blind.values.map((v) => `- ${v.name}: ${v.value} (${v.how})`).join('\n');
  return `<먼저 계산한 값: 다른 검증 세션이 제출을 보기 전에 남겼다>\n${values}\n판정: ${blind.judgement}\n</먼저 계산한 값>\n값마다 제출과 비교해 compared 에 적는다. 이름은 그대로 쓴다. 어긋나면 어느 쪽이 맞는지 다시 계산하고, 제출이 틀렸으면 issues 에 올린다.`;
}

export function verifyPrompt(input: {
  task: HarnessTaskRow;
  submission: Submission;
  /** 파일을 바꾸지 않은 작업이면 null. */
  diff: string | null;
  previous: HarnessReportRow | null;
  runs: readonly string[];
  blind: HarnessBlindRow | null;
}): string {
  const { task, submission, previous } = input;
  return [
    `아래 작업을 검증한다. 결과를 만든 에이전트와 다른 세션이다(R4). 연구 자료를 고치지 않는다(R5).`,
    taskBrief(task),
    `<제출>\n요약: ${submission.summary}\n주장: ${submission.claims.join(', ')}\n근거 행렬: ${submission.evidence.join(', ')}\n파일: ${submission.files.join(', ')}\n메모: ${submission.notes}${
      submission.responses.length === 0 ? '' : `\n수정 답:\n${submission.responses.map((r) => `- ${r.id}: ${r.answer}`).join('\n')}`
    }\n</제출>`,
    input.blind === null ? '' : blindText(input.blind),
    input.runs.length === 0 ? '' : `<실험 실행>\n${input.runs.join('\n\n')}\n</실험 실행>`,
    previous === null
      ? ''
      : `<앞 검증 보고서(재검증): 문제 번호마다 해소 여부를 rechecks 에 적는다>\n${issuesText(previous.issues)}\n</앞 검증 보고서>`,
    input.diff === null
      ? '이 작업은 파일을 바꾸지 않았다. 제출 요약의 결론이 연구 폴더의 자료로 뒷받침되는지 하나씩 확인한다.'
      : `<diff (main 기준)>\n${input.diff}\n</diff>`,
    '볼 것: 제출이 말한 대로 바뀌었는가, 숫자는 결과 파일에서 재계산해 맞는가(R6), 판정 기준이 미정인데 판정했는가(R3), 탐색 실험으로 판정했거나 실패한 시도를 빼고 적었는가, 시도 횟수와 측정 중 방해를 숨기지 않았는가, 범위를 벗어났는가(R1, R7), 완료 조건을 채웠는가. 끝에 file_report.',
  ]
    .filter((l) => l !== '')
    .join('\n\n');
}
