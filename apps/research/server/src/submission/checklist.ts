import {
  type AiUseView,
  CHECK_STATE_LABELS,
  CHECK_STATES,
  RULE_TOPIC_LABELS,
  type SubmitVersion,
  type VenueView,
} from '../api/submission.ts';
import { dayOf } from './schedule.ts';

const line = (s: string) => s.replace(/\s+/g, ' ').trim();

/** 제출하기 전에 사람이 보는 점검표(Markdown). 제출 파일에는 넣지 않는다. */
export function checklist(input: { readonly venue: VenueView; readonly version: SubmitVersion | null; readonly ai: AiUseView }): string {
  const { venue: v, version, ai } = input;
  const checks = CHECK_STATES.flatMap((s) => (v.report?.checks ?? []).filter((c) => c.state === s));
  return [
    `# 제출 점검표: ${line(v.name)}`,
    '',
    `- 마감: ${v.deadline ?? '확인하지 못함'}${v.deadlineNote === '' ? '' : ` (${line(v.deadlineNote)})`}`,
    `- 투고본: ${version === null ? '없음' : `${version.no} ${line(version.label)} (커밋 ${version.sha.slice(0, 12)})`}`,
    `- 규정을 읽은 날: ${v.checkedAt === null ? '없음' : dayOf(new Date(v.checkedAt))}${v.stale ? '. 오래되었으니 다시 확인하세요.' : ''}`,
    '',
    '## 직접 확인할 것',
    '',
    '- [ ] 원고를 처음부터 끝까지 직접 읽었다',
    '- [ ] 저자, 순서, 소속, 교신저자가 맞다',
    '- [ ] 공동 저자가 모두 투고에 동의했다',
    '- [ ] 같은 원고를 다른 곳에 내지 않았다',
    '- [ ] AI 활용 고지 문구를 사실에 맞게 고쳤다',
    '- [ ] 저작권 동의, 참가 등록, 결제를 확인했다',
    ...(v.missing.length === 0 ? [] : [...v.missing.map((m) => `- [ ] 공고에서 찾지 못한 것: ${line(m)}`)]),
    '',
    '## 양식 점검',
    '',
    ...(checks.length === 0
      ? ['점검한 결과가 없다.']
      : checks.map((c) => `- ${CHECK_STATE_LABELS[c.state]}: ${line(c.label)}. ${line(c.note)}`)),
    '',
    '## 규정',
    '',
    ...v.rules.map((r) => `- [${RULE_TOPIC_LABELS[r.topic]}] ${line(r.text)}\n  > ${line(r.quote)}${r.url === '' ? '' : `\n  > ${r.url}`}`),
    '',
    '## AI 활용',
    '',
    ...ai.models.map((m) => `- ${m.model}: ${m.uses.join(', ')}`),
    ...ai.sections
      .filter((s) => s.byAgent > 0)
      .map((s) => `- ${line(s.section) || s.path}: 문장 ${s.total}개 가운데 ${s.byAgent}개를 에이전트가 썼다`),
    '',
    ...(ai.drafts.ko === '' ? [] : ['고지 문구 초안:', '', `> ${ai.drafts.ko}`, '', `> ${ai.drafts.en}`, '']),
  ].join('\n');
}
