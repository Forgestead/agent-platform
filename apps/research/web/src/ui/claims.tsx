import type { ClaimNames } from '../lib/claim-names.ts';

/** 주장 하나: 쉬운 이름을 앞에, ID 는 작게 뒤에. 이름이 없으면 ID 만 보인다. */
export function ClaimTag({ names, id }: { readonly names: ClaimNames; readonly id: string }) {
  const name = names.get(id);
  return (
    <b className="claim-tag">
      {name === undefined ? (
        id
      ) : (
        <>
          {name} <small>{id}</small>
        </>
      )}
    </b>
  );
}
