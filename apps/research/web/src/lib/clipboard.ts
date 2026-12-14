/**
 * 글을 클립보드에 복사한다. 됐으면 true. 클립보드 API 를 못 쓰는 환경(권한 거부, 옛 브라우저)에서는 가려진 입력 칸을
 * 골라 복사하는 옛 방법으로 한 번 더 해 본다.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 아래 옛 방법으로
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}
