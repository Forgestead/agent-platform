import { CONTRACT_VERSION, type Manifest } from '@forgestead/contract/manifest.ts';
import type { PhoneRules } from '@forgestead/contract/phone.ts';

/**
 * 폰에서 막는 상태 변경. PC 에서 명령을 띄우게 되는 설정과 폴더 등록, 플랫폼 자체를 다루는 것이다.
 * 일(시작, 확인 답, 대화)은 막지 않는다. 그런 주소를 새로 만들면 여기에 더한다.
 */
const PHONE: PhoneRules = {
  block: [
    '/api/maintain/**', // 플랫폼 관리 세션(소스를 고치고 명령 실행)
    '/api/system/**', // 재시작, 종료
    '/api/platform/**', // 연동 시험
    '/api/mcp-servers/**', // MCP 서버 명령 등록
    '/api/bundle/**', // 구성 가져오기
    '/api/skills/**',
    '/api/agent-models/**',
    '/api/agent-subagents/**',
    '/api/agent-teams/**',
    '/api/project-settings/**', // 검사 명령 등
    '/api/project-docs/**', // 웹 문서 받기
    '/api/issue-automation/**', // 자동 병합
    '/api/github-connection/**', // 토큰
    '/api/workspaces/**', // 폴더 등록과 설정, 되돌리기, 지우기(대화와 거기 붙일 사진은 allow 에서 연다)
  ],
  allow: ['/api/workspaces/*/ask', '/api/workspaces/attach', '/api/workspaces/approvals/*', '/api/workspaces/turns/*/abort'],
};

/** 통합 틀에 내는 소개서. 틀은 이것만 보고 메뉴를 그리고 폰에서 막을 것을 정한다. */
export function manifest(version: string): Manifest {
  return {
    contract: CONTRACT_VERSION,
    id: 'dev',
    name: 'Dev Agent',
    label: '개발',
    version,
    icon: 'M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14',
    // web/src/styles/ui.css 의 --accent 와 같은 값(test/shell.test.ts)
    accent: { dark: '#7c7ff5', light: '#5b5fe8' },
    home: '/home',
    shortcuts: [
      { label: '계획', href: '/plan' },
      { label: '이슈', href: '/agent' },
      { label: '작업 공간', href: '/workspace' },
    ],
    search: '이슈, 조사, 작업 공간 대화',
    receives: ['issue'],
    phone: PHONE,
  };
}
