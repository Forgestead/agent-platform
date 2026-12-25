/** 서버를 부르는 한 곳. 관리자 머리글을 붙이고, 실패하면 서버의 메시지로 던진다. */
export async function request(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'X-Client': 'shop-admin', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(json?.error?.message ?? `요청이 실패했습니다(${res.status})`);
  }
  return json?.data;
}
