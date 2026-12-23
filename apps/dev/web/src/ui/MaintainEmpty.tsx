import { Tool } from './icons.tsx';

const HINTS = [
  '최근 로그에서 오류를 찾아 원인을 알려 줘',
  '지금 저장소에 남아 있는 변경을 요약해 줘',
  '테스트와 빌드가 통과하는지 확인해 줘',
];

/** 대화가 비었을 때의 안내와 예시. */
export function MaintainEmpty({ onHint }: { readonly onHint: (text: string) => void }) {
  return (
    <div className="mempty">
      <div className="mic">
        <Tool />
      </div>
      <b>플랫폼 관리</b>
      <div>
        이 플랫폼의 소스 저장소에서 Claude 세션이 버그를 확인·수정하고, 테스트·빌드·커밋과 스킬 등록까지 처리합니다.
        <br />
        푸시와 재시작은 세션이 하지 않습니다 — 끝나면 아래에 나타나는 <b>푸시</b> · <b>재시작 적용</b> 버튼으로 직접 반영하세요.
      </div>
      <div className="mhints">
        {HINTS.map((h) => (
          <button type="button" key={h} className="chip" onClick={() => onHint(h)}>
            {h}
          </button>
        ))}
      </div>
    </div>
  );
}
