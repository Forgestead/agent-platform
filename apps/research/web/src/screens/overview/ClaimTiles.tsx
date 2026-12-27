import { CLAIM_STANDING_LABELS } from '@api/harness.ts';

import { hrefOf } from '../../lib/router.ts';
import { AppLink } from '../../ui/bits.tsx';
import { type ClaimTile, tilesNote } from './claim-tiles.ts';

/** 「주장 한눈에 보기」: 주장마다 쉬운 이름, 상태, 한 줄 뜻. 코드는 작게 둔다. 누르면 연구 지도에서 그 주장이 펴진다. */
export function ClaimTiles({ tiles }: { readonly tiles: readonly ClaimTile[] }) {
  return (
    <section className="card" aria-labelledby="ov-claims-h">
      <h2 className="card-h" id="ov-claims-h">
        주장 한눈에 보기
        <span className="sp" />
        <AppLink href="/?view=map" className="btn sm ghost">
          연구 지도
        </AppLink>
      </h2>
      <ul className="ct">
        {tiles.map((t) => (
          <li key={t.id}>
            <AppLink
              href={hrefOf('overview', { view: 'map', claim: t.id })}
              className={`ct-i s-${t.standing.toLowerCase()}${t.verified ? '' : ' unverified'}`}
            >
              <span className="ct-s">
                {CLAIM_STANDING_LABELS[t.standing]}
                {t.pending ? <span className="ct-p">결정 필요</span> : null}
              </span>
              {t.name === '' ? null : <b>{t.name}</b>}
              <span className="ct-m">{t.meaning}</span>
              <small>{t.id}</small>
            </AppLink>
          </li>
        ))}
      </ul>
      <p className="hint ct-n">{tilesNote(tiles)}</p>
    </section>
  );
}
