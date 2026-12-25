/** 12000 → '12,000원' */
export function won(amount) {
  return `${amount.toLocaleString('ko-KR')}원`;
}
