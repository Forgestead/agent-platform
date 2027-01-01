import { planning } from '@api/flow.ts';
import { screenPath } from '@api/screens.ts';
import type { AssetView, ProjectDetail, UploadResult } from '@api/types.ts';
import { rejectionText } from '@api/upload-text.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { go, onLink, useHash } from '../../lib/router.ts';
import { aboutProject, useLoad } from '../../lib/use-load.ts';
import { drawer } from '../../shell/drawer-store.ts';
import { DropZone } from '../../ui/DropZone.tsx';
import { Files } from '../../ui/icons.tsx';
import { toast, toastError } from '../../ui/toast.tsx';
import { Briefs } from './Briefs.tsx';
import { MaterialCard } from './MaterialCard.tsx';
import { oversizeReason, UPLOAD_HINTS } from './upload-limits.ts';

const MATERIAL_ACCEPT = '.pdf,.pptx,.png,.jpg,.jpeg,.webp';
const BRIEF_ACCEPT = '.txt,.md';

/** ② 자료: 자료 올리기와 카드(왼쪽), 설명 목록과 편집기(오른쪽), 위에 기획 시작. */
export function Materials({ detail }: { readonly detail: ProjectDetail }) {
  const p = detail.project;
  const groupId = Number(/^#group=(\d+)$/.exec(useHash())?.[1] ?? 0);
  const lecture = useLoad(
    groupId === 0 ? 'lecture:none' : `lecture:${p.id}`,
    () => (groupId === 0 ? Promise.resolve(null) : api.lecture(p.id)),
    aboutProject(p.id),
  );
  const group = lecture.data?.groups.find((g) => g.id === groupId) ?? null;
  const inGroup = (a: AssetView) => group === null || a.groupId === group.id;
  const materials = detail.materials.filter(inGroup);
  const briefs = detail.briefs.filter(inGroup);
  const [busy, setBusy] = useState<{ materials: string | null; briefs: string | null }>({ materials: null, briefs: null });

  /** 파일마다 따로 올린다(요청 하나의 본문 상한을 넘지 않게, 하나가 거부돼도 나머지는 받게). */
  const upload = async (kind: 'materials' | 'briefs', files: File[]) => {
    const results: UploadResult[] = [];
    let done = 0;
    for (const f of files) {
      setBusy((b) => ({ ...b, [kind]: `올리는 중 ${done + 1}/${files.length}: ${f.name}` }));
      const oversize = oversizeReason(kind, f.size);
      if (oversize !== null) {
        results.push({ added: [], rejected: [{ file: f.name, reason: oversize }] });
      } else {
        try {
          results.push(kind === 'materials' ? await api.uploadMaterials(p.id, [f]) : await api.uploadBriefs(p.id, [f]));
        } catch (e) {
          results.push({ added: [], rejected: [{ file: f.name, reason: (e as Error).message }] });
        }
      }
      done++;
    }
    setBusy((b) => ({ ...b, [kind]: null }));
    const added = results.flatMap((r) => r.added);
    const rejected = results.flatMap((r) => r.rejected);
    if (added.length > 0) {
      toast(
        kind === 'materials' ? `자료 ${added.length}개를 올렸습니다. 분석을 시작합니다.` : `설명 ${added.length}개를 올렸습니다.`,
        'ok',
      );
    }
    for (const r of rejected) {
      toast(rejectionText(r), 'err');
    }
  };

  return (
    <>
      <div className="head">
        <h1>자료</h1>
        <span className="sub">PDF·PPTX·이미지 자료와 txt·md 설명을 따로 올립니다. 자료는 올리면 바로 분석합니다.</span>
      </div>
      {group !== null ? (
        <div className="callout info">
          <span style={{ flex: 1 }}>「{group.name}」 묶음의 자료만 보고 있습니다.</span>
          <a href={appUrl(`/projects/${p.id}/materials#all`)} onClick={onLink}>
            모두 보기
          </a>
        </div>
      ) : (
        <>
          {!planning(p) && <PlaylistCta projectId={p.id} />}
          <PlanCta detail={detail} />
        </>
      )}
      <div className="cols2">
        <section className="card">
          <h2>
            <span className="ic">
              <Files />
            </span>
            자료 <span className="badge gray">{materials.length}</span>
          </h2>
          {group === null && (
            <DropZone
              accept={MATERIAL_ACCEPT}
              title={
                <>
                  <b>자료 파일</b>을 끌어 놓거나 클릭해 선택하세요
                </>
              }
              types={UPLOAD_HINTS.materials}
              busy={busy.materials}
              onFiles={(files) => void upload('materials', files)}
            />
          )}
          <div className="alist">
            {group === null && materials.length === 0 && (
              <div className="hint">아직 자료가 없습니다. 제품 소개서, 발표 자료, 화면 캡처 등을 올리세요.</div>
            )}
            {materials.map((a) => (
              <MaterialCard key={a.id} a={a} />
            ))}
          </div>
        </section>
        <section className="card">
          <h2>
            <span className="ic">
              <Files />
            </span>
            설명 <span className="badge gray">{briefs.length}</span>
          </h2>
          {group === null && (
            <DropZone
              accept={BRIEF_ACCEPT}
              title={
                <>
                  <b>설명 파일</b>(txt, md)을 끌어 놓거나 클릭해 선택하세요
                </>
              }
              types={UPLOAD_HINTS.briefs}
              busy={busy.briefs}
              onFiles={(files) => void upload('briefs', files)}
            />
          )}
          <Briefs projectId={p.id} briefs={briefs} canAdd={group === null} />
        </section>
      </div>
    </>
  );
}

/** 자료를 영상으로 나누는 것은 재생목록의 「영상 추가」가 맡는다. */
function PlaylistCta({ projectId }: { readonly projectId: number }) {
  return (
    <div className="card cta">
      <div className="grow">
        <b>자료를 영상 여러 개로 나누려면</b>
        <div className="hint">재생목록의 「영상 추가」에서 자료를 선택하세요. 여기에 올려 둔 자료도 선택할 수 있습니다.</div>
      </div>
      <a className="btn" href={appUrl(screenPath({ screen: 'playlist', projectId }))} onClick={onLink}>
        재생목록으로
      </a>
    </div>
  );
}

/** 기획 시작: 이미 기획이 있으면 보러 가기, 시작할 수 없으면 이유, 도는 중이면 활동 보기. */
function PlanCta({ detail }: { readonly detail: ProjectDetail }) {
  const p = detail.project;
  const [busy, setBusy] = useState(false);
  const plan = p.stages.PLAN;
  const running = p.activeJob !== null && (p.activeJob.kind === 'PLAN' || p.activeJob.kind === 'REVISE');
  const start = async () => {
    setBusy(true);
    try {
      await api.run(p.id, 'PLAN');
      toast('기획을 만들기 시작했습니다.', 'ok');
      go({ screen: 'plan', projectId: p.id });
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const analyzing = detail.materials.some((m) => m.status === 'NEW' || m.status === 'ANALYZING');
  return (
    <div className="card cta">
      <div className="grow">
        <b>{planning(p) ? '다음: 기획' : '영상 하나를 기획부터 확인하며 만들려면'}</b>
        <div className="hint">
          {plan !== null
            ? `기획(v${plan.version})이 있습니다(${plan.status === 'APPROVED' ? '승인됨' : plan.status === 'DRAFT' ? '검토 대기' : '앞 자료가 바뀜'}).`
            : running
              ? '기획을 만드는 중입니다.'
              : (detail.planBlocked ?? '자료 분석이 모두 끝났습니다. 설명과 자료 분석으로 기획을 만듭니다.')}
        </div>
      </div>
      {analyzing && plan === null && (
        <span className="badge run">
          <span className="spin" /> 분석 중
        </span>
      )}
      {running && (
        <button className="btn" onClick={() => drawer.open()}>
          활동 보기
        </button>
      )}
      {plan !== null || running ? (
        <a className="btn primary" href={appUrl(`/projects/${p.id}/plan`)} onClick={onLink}>
          기획 보기
        </a>
      ) : (
        <button className="btn primary" onClick={start} disabled={busy || detail.planBlocked !== null}>
          기획 만들기
        </button>
      )}
    </div>
  );
}
