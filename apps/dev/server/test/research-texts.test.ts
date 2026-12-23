import { describe, expect, test } from 'bun:test';

import {
  firstPrompt,
  followupPrompt,
  issueDraftPrompt,
  refsNote,
  reviseIssuePrompt,
  revisePrompt,
  systemPrompt,
  verifierPrompt,
  verifierSystem,
} from '../src/research/prompts.ts';
import { abbreviate, section, splitEntry } from '../src/research/texts.ts';

/** Java `ResearchServiceTest` 의 순수 함수 부분을 옮긴 것 + 프롬프트 틀. */
describe('프로젝트 항목 나누기', () => {
  test('항목은 첫 @ 에서 경로와 브랜치로 나뉜다', () => {
    expect(splitEntry('acme/shop/batch@feature/123458')).toEqual({ path: 'acme/shop/batch', branch: 'feature/123458' });
    expect(splitEntry(' batch ')).toEqual({ path: 'batch', branch: null });
    expect(splitEntry('batch@')).toEqual({ path: 'batch', branch: null }); // 빈 브랜치는 기본 브랜치
    expect(splitEntry('a/b@release@2')).toEqual({ path: 'a/b', branch: 'release@2' });
    expect(splitEntry(null)).toEqual({ path: '', branch: null });
  });
});

describe('결과 문서 읽기', () => {
  const md = '# 제목\n## 요약\n- **총 55개** job\n- `stat` 계열 20개\n## 내용\n| a | b |\n|---|---|\n| 1 | 2 |\n';

  test('절 본문을 뽑는다. 없으면 빈 글', () => {
    expect(section(md, '요약')).toBe('- **총 55개** job\n- `stat` 계열 20개');
    expect(section(md, '내용')).toBe('| a | b |\n|---|---|\n| 1 | 2 |');
    expect(section(md, '근거')).toBe('');
    expect(section(null, '요약')).toBe('');
    // 절 제목의 특수 문자는 글자 그대로 본다
    expect(section('## 미확인·주의\n없음\n# 다음 문서', '미확인·주의')).toBe('없음');
    expect(section('## a.b\nx', 'aXb')).toBe('');
  });

  test('줄이기: 앞뒤 공백을 떼고 자른다', () => {
    expect(abbreviate('  가나다  ', 10)).toBe('가나다');
    expect(abbreviate('가나다라마', 3)).toBe('가나다…');
    expect(abbreviate(null, 3)).toBe('');
  });
});

describe('질의 프롬프트', () => {
  const one = [{ path: 'acme/batch', branch: 'main', dir: 'C:\\work\\acme__batch__ref\\main' }];
  const two = [...one, { path: 'acme/api', branch: 'develop', dir: '/work/acme__api__ref/develop' }];

  test('시스템 프롬프트: 읽기 전용 안내와 문서 틀, 프로젝트가 여럿이면 경로 목록', () => {
    const single = systemPrompt(one);
    expect(single).toContain("'acme/batch' 의 main 브랜치 읽기 전용 작업트리");
    expect(single).not.toContain('함께 볼 프로젝트');
    for (const heading of ['## 요약', '## 내용', '## 근거', '## 미확인·주의']) {
      expect(single).toContain(heading);
    }
    const multi = systemPrompt(two);
    expect(multi).toContain('함께 볼 프로젝트(읽기 전용, 절대 경로로 Read/Grep/Glob):');
    expect(multi).toContain('\n- acme/batch (main): C:/work/acme__batch__ref/main'); // 경로는 / 로
    expect(multi).toContain('\n- acme/api (develop): /work/acme__api__ref/develop');
  });

  test('첫 질문·후속 질문', () => {
    expect(firstPrompt('목록 정리')).toBe('다음 질문에 대해 프로젝트 소스를 조사해 문서로 정리해 주세요.\n\n--- 질문 ---\n목록 정리');
    expect(followupPrompt('더 자세히')).toEndWith('\n\n--- 추가 질문 ---\n더 자세히');
  });

  test('검증자: 독립 세션 안내, 대상 저장소, 판정 틀', () => {
    expect(verifierSystem()).toContain('독립 세션');
    expect(refsNote(two)).toBe(
      '\n대상 저장소(읽기 전용, 절대 경로로 Read/Grep/Glob):\n- acme/batch (main): C:/work/acme__batch__ref/main\n- acme/api (develop): /work/acme__api__ref/develop',
    );
    const p = verifierPrompt('질문 글', '# 문서');
    expect(p).toContain('## 판정\nPASS 또는 FAIL');
    expect(p).toContain('## 문제\n');
    expect(p).toEndWith('--- 질문 ---\n질문 글\n\n--- 검증할 문서 ---\n# 문서');
  });

  test('이슈 초안: 새 요청과 이어지는 요청의 머리말이 다르고, 이슈 틀을 쓴다', () => {
    const fresh = issueDraftPrompt('로그인 오류', false);
    expect(fresh).toStartWith('다음 요청에 대해 프로젝트 소스를 조사한 뒤, 결과를 GitHub 이슈 초안으로');
    expect(issueDraftPrompt('로그인 오류', true)).toStartWith('앞선 조사에 이어지는 요청입니다.');
    for (const heading of ['## 배경', '## 현재 동작', '## 요구 사항', '## 수정 방향', '## 확인 방법', '## 참고']) {
      expect(fresh).toContain(heading);
    }
    expect(fresh).toEndWith('--- 요청 ---\n로그인 오류');
  });

  test('지적 반영: 문서는 「검증 반영」 줄을 남기고, 이슈 초안은 검증 언급을 넣지 않는다', () => {
    expect(revisePrompt('- 개수가 틀림')).toContain("'검증 반영:' 으로 시작하는 줄");
    expect(revisePrompt('- 개수가 틀림')).toEndWith('--- 검증자 지적 ---\n- 개수가 틀림');
    expect(reviseIssuePrompt('- 경로가 틀림')).toContain('검증 과정에 대한 언급이나 앞뒤 설명 문장은 넣지 마세요.');
    expect(reviseIssuePrompt('- 경로가 틀림')).not.toContain('검증 반영:');
  });
});
