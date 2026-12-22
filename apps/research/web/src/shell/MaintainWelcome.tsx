import { Tool } from '../ui/icons.tsx';

const HINTS = [
  '최근 로그에서 오류를 찾아 원인을 알려 줘',
  '지금 저장소에 남아 있는 변경을 요약해 줘',
  '테스트와 빌드가 통과하는지 확인해 줘',
];

/** 플랫폼 관리 창에서 대화를 고르지 않았을 때의 안내와 예시. */
export function MaintainWelcome({ onHint }: { readonly onHint: (hint: string) => void }) {
  return (
    <div className="mempty">
      <span className="mic">
        <Tool />
      </span>
      <b>플랫폼 관리</b>
      <div>
        이 플랫폼의 소스 저장소에서 Claude 세션이 버그를 확인하고 고치고, 테스트와 빌드, 커밋까지 합니다.
        <br />
        푸시와 재시작은 세션이 하지 않습니다. 끝나면 아래에 나타나는 단추로 직접 반영하세요.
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
