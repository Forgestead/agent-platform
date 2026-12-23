import { Tool } from '../ui/icons.tsx';
import { maintainDialog, useMaintain } from './maintain-store.ts';

/** 상단바의 렌치 단추. 쓸 수 없는 설치면 그리지 않는다. 처리 중이면 점이 깜빡인다. */
export function MaintainButton() {
  const { info } = useMaintain();
  if (info?.enabled !== true) {
    return null;
  }
  const running = info.runningThread !== null;
  const label = running ? '플랫폼 관리: 요청을 처리하는 중' : '플랫폼 관리';
  return (
    <button
      type="button"
      id="maintBtn"
      className={`icon-btn${running ? ' run' : ''}`}
      onClick={() => void maintainDialog.open()}
      aria-label={label}
      title={`${label} (Alt+M)`}
    >
      <Tool />
    </button>
  );
}
