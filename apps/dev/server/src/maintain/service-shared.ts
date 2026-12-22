/** 플랫폼 관리 부품이 함께 쓰는 작은 함수. */

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
