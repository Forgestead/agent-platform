/** 고객 이름으로 주문을 찾는다. */
export async function fetchOrders(keyword) {
  const res = await fetch(`/orders?customer=${encodeURIComponent(keyword)}`);
  if (!res.ok) {
    throw new Error(`주문을 불러오지 못했습니다(${res.status})`);
  }
  return res.json();
}
