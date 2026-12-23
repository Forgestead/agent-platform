/**
 * PDF 쪽 수 어림. 쪽 객체(`/Type /Page`, `/Pages` 는 빼고)를 센다. 객체 스트림으로 압축한 PDF 는 셀 수 없어 null 이고,
 * 쪽 객체 일부만 압축돼 있으면 적게 센다. 그래서 표시와 프롬프트에만 쓰고(「약 N쪽」), 맞춤 도구는 이 수로 쪽 번호를
 * 거부하지 않는다(`video-tools.ts` 의 `checkPage`). Claude 는 Read 로 PDF 를 직접 읽는다.
 */
export function pdfPageCount(bytes: Uint8Array): number | null {
  // latin1 로 풀어야 바이트 위치가 글자 위치와 같고, 이진 스트림이 섞여도 깨지지 않는다
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
  const count = text.match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0;
  return count > 0 ? count : null;
}
