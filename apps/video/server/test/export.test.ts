import { afterEach, describe, expect, test } from 'bun:test';

import type { Scene, ScenesData } from '../src/api/stage-data.ts';
import { attachmentDisposition, csvCell, exportFile, exportFormat, safeFileName, scenesCsv, scriptText } from '../src/stage/export.ts';
import { stageMarkdown } from '../src/stage/markdown.ts';
import { timeScript } from '../src/stage/reading-time.ts';
import { samplePlan, tinyPdf } from './support/fixtures.ts';
import { type Harness, harness } from './support/harness.ts';
import { client } from './support/http.ts';

const BOM = '\uFEFF';

const script = timeScript([
  { id: 'intro', name: '도입', seconds: 15, narration: '안녕하세요.\n오늘은 설치를 해 봅니다.', onScreenText: '제목' },
  { id: 'body', name: '본론', seconds: 45, narration: '  본론입니다.  ', onScreenText: '' },
]);

function scene(no: number, seconds: number, over: Partial<Scene> = {}): Scene {
  return { no, seconds, visual: '화면', narration: '말', sources: [], shot: 'SHOOT', note: '', sectionId: null, ...over };
}

function scenesOf(...list: Scene[]): ScenesData {
  return { scenes: list, totalSec: list.reduce((sum, s) => sum + s.seconds, 0) };
}

const assets = new Map([[1, '기획서.pdf']]);

/** 따옴표 안의 줄바꿈과 쉼표를 지키며 CSV 를 줄과 칸으로 나눈다(시험용 읽기). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else {
      cell += ch;
    }
  }
  return rows;
}

describe('CSV 칸', () => {
  test('숫자와 보통 글은 그대로', () => {
    expect(csvCell(12)).toBe('12');
    expect(csvCell(7.5)).toBe('7.5');
    expect(csvCell('로고 화면')).toBe('로고 화면');
    expect(csvCell('')).toBe('');
  });

  test('쉼표, 따옴표, 줄바꿈이 있으면 따옴표로 감싸고 안의 따옴표는 두 번 쓴다', () => {
    expect(csvCell('가, 나')).toBe('"가, 나"');
    expect(csvCell('그는 "안녕"이라 했다')).toBe('"그는 ""안녕""이라 했다"');
    expect(csvCell('첫 줄\n둘째 줄')).toBe('"첫 줄\n둘째 줄"');
    expect(csvCell(' 앞 공백')).toBe('" 앞 공백"');
  });

  test('=, +, -, @, 탭, CR 로 시작하는 칸은 수식으로 읽히지 않게 앞에 작은따옴표를 붙인다', () => {
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('+82 10')).toBe("'+82 10");
    expect(csvCell('-5초 줄이기')).toBe("'-5초 줄이기");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('\t=1+1')).toBe("'\t=1+1");
    expect(csvCell('\r=1+1')).toBe('"\'\r=1+1"');
    // 막은 칸에 쉼표와 따옴표가 있으면 감싸기도 함께
    expect(csvCell('=HYPERLINK("http://x","눌러")')).toBe('"\'=HYPERLINK(""http://x"",""눌러"")"');
    // 가운데에 있는 글자는 막지 않는다
    expect(csvCell('1+1=2')).toBe('1+1=2');
  });

  test('앞 공백 뒤, 줄바꿈 뒤, 전각 ＝＋－＠ 도 첫 공백이 아닌 글자로 보고 막는다', () => {
    // 앞에 ' 가 붙으면 더는 공백으로 시작하지 않아 감쌀 까닭이 없다
    expect(csvCell(' =1+1')).toBe("' =1+1");
    expect(csvCell('\u3000=1+1')).toBe("'\u3000=1+1");
    expect(csvCell('\u200B=1+1')).toBe("'\u200B=1+1");
    expect(csvCell('\uFEFF@SUM(A1)')).toBe("'\uFEFF@SUM(A1)");
    expect(csvCell('\n=1+1')).toBe('"\'\n=1+1"');
    expect(csvCell('\n첫 줄이 빈 글')).toBe('"\'\n첫 줄이 빈 글"');
    expect(csvCell('＝1+1')).toBe("'＝1+1");
    expect(csvCell('＋82')).toBe("'＋82");
    expect(csvCell('－5')).toBe("'－5");
    expect(csvCell('＠SUM(A1)')).toBe("'＠SUM(A1)");
    // 공백 뒤의 보통 글은 막지 않는다(앞뒤 공백이라 감싸기만)
    expect(csvCell('  화면')).toBe('"  화면"');
  });
});

describe('장면표 CSV', () => {
  test('BOM, 머리 줄, 장면마다 시작과 끝(h:mm:ss 와 초), 구성 이름, 자료, CRLF', () => {
    const csv = scenesCsv(
      scenesOf(
        scene(1, 7.5, { shot: 'GRAPHIC', sectionId: 'intro', visual: '로고, 제목', note: '로고 2초' }),
        scene(2, 45.5, {
          shot: 'SCREEN',
          sectionId: 'intro',
          sources: [
            { assetId: 1, page: 2 },
            { assetId: 9, page: null },
          ],
        }),
        scene(3, 3600, { sectionId: 'gone', narration: '첫 줄\n"둘째" 줄' }),
      ),
      script,
      assets,
    );
    expect(csv.startsWith(BOM)).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
    const rows = parseCsv(csv.slice(1));
    expect(rows).toEqual([
      ['번호', '시작', '끝', '시작(초)', '끝(초)', '초', '종류', '구성', '화면', '내레이션', '자료', '메모'],
      ['1', '0:00:00', '0:00:07.5', '0', '7.5', '7.5', '그래픽·자막', '도입', '로고, 제목', '말', '', '로고 2초'],
      ['2', '0:00:07.5', '0:00:53', '7.5', '53', '45.5', '화면 녹화', '도입', '화면', '말', '기획서.pdf p.2, 자료 #9', ''],
      // 대본에 없는 구성은 id 를 적는다
      ['3', '0:00:53', '1:00:53', '53', '3653', '3600', '촬영', 'gone', '화면', '첫 줄\n"둘째" 줄', '', ''],
    ]);
  });

  test('시작과 끝 칸은 늘 시:분:초다(스프레드시트가 「0:53」을 53분으로 읽지 않게)', () => {
    const rows = parseCsv(scenesCsv(scenesOf(scene(1, 238.5), scene(2, 7.25), scene(3, 7.25)), script, assets).slice(1));
    expect(rows.slice(1).map((r) => [r[1], r[2], r[3], r[4]])).toEqual([
      ['0:00:00', '0:03:58.5', '0', '238.5'],
      ['0:03:58.5', '0:04:05.8', '238.5', '245.75'],
      ['0:04:05.8', '0:04:13', '245.75', '253'],
    ]);
  });

  test('PPTX 자료는 화면처럼 「슬라이드 N」으로 적는다', () => {
    const csv = scenesCsv(
      scenesOf(
        scene(1, 5, {
          sources: [
            { assetId: 4, page: 3 },
            { assetId: 1, page: 1 },
            { assetId: 4, page: null },
          ],
        }),
      ),
      script,
      new Map([
        [1, '기획서.pdf'],
        [4, '발표.PPTX'],
      ]),
    );
    expect(parseCsv(csv.slice(1))[1]![10]).toBe('발표.PPTX 슬라이드 3, 기획서.pdf p.1, 발표.PPTX');
  });

  test('글 칸의 수식은 막고, 대본이 없으면 구성 id 를 적는다', () => {
    const csv = scenesCsv(scenesOf(scene(1, 5, { visual: '=cmd|x', narration: '@a', note: '-메모', sectionId: 'intro' })), null, new Map());
    const [, row] = parseCsv(csv.slice(1));
    expect(row).toEqual(['1', '0:00:00', '0:00:05', '0', '5', '5', '촬영', 'intro', "'=cmd|x", "'@a", '', "'-메모"]);
  });

  test('장면이 없어도 머리 줄은 있다', () => {
    expect(scenesCsv(scenesOf(), script, assets)).toBe(`${BOM}번호,시작,끝,시작(초),끝(초),초,종류,구성,화면,내레이션,자료,메모\r\n`);
  });
});

describe('낭독 글', () => {
  test('구성마다 번호와 제목, 그 아래 내레이션만(화면 글, 초, 읽는 시간 없음)', () => {
    expect(scriptText(script)).toBe(
      ['1. 도입', '', '안녕하세요.', '오늘은 설치를 해 봅니다.', '', '2. 본론', '', '본론입니다.', ''].join('\n'),
    );
  });

  test('내레이션이 빈 구성은 비었다고 적는다', () => {
    const empty = timeScript([{ id: 'a', name: '화면만', seconds: 5, narration: ' ', onScreenText: '' }]);
    expect(scriptText(empty)).toBe('1. 화면만\n\n(내레이션 없음)\n');
  });
});

describe('내보낼 파일', () => {
  const input = { projectName: '신제품: 소개/3분', version: 2, assets, script } as const;

  test('형식은 csv, txt, md 뿐이다', () => {
    expect(exportFormat('csv')).toBe('csv');
    expect(() => exportFormat('xlsx')).toThrow('내보내기 형식이 아닙니다');
    expect(() => exportFormat(undefined)).toThrow('내보내기 형식이 아닙니다');
  });

  test('장면표는 장면 단계만, 낭독 글은 대본 단계만', () => {
    const scenes = scenesOf(scene(1, 5));
    const csv = exportFile('csv', { ...input, stage: 'SCENES', data: scenes });
    expect(csv).toMatchObject({
      name: '신제품_ 소개_3분 장면 2판.csv',
      asciiName: 'scenes.v2.csv',
      contentType: 'text/csv; charset=utf-8',
    });
    const txt = exportFile('txt', { ...input, stage: 'SCRIPT', data: script });
    expect(txt).toMatchObject({
      name: '신제품_ 소개_3분 대본 2판 낭독.txt',
      asciiName: 'script.v2.txt',
      contentType: 'text/plain; charset=utf-8',
    });
    expect(() => exportFile('csv', { ...input, stage: 'SCRIPT', data: script })).toThrow('장면 단계에서만');
    expect(() => exportFile('txt', { ...input, stage: 'SCENES', data: scenes })).toThrow('대본 단계에서만');
  });

  test('md 는 모든 단계에서 폴더의 단계 문서와 같은 글이다', () => {
    const plan = { ...samplePlan(1), madeWith: { category: 'TALK', targetSec: 60 } } as const;
    const md = exportFile('md', { ...input, stage: 'PLAN', data: plan });
    expect(md).toMatchObject({
      name: '신제품_ 소개_3분 기획 2판.md',
      asciiName: 'plan.v2.md',
      contentType: 'text/markdown; charset=utf-8',
    });
    expect(md.body).toBe(stageMarkdown('PLAN', 2, plan, assets, { withSettings: true }));
    expect(md.body).toContain('만들 때 설정');
    expect(exportFile('md', { ...input, stage: 'SCRIPT', data: script }).body).toContain('# 대본 2판');
  });

  test('파일 이름에 쓸 수 없는 글자는 _ 로, 빈 이름은 「영상」으로', () => {
    expect(safeFileName('a\\b/c:d*e?f"g<h>i|j')).toBe('a_b_c_d_e_f_g_h_i_j');
    expect(safeFileName('  여러   칸\n줄  ')).toBe('여러 칸 줄');
    expect(safeFileName('끝에 점...')).toBe('끝에 점');
    expect(safeFileName(' . ')).toBe('영상');
    // 글 방향을 바꾸는 글자(RLO 등)는 확장자를 숨기는 데 쓰일 수 있어 _ 로
    const rlo = String.fromCharCode(0x202e);
    const isolate = String.fromCharCode(0x2066);
    expect(safeFileName(`발표${rlo}vsc.exe${isolate}끝`)).toBe('발표_vsc.exe_끝');
  });

  test('내려받는 파일 이름은 UTF-8 200바이트 안이고, 글자 중간에서 자르지 않는다', () => {
    const bytes = (s: string) => new TextEncoder().encode(s).length;
    // 이름 상한(80자) 한글이면 「… 장면 2판.csv」가 256바이트였다(리눅스 파일 이름 상한 255바이트를 넘는다)
    const korean = exportFile('csv', { ...input, projectName: '가'.repeat(80), stage: 'SCENES', data: scenesOf(scene(1, 5)) }).name;
    expect(bytes(korean)).toBeLessThanOrEqual(200);
    expect(korean).toBe(`${'가'.repeat(61)} 장면 2판.csv`);
    const txt = exportFile('txt', { ...input, projectName: '가'.repeat(80), stage: 'SCRIPT', data: script }).name;
    expect(bytes(txt)).toBeLessThanOrEqual(200);
    expect(txt.endsWith(' 대본 2판 낭독.txt')).toBe(true);
    // 4바이트 글자(그림 문자)와 결합 글자도 반쪽이 남지 않는다
    const emoji = String.fromCodePoint(0x1f3ac);
    const name = exportFile('md', { ...input, projectName: `a${emoji.repeat(60)}`, stage: 'PLAN', data: samplePlan(1) }).name;
    expect(bytes(name)).toBeLessThanOrEqual(200);
    expect(Buffer.from(name, 'utf8').toString('utf8')).toBe(name);
    expect(name).toMatch(/^a(\p{Extended_Pictographic})+ 기획 2판\.md$/u);
    // q + 결합 악센트는 합친 글자가 없어 NFC 뒤에도 두 글자다
    const combined = `q${String.fromCharCode(0x301)}`;
    const accents = exportFile('md', { ...input, projectName: combined.repeat(70), stage: 'PLAN', data: samplePlan(1) }).name;
    expect(bytes(accents)).toBeLessThanOrEqual(200);
    expect(accents.startsWith(combined)).toBe(true);
    expect(accents.split(' ')[0]!.length % 2).toBe(0);
    // 짧은 이름은 그대로
    expect(exportFile('md', { ...input, stage: 'PLAN', data: samplePlan(1) }).name).toBe('신제품_ 소개_3분 기획 2판.md');
  });

  test('첨부 머리: ASCII 이름과 한글 이름(filename*)', () => {
    const value = attachmentDisposition({ name: "신제품 (1)'s 장면 1판.csv", asciiName: 'scenes.v1.csv' });
    expect(value).toStartWith('attachment; filename="scenes.v1.csv"; filename*=UTF-8\'\'');
    const encoded = value.slice(value.indexOf("''") + 2);
    expect(encoded).toMatch(/^[A-Za-z0-9%._~!#$&+^`|-]+$/);
    expect(decodeURIComponent(encoded)).toBe("신제품 (1)'s 장면 1판.csv");
  });
});

describe('내보내기 API', () => {
  let h: Harness;

  afterEach(async () => {
    await h.close();
  });

  /** 기획 승인 -> 대본 승인 -> 장면 1판까지 간 프로젝트. */
  function throughScenes() {
    const p = h.projects.create('신제품 소개');
    const a = h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
    h.assets.saveNotes(a.id, { summary: '요약', keyPoints: ['핵심'], usefulSpots: [] });
    h.jobs.finish(a.jobId!, 'DONE');
    h.assets.finishFromJob(h.jobs.find(a.jobId!)!);
    const finish = () => {
      for (const job of h.jobs.list({ scope: String(p.id), statuses: ['QUEUED', 'RUNNING'] })) {
        h.jobs.finish(job.id, 'DONE');
      }
    };
    const planJob = h.stages.run(p.id, 'PLAN');
    const plan = h.stages.save(p.id, 'PLAN', planJob.id, samplePlan(a.id));
    finish();
    const scriptJob = h.stages.approve(p.id, 'PLAN', plan.id).next!;
    const scriptRow = h.stages.save(p.id, 'SCRIPT', scriptJob.id, script);
    finish();
    const scenesJob = h.stages.approve(p.id, 'SCRIPT', scriptRow.id).next!;
    const scenesRow = h.stages.save(
      p.id,
      'SCENES',
      scenesJob.id,
      scenesOf(
        scene(1, 15, { sectionId: 'intro', sources: [{ assetId: a.id, page: 1 }] }),
        scene(2, 45, { sectionId: 'body', note: '=1+1' }),
      ),
    );
    finish();
    return { projectId: p.id, plan, script: scriptRow, scenes: scenesRow };
  }

  test('장면표 CSV, 낭독 글, 단계 문서를 첨부로 내려 준다(한글 파일 이름은 filename*)', async () => {
    h = harness();
    const c = client(h);
    const { projectId, plan, script: s, scenes } = throughScenes();
    const csv = await c.get(`/api/projects/${projectId}/stages/scenes/versions/${scenes.id}/export?format=csv`);
    expect(csv.status).toBe(200);
    expect(csv.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(csv.headers.get('x-content-type-options')).toBe('nosniff');
    const disposition = csv.headers.get('content-disposition')!;
    expect(disposition).toStartWith('attachment; filename="scenes.v1.csv"; filename*=UTF-8\'\'');
    expect(decodeURIComponent(disposition.slice(disposition.indexOf("''") + 2))).toBe('신제품 소개 장면 1판.csv');
    const bytes = new Uint8Array(await csv.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const rows = parseCsv(new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes).slice(1));
    expect(rows.slice(1)).toEqual([
      ['1', '0:00:00', '0:00:15', '0', '15', '15', '촬영', '도입', '화면', '말', 'a.pdf p.1', ''],
      ['2', '0:00:15', '0:01:00', '15', '60', '45', '촬영', '본론', '화면', '말', '', "'=1+1"],
    ]);

    const txt = await c.get(`/api/projects/${projectId}/stages/script/versions/${s.id}/export?format=txt`);
    expect(txt.status).toBe(200);
    expect(txt.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await txt.text()).toBe(scriptText(script));

    const md = await c.get(`/api/projects/${projectId}/stages/plan/versions/${plan.id}/export?format=md`);
    expect(md.status).toBe(200);
    expect(md.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(md.headers.get('content-disposition')).toContain('filename="plan.v1.md"');
    expect(await md.text()).toContain('# 기획 1판: 영상 기획');
  });

  test('없는 프로젝트, 없는 판, 다른 단계나 다른 프로젝트의 판은 404', async () => {
    h = harness();
    const c = client(h);
    const { projectId, plan, scenes } = throughScenes();
    const other = h.projects.create('다른 프로젝트');
    const status = async (path: string) => (await c.get(path)).status;
    expect(await status(`/api/projects/999/stages/scenes/versions/${scenes.id}/export?format=csv`)).toBe(404);
    expect(await status(`/api/projects/${projectId}/stages/scenes/versions/999/export?format=csv`)).toBe(404);
    // 기획 판을 장면 주소로
    expect(await status(`/api/projects/${projectId}/stages/scenes/versions/${plan.id}/export?format=md`)).toBe(404);
    // 다른 프로젝트 주소로
    expect(await status(`/api/projects/${other.id}/stages/scenes/versions/${scenes.id}/export?format=csv`)).toBe(404);
  });

  test('모르는 형식, 형식 없음, 그 단계에 없는 형식, 잘못된 단계와 판 번호는 400(이유를 돌려준다)', async () => {
    h = harness();
    const c = client(h);
    const { projectId, plan, scenes } = throughScenes();
    const fail = async (path: string) => {
      const res = await c.get(path);
      return [res.status, ((await res.json()) as { result: string }).result] as const;
    };
    expect(await fail(`/api/projects/${projectId}/stages/scenes/versions/${scenes.id}/export?format=xlsx`)).toEqual([
      400,
      '내보내기 형식이 아닙니다: xlsx (csv, txt, md)',
    ]);
    expect((await fail(`/api/projects/${projectId}/stages/scenes/versions/${scenes.id}/export`))[0]).toBe(400);
    expect(await fail(`/api/projects/${projectId}/stages/plan/versions/${plan.id}/export?format=csv`)).toEqual([
      400,
      '장면표(CSV)는 장면 단계에서만 내보냅니다.',
    ]);
    expect(await fail(`/api/projects/${projectId}/stages/scenes/versions/${scenes.id}/export?format=txt`)).toEqual([
      400,
      '낭독 글(txt)은 대본 단계에서만 내보냅니다.',
    ]);
    expect((await fail(`/api/projects/${projectId}/stages/intro/versions/${scenes.id}/export?format=md`))[0]).toBe(400);
    expect((await fail(`/api/projects/${projectId}/stages/scenes/versions/abc/export?format=md`))[0]).toBe(400);
  });
});
