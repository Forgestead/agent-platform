import type { EpisodeView } from '@api/lecture.ts';
import type { PublishKitView } from '@api/publish-kit.ts';
import { appUrl } from '@forgestead/contract/base.ts';

import { chosenThumbnail } from '../../lib/kit.ts';

/** 유튜브 목록에서 보일 모습: 홈 화면 크기와 추천 목록의 작은 크기. */
export function Preview({ ep, kit, channel }: { readonly ep: EpisodeView; readonly kit: PublishKitView; readonly channel: string | null }) {
  const url = chosenThumbnail(ep, kit);
  const title = kit.titles[kit.title]?.title ?? ep.title;
  const image = url === null ? <div className="pub-noimg" /> : <img src={appUrl(url)} alt="" />;
  return (
    <section className="card pub-pre">
      <div className="pub-hd">
        <h2>유튜브 미리보기</h2>
      </div>
      {image}
      <div className="pub-yt">
        <i />
        <div>
          <b>{title}</b>
          <span className="hint">{channel ?? '연결한 채널'}</span>
        </div>
      </div>
      <div className="pub-small">
        {image}
        <div>
          <b>{title}</b>
          <span className="hint">추천 목록에서 보이는 크기</span>
        </div>
      </div>
    </section>
  );
}
