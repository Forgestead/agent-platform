import type { ClaimCheckView } from '@api/views.ts';
import { expect, test } from 'bun:test';

import { claimNames, claimsText, claimText } from '../src/lib/claim-names.ts';

const items = [
  { claim: 'H4', name: { name: '증설의 한계', meaning: '서버를 늘려도 풀리지 않는 병목이 있다' } },
  { claim: 'H9', name: null },
] as unknown as ClaimCheckView['items'];

test('주장은 쉬운 이름과 ID 로, 이름이 없으면 ID 만 적는다', () => {
  const names = claimNames(items);
  expect(claimText(names, 'H4')).toBe('증설의 한계(H4)');
  expect(claimsText(names, ['H4', 'H9', 'C-a'])).toBe('증설의 한계(H4), H9, C-a');
  expect(claimsText(names, [])).toBe('');
});
