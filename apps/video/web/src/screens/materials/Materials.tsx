import { screenPath } from '@api/screens.ts';
import type { ProjectDetail, UploadResult } from '@api/types.ts';
import { rejectionText } from '@api/upload-text.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { go, onLink } from '../../lib/router.ts';
import { drawer } from '../../shell/drawer-store.ts';
import { ProjectSettingsBar } from '../../shell/ProjectSettings.tsx';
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
        <span className="sp" />
        <ProjectSettingsBar project={p} />
      </div>
      <PlanCta detail={detail} />
      {p.category === 'LECTURE' && (
        <div className="callout info lec-cta">
          <span>강의 정리 노트를 「설명」에 올리면 주제별 강의 영상(AI 목소리, 도식 애니메이션)으로 만들어 유튜브에 올릴 수 있습니다.</span>
          <a className="btn sm primary" href={appUrl(screenPath({ screen: 'lecture', projectId: p.id }))} onClick={onLink}>
            강의 영상으로
          </a>
        </div>
      )}
      <div className="cols2">
        <section className="card">
          <h2>
            <span className="ic">
              <Files />
            </span>
            자료 <span className="badge gray">{detail.materials.length}</span>
          </h2>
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
          <div className="alist">
            {detail.materials.length === 0 && (
              <div className="hint">아직 자료가 없습니다. 제품 소개서, 발표 자료, 화면 캡처 등을 올리세요.</div>
            )}
            {detail.materials.map((a) => (
              <MaterialCard key={a.id} a={a} />
            ))}
          </div>
        </section>
        <section className="card">
          <h2>
            <span className="ic">
              <Files />
            </span>
            설명 <span className="badge gray">{detail.briefs.length}</span>
          </h2>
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
          <Briefs projectId={p.id} briefs={detail.briefs} />
        </section>
      </div>
    </>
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
        <b>다음: 기획</b>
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
