/** web-push 4 는 타입을 싣지 않는다. 허브가 쓰는 함수만 적는다. */
declare module 'web-push' {
  export function generateVAPIDKeys(): { publicKey: string; privateKey: string };
  export function generateRequestDetails(
    subscription: { readonly endpoint: string; readonly keys: { readonly p256dh: string; readonly auth: string } },
    payload: string,
    options: {
      readonly vapidDetails: { readonly subject: string; readonly publicKey: string; readonly privateKey: string };
      readonly TTL?: number;
      readonly urgency?: 'very-low' | 'low' | 'normal' | 'high';
    },
  ): {
    readonly method: string;
    readonly headers: Record<string, string | number>;
    readonly body: Uint8Array | null;
    readonly endpoint: string;
  };
}
