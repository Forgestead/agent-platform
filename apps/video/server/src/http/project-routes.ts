import { fromPage } from '@forgestead/agent-core/http/access-control.ts';
import { contentDisposition } from '@forgestead/agent-core/http/download-name.ts';
import { ParamError, pathId } from '@forgestead/agent-core/http/params.ts';
import { serveStatic } from '@forgestead/agent-core/http/static.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { Hono } from 'hono';
import { z } from 'zod';

import { playlistName } from '../api/playlist.ts';
import { CHARS_PER_SECOND } from '../api/reading.ts';
import type { ProjectDetail, UploadResult } from '../api/types.ts';
import { rejectionText } from '../api/upload-text.ts';
import type { Services } from '../boot/services.ts';
import type { AssetRow } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import { PROJECT_FOLDERS, type ProjectPatch } from '../project/project-service.ts';
import { TransitionError } from '../stage/machine.ts';
import { planBlocked } from '../stage/stage-view.ts';
import { BRIEF_MAX_BYTES, EMPTY_FILE, MATERIAL_MAX_BYTES, megabytes, MULTIPART_MARGIN_BYTES } from '../upload/check.ts';
import { removeProjectWithVideos } from '../youtube/remove-video.ts';
import { playlistRenamed } from '../youtube/rename-playlist.ts';
import { checkContentLength, jsonBody } from './respond.ts';

// 분류 이름과 길이의 범위는 서비스가 본다(이유를 한국어로 돌려준다). 여기서는 모양만 본다
const SETTINGS = {
  category: z.string().nullable().optional(),
  targetSec: z.number().nullable().optional(),
  speechRate: z.number().nullable().optional(),
  voice: z.string().nullable().optional(),
  look: z.string().optional(),
  music: z.string().optional(),
  tags: z.array(z.string()).optional(),
};
// `topicId` 를 주면 그 주제 후보로 만든다
const CREATE = z.object({ name: z.string(), topicId: z.number().int().positive().optional(), ...SETTINGS });
const PATCH = z.object({ name: z.string().optional(), ...SETTINGS });
const BRIEF_TEXT = z.object({ name: z.string().default(''), text: z.string() });

/** 자료 요청의 본문 상한: 자료 최대 크기 + multipart 머리 몫(= Bun 본문 상한). 검사와 같은 상수에서 나온다. */
const MATERIAL_BODY_MAX_BYTES = MATERIAL_MAX_BYTES + MULTIPART_MARGIN_BYTES;
export const MATERIAL_TOO_LARGE = `자료는 파일 하나 ${megabytes(MATERIAL_MAX_BYTES)} 까지 올릴 수 있습니다. 여러 파일은 나눠 올리세요.`;
/** 설명은 파일 하나 1MB, 한 번에 열 개 남짓. */
const BRIEF_BODY_MAX_BYTES = BRIEF_MAX_BYTES * 10 + 64 * 1024;
const BRIEFS_TOO_LARGE = `설명은 한 번에 ${megabytes(BRIEF_MAX_BYTES * 10)} 까지 올릴 수 있습니다.`;

/** 프로젝트·자료·설명·파일 라우트. */
export function projectRoutes(s: Services): (app: Hono) => void {
  return (app) => {
    app.get('/api/projects', (c) => c.json(s.projects.list()));

    app.post('/api/projects', async (c) => {
      const { name, topicId, ...rest } = await jsonBody(c.req.raw, CREATE);
      const settings = rest as Omit<ProjectPatch, 'name'>;
      const row = topicId === undefined ? s.projects.create(name, settings) : s.topics.start(topicId, name, settings);
      // 나눈 영상 가운데 만들 것을 사람이 고른다
      s.projects.setLectureSettings(row.id, { approveTopics: true });
      return c.json(projectDetail(s, row.id), 201);
    });

    app.get('/api/projects/:id', (c) => c.json(projectDetail(s, pathId(c.req.param('id')))));

    app.patch('/api/projects/:id', async (c) => {
      const id = pathId(c.req.param('id'));
      // 준 칸만 고친다(이름, 분류, 목표 길이). 분류와 목표 길이는 null 로 지운다
      const patch = await jsonBody(c.req.raw, PATCH);
      if (Object.values(patch).every((v) => v === undefined)) {
        throw new ParamError('고칠 것이 없습니다. name, category, targetSec, speechRate, voice, look, music, tags 중 하나를 주세요.');
      }
      const old = s.projects.get(id);
      const before = old.speechRate;
      const after = s.projects.update(id, patch as ProjectPatch).speechRate;
      await playlistRenamed(s, id, playlistName(old));
      // 말하기 속도가 바뀌면 대본 판의 읽는 시간을 새 속도로 다시 잰다
      if (after !== before) {
        s.stages.retimeScripts(id, after ?? CHARS_PER_SECOND);
      }
      return c.json(projectDetail(s, id));
    });

    // `?youtube=1` 이면 업로드한 영상도 유튜브에서 내린다
    app.delete('/api/projects/:id', async (c) => {
      const id = pathId(c.req.param('id'));
      if (c.req.query('youtube') !== '1') {
        s.projects.remove(id);
        return c.json({ ok: true, hidden: 0 });
      }
      if (!fromPage(c.req.raw)) {
        throw new TransitionError('이 요청은 화면에서만 보낼 수 있습니다.');
      }
      return c.json({ ok: true, ...(await removeProjectWithVideos(s, id)) });
    });

    // 자료 올리기(multipart `file` 여러 개). 파일마다 검사해 받은 것과 거부한 것을 함께 돌려준다
    app.post('/api/projects/:id/materials', async (c) => {
      const id = pathId(c.req.param('id'));
      const group = groupParam(s, id, c.req.query('group'));
      checkContentLength(c.req.raw, MATERIAL_BODY_MAX_BYTES, MATERIAL_TOO_LARGE);
      return uploaded(c.json.bind(c), await upload(c.req.raw, (name, bytes) => s.assets.addMaterial(id, name, bytes, group), s));
    });

    // 설명 파일 올리기(.txt·.md)
    app.post('/api/projects/:id/briefs', async (c) => {
      const id = pathId(c.req.param('id'));
      const group = groupParam(s, id, c.req.query('group'));
      checkContentLength(c.req.raw, BRIEF_BODY_MAX_BYTES, BRIEFS_TOO_LARGE);
      return uploaded(c.json.bind(c), await upload(c.req.raw, (name, bytes) => s.assets.addBrief(id, name, bytes, group), s));
    });

    // 화면 편집기에서 새 설명 쓰기
    app.post('/api/projects/:id/briefs/text', async (c) => {
      const id = pathId(c.req.param('id'));
      s.projects.get(id);
      const { name, text } = await jsonBody(c.req.raw, BRIEF_TEXT);
      const row = s.assets.writeBrief(id, name, text);
      return c.json(s.assets.brief(row.id), 201);
    });

    // 프로젝트 폴더의 파일(자료 미리보기, 단계 문서). materials·briefs·outputs 안만, 링크로 밖을 가리키면 내주지 않는다
    app.get('/api/projects/:id/files/*', async (c) => {
      const id = pathId(c.req.param('id'));
      const prefix = `/api/projects/${id}/files/`;
      const rel = c.req.path.startsWith(prefix) ? c.req.path.slice(prefix.length) : '';
      const top = decodeSafe(rel).split('/')[0] ?? '';
      if (!(PROJECT_FOLDERS as readonly string[]).includes(top)) {
        throw new NotFoundError('찾을 수 없습니다.');
      }
      const res = await serveStatic(s.projects.dirOf(id), `/${rel}`, c.req.raw);
      if (res === null) {
        throw new NotFoundError('파일을 찾을 수 없습니다.');
      }
      res.headers.set('X-Content-Type-Options', 'nosniff');
      const name = decodeSafe(rel).split('/').at(-1) ?? 'file';
      const type = c.req.query('download') === '1' ? 'attachment' : 'inline';
      res.headers.set('Content-Disposition', contentDisposition(name, { type }));
      if (name.endsWith('.md') || name.endsWith('.txt')) {
        res.headers.set('Content-Type', `${name.endsWith('.md') ? 'text/markdown' : 'text/plain'}; charset=utf-8`);
      }
      return res;
    });
  };
}

/** `?group=` 의 묶음. 주지 않으면 null 이고, 다른 프로젝트의 묶음이면 404. */
function groupParam(s: Services, projectId: number, value: string | undefined): number | null {
  s.projects.get(projectId);
  if (value === undefined) {
    return null;
  }
  const group = s.groups.get(pathId(value, 'group'));
  if (group.projectId !== projectId) {
    throw new NotFoundError(`묶음을 찾을 수 없습니다(#${group.id}).`);
  }
  return group.id;
}

export function projectDetail(s: Services, id: number): ProjectDetail {
  const row = s.projects.get(id);
  return {
    project: s.projects.summary(row),
    materials: s.assets.list(id, 'MATERIAL').map((a) => s.assets.view(a)),
    briefs: s.assets.list(id, 'BRIEF').map((a) => s.assets.view(a)),
    planBlocked: planBlocked(s.stages, id),
  };
}

/** 하나라도 받았으면 200(거부한 것도 함께), 모두 거부했으면 400(이유를 `result` 에). */
function uploaded(json: (body: unknown, status: 200 | 400) => Response, result: UploadResult): Response {
  if (result.added.length > 0) {
    return json(result, 200);
  }
  const reasons = result.rejected.map(rejectionText).join('\n');
  return json({ ok: false, result: reasons, rejected: result.rejected }, 400);
}

/** 이름이 없는 파일 조각의 표시 이름. */
const NO_NAME = '(이름 없음)';

interface UploadedFile {
  /** 이름을 적지 않은 파일 조각에는 없다. */
  readonly name?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

async function upload(req: Request, add: (name: string, bytes: Uint8Array) => AssetRow, s: Services): Promise<UploadResult> {
  let form: Awaited<ReturnType<Request['formData']>>;
  try {
    form = await req.formData();
  } catch {
    throw new InputError('올린 파일을 읽지 못했습니다(multipart 본문이 아닙니다).');
  }
  // Bun 의 FormData 타입이 DOM·undici 두 정의 사이에서 갈려, 쓰는 것(이름·바이트)만 좁혀 본다
  const files = (form.getAll('file') as unknown[]).filter(
    (v): v is UploadedFile => typeof v === 'object' && v !== null && 'arrayBuffer' in v,
  );
  if (files.length === 0) {
    throw new InputError('올릴 파일이 없습니다.');
  }
  const added: AssetRow[] = [];
  const rejected: { file: string; reason: string }[] = [];
  for (const file of files) {
    if (typeof file.name !== 'string' || file.name === '') {
      rejected.push({ file: NO_NAME, reason: EMPTY_FILE });
      continue;
    }
    try {
      added.push(add(file.name, new Uint8Array(await file.arrayBuffer())));
    } catch (e) {
      if (!(e instanceof InputError)) {
        throw e;
      }
      rejected.push({ file: file.name, reason: e.message });
    }
  }
  return { added: added.map((a) => s.assets.view(a)), rejected };
}

function decodeSafe(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return '';
  }
}
