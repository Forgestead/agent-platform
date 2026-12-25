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
    '/api/settings/**', // Google 키
    '/api/youtube/**', // 유튜브 연결과 끊기
    '/api/projects/*', // 프로젝트 설정과 지우기(만들기는 된다)
  ],
  allow: [],
};

/** 통합 틀에 내는 소개서. 틀은 이것만 보고 메뉴를 그리고 폰에서 막을 것을 정한다. */
export function manifest(version: string): Manifest {
  return {
    contract: CONTRACT_VERSION,
    id: 'video',
    name: 'Video Agent',
    label: '영상',
    version,
    icon: 'M4 6h11v12H4zM15 10.5l5-3v9l-5-3',
    // web/src/styles/ui.css 의 --accent 와 같은 값(test/shell.test.ts)
    accent: { dark: '#e0529c', light: '#c2257a' },
    home: '/',
    shortcuts: [
      { label: '프로젝트', href: '/' },
      { label: '채널', href: '/channel' },
      { label: '설정', href: '/settings' },
    ],
    search: '프로젝트, 자료, 기획, 대본, 장면, 강의 영상, 채팅',
    receives: ['video'],
    phone: PHONE,
  };
}
