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
    '/api/projects', // 폴더 등록
    '/api/projects/*', // 프로젝트 설정(셸 읽기 경로)과 지우기
    '/api/projects/*/close', // 연구 닫기와 다시 열기
    '/api/projects/*/reopen',
    '/api/projects/*/harness', // 에이전트 설정(자동 병합, 실행기)
    '/api/projects/*/setup', // 새 연구 시작하기(파일과 git 훅을 만들고 GitHub 에 올린다)
    '/api/projects/*/setup/**',
  ],
  allow: [],
};

/** 통합 틀에 내는 소개서. 틀은 이것만 보고 메뉴를 그리고 폰에서 막을 것을 정한다. */
export function manifest(version: string): Manifest {
  return {
    contract: CONTRACT_VERSION,
    id: 'research',
    name: 'Research Agent',
    label: '연구',
    version,
    icon: 'M9 3h6M10 3v6l-5.5 9.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3M7.5 15h9',
    // web/src/styles/ui.css 의 --accent 와 같은 값(test/shell.test.ts)
    accent: { dark: '#1398ad', light: '#0b7a8f' },
    home: '/',
    shortcuts: [
      { label: '문헌', href: '/literature' },
      { label: '실험', href: '/experiments' },
      { label: '대화', href: '/chat' },
    ],
    search: '문헌, 실험, 발견, 할 일, 대화, 작업',
    phone: PHONE,
  };
}
