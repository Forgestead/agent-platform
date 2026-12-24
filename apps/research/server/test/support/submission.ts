import type { ManagerMessageView } from '../../src/api/harness.ts';
import type { PaperView } from '../../src/api/paper.ts';
import type { SubmissionBoard, VenueView } from '../../src/api/submission.ts';
import { setup as base, type Turn, until } from './harness.ts';

/** 투고처와 투고본이 있는 연구(투고 준비와 심사 대응 시험이 함께 쓴다). */
export const PAPER = '# 제목\n## 요약\n이 논문은 정책을 비교한다.\n';
export const NOTICE = '논문 마감은 2027년 3월 1일이다. 논문은 6쪽 이내로 쓴다. 심사는 익명으로 한다.';

export const rule = (text: string, quote: string, extra: object = {}) => ({ topic: 'length', text, quote, url: '', ...extra });
export const fileVenue =
  (patch: object = {}, replies: string[] = []): Turn =>
  async (_r, tools) => {
    replies.push(
      JSON.stringify(
        await tools.call('mcp__harness__file_venue', {
          kind: 'conference',
          deadline: '2027-03-01',
          deadlineNote: '23:59',
          limits: { maxPages: 6, maxWords: null, abstractWords: null, abstractChars: null, anonymous: false },
          rules: [rule('6쪽 이내', '논문은 6쪽 이내로 쓴다.')],
          missing: ['AI 활용 규정'],
          changes: [],
          ...patch,
        }),
      ),
    );
  };

export async function submissionSetup(options: { files?: Record<string, string>; now?: () => number } = {}) {
  const s = await base({
    ...options,
    files: {
      'governance/paths.json': JSON.stringify({ results: ['results/'], paper: ['paper/'] }),
      'paper/main.md': PAPER,
      'paper/CLAUDE.md': '지침',
      ...options.files,
    },
  });
  const close = async () => {
    await s.r.idle();
    await s.r.close?.();
  };
  const at = `/api/projects/${s.id}`;
  const board = () => s.r.json<SubmissionBoard>('GET', `${at}/submission`);
  const read = () =>
    until(
      board,
      (b) => b.venues.every((v) => v.reading !== 'RUNNING' && v.report?.state !== 'RUNNING'),
      '투고처',
    ) as Promise<SubmissionBoard>;
  const add = async (body: object = { name: '가을 학회', notice: NOTICE }) => {
    await s.r.json('POST', `${at}/venues`, body, 201);
    return (await read()).venues.at(-1) as VenueView;
  };
  /** 점검과 모의 심사를 거쳐 투고본을 확정한다. 차례의 대답은 부르는 쪽이 준다. */
  const freeze = async (label: string) => {
    const view = () => s.r.json<PaperView>('GET', `${at}/paper`);
    for (const kind of ['trace', 'review'] as const) {
      await s.r.json('POST', `${at}/paper/${kind}`, {}, 202);
      await until(view, (v) => v[kind]?.state === 'DONE', kind);
    }
    await s.r.json('POST', `${at}/paper/versions`, { label, digest: (await view()).digest }, 201);
    return (await board()).versions[0]?.id ?? 0;
  };
  const messages = () => s.r.json<ManagerMessageView[]>('GET', `${at}/harness/messages`);
  return { ...s, at, board, read, add, freeze, messages, close };
}
const tracer: Turn = async (r, tools) => {
  const n = [...(/<문장>([\s\S]*)<\/문장>/.exec(r.prompt)?.[1]?.matchAll(/^\d+\. /gm) ?? [])].length;
  await tools.call('mcp__harness__check_sentences', {
    sentences: Array.from({ length: n }, (_, i) => ({
      n: i + 1,
      kind: 'plain',
      ok: true,
      evidence: [],
      sources: [],
      note: '',
      request: '',
    })),
  });
};
/** 투고본을 `n` 번 확정하는 데 드는 차례. */
export const paperTurns = (n: number) => ({
  tracer: Array.from({ length: n }, () => tracer),
  omissions: Array.from({ length: n }, (): Turn => async (_r, tools) => {
    await tools.call('mcp__harness__file_omissions', { omissions: [] });
  }),
  reviewer: Array.from({ length: n }, (): Turn => async (_r, tools) => {
    await tools.call('mcp__harness__file_review', { summary: '좋다', strengths: [], points: [], questions: [], recommendation: 'accept' });
  }),
});
