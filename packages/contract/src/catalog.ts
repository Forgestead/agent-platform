import type { Accent } from './manifest.ts';

/**
 * 플랫폼의 소개. 소개서(manifest.ts)는 켜진 플랫폼만 줄 수 있어, 설치하기 전에 보일 것을 여기에 둔다.
 * 아이콘과 색은 소개서와 같아야 한다(`tests/catalog.test.ts` 가 견준다). 플랫폼을 더하면 여기에도 더한다.
 */
export interface CatalogEntry {
  readonly icon: string;
  readonly accent: Accent;
  /** 목록에 보일 한 줄 */
  readonly summary: string;
  readonly about: string;
  /** 할 수 있는 일 */
  readonly does: readonly string[];
  /** 다른 플랫폼과 함께 쓸 때 되는 것 */
  readonly links: readonly { readonly id: string; readonly label: string; readonly text: string }[];
}

export const CATALOG: Readonly<Record<string, CatalogEntry>> = {
  dev: {
    icon: 'M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14',
    accent: { dark: '#7c7ff5', light: '#5b5fe8' },
    summary: '이슈 분석부터 코드 수정, 검증, PR까지 진행합니다.',
    about:
      'GitHub 이슈와 계획을 작업으로 만들어 분석, 설계, 수정, 검증, PR까지 이어서 진행합니다. 중요한 단계에서는 사용자의 확인을 받습니다.',
    does: [
      '이슈를 분석하고 설계안 확인받기',
      '코드를 수정하고 독립된 리뷰로 검증하기',
      '등록한 폴더에서 바로 대화하며 코딩하기',
      '저장소를 읽고 질문에 답하기',
    ],
    links: [
      { id: 'research', label: '연구', text: '연구의 할 일을 이슈 후보로 받습니다.' },
      { id: 'video', label: '영상', text: '영상에서 나온 개발할 일을 이슈 후보로 받습니다.' },
    ],
  },
  research: {
    icon: 'M9 3h6M10 3v6l-5.5 9.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3M7.5 15h9',
    accent: { dark: '#1398ad', light: '#0b7a8f' },
    summary: '문헌 조사, 실험, 원고 작성과 투고 준비를 잇습니다.',
    about: '연구 주제를 정하는 것부터 투고까지 한 흐름으로 진행합니다. 오래 이어지는 연구의 기록을 모아 두고 다음에 할 일을 찾습니다.',
    does: [
      '선행연구를 찾고 관계를 지도로 보기',
      '실험을 설계하고 실행해 결과 정리하기',
      '원고를 쓰고 인용과 근거 확인하기',
      '투고처의 규정과 마감 확인하기',
    ],
    links: [
      { id: 'dev', label: '개발', text: '연구의 할 일을 이슈 후보로 보냅니다.' },
      { id: 'video', label: '영상', text: '연구 내용을 영상으로 보냅니다.' },
    ],
  },
  video: {
    icon: 'M4 6h11v12H4zM15 10.5l5-3v9l-5-3',
    accent: { dark: '#e0529c', light: '#c2257a' },
    summary: '강의 자료로 대본과 영상을 만들고 유튜브에 올립니다.',
    about: '강의 자료를 넣으면 기획, 대본, 장면, 음성을 차례로 만들어 영상으로 완성합니다. 재생목록과 채널도 함께 관리합니다.',
    does: [
      '자료에서 기획과 대본 만들기',
      '장면과 AI 음성으로 영상 만들기',
      '제목, 설명, 썸네일 준비하기',
      '유튜브에 업로드하고 공개 예약하기',
    ],
    links: [
      { id: 'research', label: '연구', text: '연구 내용을 받아 영상으로 만듭니다.' },
      { id: 'dev', label: '개발', text: '개발할 일을 이슈 후보로 보냅니다.' },
    ],
  },
};
