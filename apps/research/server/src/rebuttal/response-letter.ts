import type { ReviewBoard } from '../api/review.ts';

const quote = (t: string) =>
  t
    .trim()
    .split(/\r?\n/)
    .map((l) => `> ${l}`.trimEnd())
    .join('\n');

/** 답변서(Markdown). 심사평이 영어면 제목도 영어로 적는다. */
export function responseLetter(venue: string, b: ReviewBoard): string {
  const ko = /[가-힣]/.test(b.letter);
  const w = ko
    ? {
        title: '심사 답변서',
        hello: '[인사말을 적어 주세요.]',
        no: '의견',
        answer: '답변',
        changed: '수정한 곳',
        none: '[답변을 적어 주세요.]',
      }
    : {
        title: 'Response to Reviewers',
        hello: '[Opening remarks]',
        no: 'Comment',
        answer: 'Response',
        changed: 'Changes',
        none: '[Response]',
      };
  const unread = b.comments.filter((c) => c.state !== 'CONFIRMED').length;
  const reviewers = [...new Set(b.comments.map((c) => c.reviewer))];
  return [
    `# ${w.title}: ${venue}`,
    '',
    ...(unread === 0 && b.leftover.length === 0
      ? []
      : [
          `<!-- 보내기 전에 지우세요. 아직 확인하지 않은 답변 ${unread}개, 의견에 넣지 못한 심사평 ${b.leftover.length}곳이 있습니다. -->`,
          '',
        ]),
    w.hello,
    '',
    ...reviewers.flatMap((r) => [
      `## ${r}`,
      '',
      ...b.comments
        .filter((c) => c.reviewer === r)
        .flatMap((c, i) => [
          `### ${w.no} ${i + 1}`,
          '',
          quote(c.quote),
          '',
          `**${w.answer}**: ${c.answer === '' ? w.none : c.answer}`,
          '',
          ...(c.changes.length === 0
            ? []
            : [`**${w.changed}**`, '', ...c.changes.map((s) => `- ${s.section === '' ? s.path : s.section}: “${s.text}”`), '']),
        ]),
    ]),
  ].join('\n');
}
