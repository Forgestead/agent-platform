import { api } from '../../lib/api.ts';
import { useResource } from '../../lib/resource.ts';
import { hrefOf } from '../../lib/router.ts';
import { AppLink } from '../../ui/bits.tsx';
import { Target } from '../../ui/icons.tsx';
import { bandText } from './start-text.ts';

/** 다른 화면 위의 안내 띠: 새 연구 시작하기가 남아 있거나 기준 문서를 아직 올리지 않았을 때만 보인다. */
export function SetupBand({ projectId }: { readonly projectId: number }) {
  const res = useResource(`setup-band:${projectId}`, (signal) => api.setup.get(projectId, signal), {
    projectId,
    kinds: ['setup'],
    jobKinds: ['CLAIMS', 'DIRECTION'],
  });
  const t = bandText(res.data?.setup ?? null);
  if (t === null) {
    return null;
  }
  return (
    <section className="su-band" aria-label={t.title}>
      <Target size={15} />
      <span>
        <b>{t.title}</b> {t.body}
      </span>
      <AppLink href={hrefOf('start')} className="btn sm primary">
        {t.action}
      </AppLink>
    </section>
  );
}
