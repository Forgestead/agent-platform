/** 고객 이름으로 주문을 한 쪽(20건) 찾는다. `page` 는 1부터. */
export async function fetchOrders(keyword, page) {
  const res = await fetch(`/orders?customer=${encodeURIComponent(keyword)}&page=${page}`);
  if (!res.ok) {
    throw new Error(`주문을 불러오지 못했습니다(${res.status})`);
  }
  return res.json();
}
