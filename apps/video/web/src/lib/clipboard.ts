/**
 * 글을 클립보드에 넣는다. 성공하면 true. 클립보드 API 가 없거나 막힌 환경(권한 거부, 옛 브라우저)에서는
 * 숨긴 입력 칸을 골라 복사하는 옛 방법으로 한 번 더 해 본다.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard !== undefined) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 아래 옛 방법으로 넘어간다
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  // 열린 창(dialog) 안에서 불려도 골라지게 창 안에 넣는다
  const host = document.querySelector('dialog[open]') ?? document.body;
  host.appendChild(area);
  area.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
