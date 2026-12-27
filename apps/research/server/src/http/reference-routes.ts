import { contentDisposition, safeFileStem } from '@forgestead/agent-core/http/download-name.ts';
import { pathId } from '@forgestead/agent-core/http/params.ts';
import { NotFoundError } from '@forgestead/agent-core/http/respond.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { Context, Hono } from 'hono';

import { CANDIDATE_STATES, type CandidateState } from '../api/research.ts';
import type {
  AcceptView,
  ClaimCheckView,
  ComparisonsView,
  ErrorBody,
  JobView,
  LiteratureRunView,
  ReferenceGitView,
  ReferenceTextView,
  ReferenceView,
} from '../api/views.ts';
import type { Services } from '../boot/services.ts';
import { liveClaims } from '../harness/governance.ts';
import { answerAsk, renameClaim } from '../project/claim-asks.ts';
import { buildClaimCheck } from '../project/claim-check.ts';
import { checkedComparison, evidenceOf } from '../record/evidence.ts';
import { renderBibEntries } from '../reference/bib.ts';
import { referenceGit } from '../reference/git-exclude.ts';
import { bool, jsonBody, text, texts } from './body.ts';
import { errorBody } from './respond.ts';
import { candidateView, comparisonView, jobView, referenceView } from './views.ts';

/** 「.bib 내려받기」가 주는 파일 이름(ASCII 만 받는 옛 브라우저용). 새 브라우저는 `filename*` 의 프로젝트 이름을 쓴다. */
const BIB_DOWNLOAD_NAME = 'references.bib';
/**
 * 내려받는 bib 의 이름: `<프로젝트 이름>.bib`(`safeFileStem`). 남는 것이 없으면 `references.bib`.
 */
function bibFileName(projectName: string): string {
  return `${safeFileStem(projectName, 'references')}.bib`;
}

/** 한 요청에 올릴 수 있는 PDF 수(화면은 한 파일씩 보낸다). */
const MAX_FILES = 20;

interface UploadResult {
  readonly added: readonly ReferenceView[];
  readonly jobs: readonly JobView[];
  readonly errors: readonly { readonly name: string; readonly error: string }[];
}

/** 참고 문헌(올리기, 주소로 추가, 폴더 훑기, 노트, 다시 분석, 지우기), 비교, 검색 후보. */
export function referenceRoutes(app: Hono, s: Services): void {
  app.get('/api/projects/:id/references', (c) => c.json(s.references.list(pathId(c.req.param('id'))).map(referenceView)));

  /** PDF 올리기(multipart, 칸 이름 `file`, 여럿 가능): 검사 -> `references/` 저장 -> 참고 문헌 -> 분석 접수. */
  app.post('/api/projects/:id/references', async (c) => {
    const id = pathId(c.req.param('id'));
    s.projects.requireFolder(id);
    const files = await uploadedFiles(c);
    const added: ReferenceView[] = [];
    const jobs: JobView[] = [];
    const errors: { name: string; error: string }[] = [];
    for (const file of files) {
      try {
        const ref = s.references.addPdf(id, file.name, new Uint8Array(await file.arrayBuffer()));
        added.push(referenceView(ref));
        jobs.push(jobView(s.jobs.analyze(ref)));
      } catch (e) {
        if (!(e instanceof InputError)) {
          throw e;
        }
        errors.push({ name: file.name, error: e.message });
      }
    }
    if (added.length === 0) {
      // 하나도 못 넣었으면 오류 응답 모양(`ok: false`, `result`)에 올리기 결과를 함께 싣는다(화면은 `errors` 를 보인다)
      const first = errors[0];
      const why = first === undefined ? '' : `: ${first.name} (${first.error})${errors.length > 1 ? ` 외 ${errors.length - 1}개` : ''}`;
      return c.json<ErrorBody & UploadResult>({ ...errorBody(`넣은 PDF가 없습니다${why}`), added, jobs, errors }, 400);
    }
    return c.json<UploadResult>({ added, jobs, errors }, 201);
  });

  /** 논문 파일의 git 제외 상태. 읽을 때마다 제외를 다시 맞춘다(여러 번 불러도 결과가 같다). */
  app.get('/api/projects/:id/references/git', (c) =>
    c.json<ReferenceGitView>(referenceGit(s.projects.requireFolder(pathId(c.req.param('id'))).root)),
  );

  /** 폴더 훑기: `references/` 에 직접 넣은 PDF 를 등록하고 분석을 접수한다. */
  app.post('/api/projects/:id/references/scan', (c) => {
    const id = pathId(c.req.param('id'));
    const rows = s.references.scanFolder(id);
    return c.json<UploadResult>({ added: rows.map(referenceView), jobs: rows.map((r) => jobView(s.jobs.analyze(r))), errors: [] });
  });

  /**
   * 참고 문헌 전부의 BibTeX 를 첨부 파일(`<프로젝트 이름>.bib`, 옛 브라우저는 `references.bib`)로 준다. 폴더의 bib 파일이 아니라 기록에서 바로 만든다
   * (사람이 관리하는 `references.bib` 가 있어 서버 것이 다른 이름이어도 같은 내용을 받는다). 서버 표식 줄은 넣지 않는다.
   */
  app.get('/api/projects/:id/bib', (c) => {
    const id = pathId(c.req.param('id'));
    const project = s.projects.get(id);
    return new Response(renderBibEntries(s.references.list(id)), {
      headers: {
        'Content-Type': 'application/x-bibtex; charset=utf-8',
        'Content-Disposition': contentDisposition(bibFileName(project.name), { ascii: BIB_DOWNLOAD_NAME }),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  app.get('/api/references/:id/note', (c) => c.json({ text: s.references.readNote(pathId(c.req.param('id'))) }));

  /** PDF 에서 뽑은 본문과, 이 문헌에서 기록한 인용문이 그 쪽에 있는지. */
  app.get('/api/references/:id/text', async (c) => {
    const ref = s.references.get(pathId(c.req.param('id')));
    const row = s.records.comparisons(ref.projectId).find((r) => r.referenceId === ref.id);
    const quotes = (row === undefined ? [] : evidenceOf(row)).map((e) => ({ ...e, referenceId: ref.id }));
    return c.json<ReferenceTextView>(await s.texts.view(ref.id, quotes));
  });

  app.get('/api/references/:id/text.md', async (c) => {
    const file = await s.texts.markdown(pathId(c.req.param('id')));
    if (file === null) {
      throw new NotFoundError('본문이 없는 문헌입니다.');
    }
    return new Response(file.text, {
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': contentDisposition(file.name, { ascii: 'paper.md' }),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  app.post('/api/references/:id/analyze', (c) => c.json(jobView(s.jobs.analyze(s.references.get(pathId(c.req.param('id'))))), 202));

  /** 링크만 있는 문헌에 PDF 를 붙이고(multipart, 칸 이름 `file`, 하나) 분석을 접수한다. */
  app.post('/api/references/:id/pdf', async (c) => {
    const id = pathId(c.req.param('id'));
    const [file, ...more] = await uploadedFiles(c);
    if (file === undefined || more.length > 0) {
      throw new InputError('PDF 하나만 올려 주세요.');
    }
    const ref = s.references.attachPdf(id, file.name, new Uint8Array(await file.arrayBuffer()));
    return c.json(jobView(s.jobs.analyze(ref)), 202);
  });

  /** 등록만 지운다(PDF 는 폴더에 남는다). 노트와 bib 는 다시 쓴다. */
  app.delete('/api/references/:id', (c) => {
    s.references.remove(pathId(c.req.param('id')));
    return c.json({ ok: true });
  });

  app.get('/api/projects/:id/comparisons', (c) => {
    const id = pathId(c.req.param('id'));
    const refs = new Map(s.references.list(id).map((r) => [r.id, r]));
    const project = s.projects.get(id);
    const rows = s.records.comparisons(id);
    const compared = new Set(rows.map((r) => r.referenceId));
    const items = rows
      .flatMap((row) => {
        const ref = refs.get(row.referenceId);
        return ref === undefined ? [] : [comparisonView(row, ref, checkedComparison(row, ref, project.root))];
      })
      .sort((a, b) => b.relevance - a.relevance || a.referenceKey.localeCompare(b.referenceKey));
    return c.json<ComparisonsView>({
      items,
      positioning: project.positioning,
      comparable: s.jobs.compareTargets(id, false).length,
      pending: s.jobs.compareTargets(id, true).length,
      toVerify: s.jobs.verifyTargets(id).length,
      axes: project.compareAxes ?? [],
      uncompared: [...refs.values()]
        .filter((r) => !compared.has(r.id))
        .map((r) => ({ id: r.id, title: r.title, year: r.year, status: r.status })),
    });
  });

  /** `onlyNew`: 아직 비교하지 않은 문헌만. */
  app.post('/api/projects/:id/jobs/compare', async (c) => {
    const id = pathId(c.req.param('id'));
    const body = await jsonBody(c);
    return c.json(jobView(s.jobs.compare(id, 'onlyNew' in body && bool(body, 'onlyNew'))), 202);
  });

  /** 아직 견주지 않은 판단의 원문 검증. 비교가 끝나면 저절로 돌고, 이것은 옛 기록이나 실패한 것을 다시 돌린다. */
  app.post('/api/projects/:id/jobs/verify', (c) => {
    const id = pathId(c.req.param('id'));
    const jobs = s.jobs.verify(id);
    if (jobs.length === 0 && s.jobs.verifying(id).length === 0) {
      throw new InputError('원문과 확인할 내용이 없습니다. 모두 확인했거나 PDF가 없는 문헌입니다.');
    }
    return c.json<JobView[]>(jobs.map(jobView), 202);
  });

  /** 「방향 점검」: 주장마다의 뒷받침, 어긋남, 겹침과 마지막 점검의 제안. */
  const claimCheck = async (id: number): Promise<ClaimCheckView> =>
    buildClaimCheck({
      project: s.projects.get(id),
      claims: liveClaims((await s.harness.governance(id)).charter),
      references: s.references.list(id),
      comparisons: s.records.comparisons(id),
    });
  app.get('/api/projects/:id/claim-check', async (c) => c.json(await claimCheck(pathId(c.req.param('id')))));
  /** 결정 화면에서 고르기. */
  app.post('/api/projects/:id/claim-check/asks/:askId', async (c) => {
    const id = pathId(c.req.param('id'));
    const choice = (await jsonBody(c))['choice'];
    if (typeof choice !== 'number') {
      throw new InputError('선택지를 골라 주세요.');
    }
    answerAsk({ projects: s.projects, decisions: s.decisions, say: (p, t) => void s.harness.say(p, t) }, id, c.req.param('askId'), choice);
    return c.json(await claimCheck(id));
  });
  app.put('/api/projects/:id/claim-check/names/:claim', async (c) => {
    const id = pathId(c.req.param('id'));
    const body = await jsonBody(c);
    renameClaim(s, id, c.req.param('claim'), text(body, 'name'), text(body, 'meaning'));
    return c.json(await claimCheck(id));
  });
  app.post('/api/projects/:id/jobs/claim-check', (c) => c.json(jobView(s.jobs.claimCheck(pathId(c.req.param('id')))), 202));

  /** 「선행연구 찾기」: 마지막 것의 진행(없으면 `run: null`), 시작, 중단. */
  app.get('/api/projects/:id/literature-run', (c) =>
    c.json<{ run: LiteratureRunView | null }>({ run: s.literature.view(pathId(c.req.param('id'))) }),
  );
  app.post('/api/projects/:id/literature-run', (c) =>
    c.json<{ run: LiteratureRunView | null }>({ run: s.literature.start(pathId(c.req.param('id'))) }, 202),
  );
  app.post('/api/projects/:id/literature-run/stop', (c) =>
    c.json<{ run: LiteratureRunView | null }>({ run: s.literature.stop(pathId(c.req.param('id'))) }),
  );

  app.post('/api/projects/:id/jobs/search', async (c) => {
    const id = pathId(c.req.param('id'));
    return c.json(jobView(s.jobs.search(id, texts(await jsonBody(c), 'keywords'))), 202);
  });

  app.get('/api/projects/:id/candidates', (c) => {
    const id = pathId(c.req.param('id'));
    const state = c.req.query('state');
    if (state !== undefined && !(CANDIDATE_STATES as readonly string[]).includes(state)) {
      throw new InputError(`상태는 ${CANDIDATE_STATES.join(', ')} 중 하나입니다.`);
    }
    return c.json(s.candidates.list(id, state as CandidateState | undefined).map(candidateView));
  });

  /** 「추가」: PDF 주소가 있으면 받아 분석까지, 없거나 못 받으면 링크만(이유와 함께). */
  app.post('/api/candidates/:id/accept', async (c) => {
    const result = await s.candidates.accept(pathId(c.req.param('id')));
    return c.json<AcceptView>({
      reference: referenceView(result.reference),
      linkOnly: result.linkOnly,
      reason: result.reason,
      analyzeError: result.analyzeError,
    });
  });

  /** 주소로 문헌 추가: arXiv 번호나 DOI 의 서지 정보를 찾아 「추가」와 같은 흐름(PDF 를 받아 분석, 못 받으면 링크만). */
  app.post('/api/projects/:id/references/by-address', async (c) => {
    const id = pathId(c.req.param('id'));
    const result = await s.candidates.addByAddress(id, text(await jsonBody(c), 'address'));
    return c.json<AcceptView>(
      {
        reference: referenceView(result.reference),
        linkOnly: result.linkOnly,
        reason: result.reason,
        analyzeError: result.analyzeError,
      },
      201,
    );
  });

  /** 내 메모: 빈 글이면 지운다. */
  app.put('/api/references/:id/memo', async (c) => {
    const id = pathId(c.req.param('id'));
    return c.json(referenceView(s.references.setMemo(id, text(await jsonBody(c), 'memo'))));
  });

  app.post('/api/candidates/:id/dismiss', (c) => {
    const id = pathId(c.req.param('id'));
    s.candidates.dismiss(id);
    return c.json(candidateView(s.candidates.get(id)));
  });
}

async function uploadedFiles(c: Context): Promise<File[]> {
  const type = (c.req.header('content-type') ?? '').toLowerCase();
  if (!type.startsWith('multipart/form-data')) {
    throw new InputError('PDF는 multipart/form-data의 file 칸으로 올려 주세요.');
  }
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    throw new InputError('올린 파일을 불러오지 못했습니다.');
  }
  const files = form.getAll('file').filter((v): v is File => typeof v !== 'string');
  if (files.length === 0) {
    throw new InputError('올린 PDF가 없습니다.');
  }
  if (files.length > MAX_FILES) {
    throw new InputError(`한 번에 ${MAX_FILES}개까지 올릴 수 있습니다.`);
  }
  return files;
}
