import { expect, test } from 'bun:test';

import { citeKeys, claimNumbers, isPaperText, manuscriptDigest, sentencesOf, withoutNotes } from '../src/paper/manuscript.ts';

const md = (text: string) => sentencesOf({ path: 'paper/main.md', text });
const tex = (text: string) => sentencesOf({ path: 'paper/main.tex', text });

test('마크다운: 문장마다 줄과 절을 안다. 소수와 줄임말에서 끊지 않는다', () => {
  const s = md(
    [
      '# 제목',
      '',
      '## 1. 서론',
      '제안한 정책은 위반율을 0.24로',
      '낮췄다. Kim et al. 의 방법보다 낮다(표 1). 비용은 Fig. 2 와 같다.',
      '',
      '- 첫째 기여는 기준이다.',
      '- 둘째 기여',
    ].join('\n'),
  );
  expect(s.map((x) => [x.line, x.section, x.text])).toEqual([
    [4, '1. 서론', '제안한 정책은 위반율을 0.24로 낮췄다.'],
    [5, '1. 서론', 'Kim et al. 의 방법보다 낮다(표 1).'],
    [5, '1. 서론', '비용은 Fig. 2 와 같다.'],
    [7, '1. 서론', '첫째 기여는 기준이다.'],
    [8, '1. 서론', '둘째 기여'],
  ]);
});

test('마크다운: 표는 줄마다 머리와 함께 보고, 코드, 수식, 주석, 참고문헌은 뺀다', () => {
  const s = md(
    [
      '---',
      'title: 시험',
      '---',
      '## 결과',
      '<!-- 메모다.',
      '두 줄. -->',
      '| 정책 | 위반율 |',
      '|---|---:|',
      '| 제안 | 0.12 |',
      '```',
      'code 가 있다.',
      '```',
      '$$',
      'x = 1.',
      '$$',
      '![그림 1. 비용이 준다.](a.png)',
      '## 참고문헌',
      '[1] Kim, Paper Title.',
      '## 부록',
      '끝 문장이다.',
    ].join('\n'),
  );
  expect(s.map((x) => [x.line, x.text])).toEqual([
    [9, '정책: 제안 | 위반율: 0.12'],
    [16, '그림 1. 비용이 준다.'],
    [20, '끝 문장이다.'],
  ]);
});

test('LaTeX: 본문만, 명령을 벗기고 표와 캡션도 본다', () => {
  const s = tex(
    [
      '\\documentclass{article}',
      '\\title{머리말은 뺀다}',
      '\\begin{document}',
      '\\section{Method}\\label{sec:m}',
      'We \\textbf{reduce} cost by 12\\% \\cite{kim2020,lee}. % 주석이다.',
      'It holds.',
      '\\begin{equation}',
      'x = 1. Then y.',
      '\\end{equation}',
      '\\begin{table}',
      '\\caption{Cost of each policy.}',
      '\\begin{tabular}{lr}',
      '\\toprule',
      'Policy & Cost \\\\',
      '\\midrule',
      'Ours & 0.5 \\\\',
      '\\bottomrule',
      '\\end{tabular}',
      '\\end{table}',
      '\\begin{itemize}',
      '\\item First claim is here.',
      '\\end{itemize}',
      '\\begin{thebibliography}{9}',
      '\\bibitem{kim2020} Kim. Title.',
      '\\end{thebibliography}',
      '\\end{document}',
    ].join('\n'),
  );
  expect(s.map((x) => [x.line, x.section, x.text])).toEqual([
    [5, 'Method', 'We reduce cost by 12% \\cite{kim2020,lee}.'],
    [6, 'Method', 'It holds.'],
    [11, 'Method', 'Cost of each policy.'],
    [16, 'Method', 'Policy: Ours | Cost: 0.5'],
    [21, 'Method', 'First claim is here.'],
  ]);
});

test('지문: 같은 문장은 자리를 옮겨도 같고, 앞 문장을 가리키는 문장은 앞 문장이 바뀌면 달라진다', () => {
  const [a, b] = md('비용이 준다. 이는 큰 차이다.');
  const [c, d] = md('# 옮김\n\n비용이 는다. 이는 큰 차이다.');
  expect(md('새 문장이다. 비용이 준다.')[1]?.digest).toBe(a?.digest as string);
  expect(c?.digest).not.toBe(a?.digest as string);
  expect(d?.digest).not.toBe(b?.digest as string);
  expect(manuscriptDigest([{ path: 'a.md', text: 'x' }])).not.toBe(manuscriptDigest([{ path: 'a.md', text: 'y' }]));
});

test('근거가 있어야 하는 수: 인용 번호, 그림 번호, ID, 연도는 뺀다', () => {
  expect(claimNumbers('제안한 A5 는 표 3에서 1,200건을 12.5% 줄였다 [3, 4-6]. 2024년 자료다. 3장에서 본다.')).toEqual(['1200', '12.5']);
  expect(claimNumbers('Table 2 shows p95 of 30 ms \\cite{kim2020} in Section 4.1.')).toEqual(['30']);
  expect(claimNumbers('약12% 준다')).toEqual(['12']);
});

test('인용 키와 원고 파일', () => {
  expect(citeKeys('본다 \\citep[see][]{kim2020, lee21} 그리고 [@park_a; @choi:b]. a@b.com')).toEqual([
    'kim2020',
    'lee21',
    'park_a',
    'choi:b',
  ]);
  expect(['paper/main.tex', 'paper/a.md', 'paper/README.md', 'paper/fig.png'].filter(isPaperText)).toEqual([
    'paper/main.tex',
    'paper/a.md',
  ]);
});

test('참고문헌 뒤의 작업 메모는 빼고 이름을 알려 준다. 부록과 그 아래 절은 남긴다', () => {
  const text = [
    '## 결론',
    '비용이 준다.',
    '## 참고 문헌',
    '[1] Kim.',
    '## 부록 A',
    '부록 문장이다.',
    '### 설정',
    '설정 문장이다.',
    '## 투고 전 검토 기록',
    '메모다.',
    '```',
    '# 코드 주석',
    '```',
    '### 확인이 남은 것',
    '- 남은 일이다.',
    '## Acknowledgment',
    'Thanks to all.',
  ].join('\n');
  const s = md(text);
  expect(s.map((x) => [x.line, x.text])).toEqual([
    [2, '비용이 준다.'],
    [6, '부록 문장이다.'],
    [8, '설정 문장이다.'],
    [17, 'Thanks to all.'],
  ]);
  const cut = withoutNotes({ path: 'a.md', text });
  expect(cut.leftOut).toEqual(['투고 전 검토 기록', '확인이 남은 것']);
  expect(cut.text).not.toContain('메모다');
  expect(cut.text).toContain('[1] Kim.');
  // 참고문헌이 없으면 아무것도 빼지 않는다
  expect(withoutNotes({ path: 'a.md', text: '## 메모\n글이다.' }).leftOut).toEqual([]);
});

test('문단 앞의 한 낱말 제목은 뒤 문장에 붙이고, 그림의 같은 설명은 한 번만 본다', () => {
  const s = md('**장애.** 지연을 넣었다. 다음이다.\n\n![그림 1. 구조](a.svg)\n\n**그림 1. 구조**\n\n마친다.');
  expect(s.map((x) => x.text)).toEqual(['장애. 지연을 넣었다.', '다음이다.', '그림 1. 구조', '마친다.']);
});
