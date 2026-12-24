import type { TextView } from '@api/views.ts';

/** 화면에 보일 글. 한 줄로 저장된 JSON 은 들여 쓴다(잘린 파일과 깨진 JSON 은 그대로). 터미널 색 코드는 뺀다. */
export function prettyText(name: string, view: TextView): string {
  const text = (view.text ?? '').replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
  if (!name.toLowerCase().endsWith('.json') || view.part !== 'all' || text.trim().includes('\n')) {
    return text;
  }
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}
