import type { StageScene } from '../../stage/data.ts';
import type { LookName, MusicName } from '../api/looks.ts';
import type { EpisodeVisual } from '../api/visual.ts';
import { assetUrl, FONT_WEIGHTS, fontAsset, KATEX_CSS } from './assets.ts';
import { arrowsSvg, elementHtml, escapeHtml, inline } from './element-html.ts';
import { stageRuntime } from './page-runtime.ts';
import { stageScript } from './stage-bundle.ts';
import {
  BACKGROUND,
  CELL_PX,
  CODE_FONT_CELLS,
  frameOf,
  HEIGHT,
  INK,
  INK_DIM,
  ITEM_FONT_CELLS,
  type Palette,
  paletteOf,
  PANEL,
  toneVar,
  WIDTH,
} from './theme.ts';
import type { Timeline } from './timeline.ts';
import { stageScene } from './world-data.ts';

/**
 * 영상 한 편의 장면 쪽(HTML 한 장). 모든 장면이 한 쪽에 있고, `window.__seek(t)` 가 시각 t 의 장면만 보인다.
 * 글꼴(Pretendard)과 수식(KaTeX)은 `assets.ts` 가 주는 파일을 `file://` 로 읽으므로 쪽도 파일로 써서 연다(`frames.ts`).
 */

/** 제목 화면에 적는 것. */
export interface CoverInfo {
  readonly title: string;
  /** 위 작은 줄(예: 과목 이름과 주차). */
  readonly series: string | null;
  /** 편 표시(예: 3편 중 1편). */
  readonly part: string | null;
  /** 시리즈의 색과 음악. 없으면 처음 것. */
  readonly look?: LookName | null;
  readonly music?: MusicName | null;
  /** 세로 영상(쇼츠). 3D 장면만 넣을 수 있다. */
  readonly tall?: boolean;
}

function colorVars(p: Palette): string {
  const tones = Object.entries(p.tones).map(([tone, color]) => `--c-${tone}:${color}`);
  return `:root{--bg:${p.background};--panel:${p.panel};${tones.join(';')}}`;
}

function fontFaces(): string {
  return Object.entries(FONT_WEIGHTS)
    .map(
      ([name, weight]) =>
        `@font-face{font-family:Pretendard;font-weight:${weight};src:url("${assetUrl(fontAsset(name))}") format("woff2")}`,
    )
    .join('\n');
}

const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;background:${BACKGROUND}}
body{font-family:Pretendard,'Apple SD Gothic Neo','Noto Sans KR',sans-serif;color:${INK};-webkit-font-smoothing:antialiased;word-break:keep-all;overflow-wrap:anywhere}
section.scene{position:absolute;inset:0;background:${BACKGROUND};display:none}
section.scene::before{content:'';position:absolute;inset:0;background:radial-gradient(1200px 700px at 85% -10%,color-mix(in srgb,${toneVar('blue')} 10%,transparent),transparent 60%),radial-gradient(900px 600px at -10% 110%,color-mix(in srgb,${toneVar('purple')} 8%,transparent),transparent 60%)}
header.heading{position:absolute;left:${CELL_PX * 0.5}px;top:${CELL_PX * 0.28}px;right:${CELL_PX * 0.5}px;height:${CELL_PX * 0.6}px;display:flex;align-items:center;gap:20px;font-size:${CELL_PX * 0.4}px;font-weight:700}
header.heading::before{content:'';width:10px;height:${CELL_PX * 0.42}px;border-radius:5px;background:${toneVar('blue')}}
.el{position:absolute;opacity:0;transform:translateY(calc(var(--enter,0)*24px))}
.fit{width:100%;max-height:100%;overflow:hidden}
.t-title{font-weight:800;line-height:1.25}
.t-heading{font-weight:700;line-height:1.3}
.t-body{line-height:1.45}
.t-caption{line-height:1.45;color:${INK_DIM}}
.t-note{line-height:1.45;color:${INK_DIM};font-style:italic}
.el b{color:#fde68a;font-weight:700}
.el code{font-family:'JetBrains Mono',Menlo,Consolas,monospace;background:rgba(148,163,184,.18);padding:0 .25em;border-radius:6px;font-size:.92em}
.k-bullets ul{list-style:none;font-size:${CELL_PX * ITEM_FONT_CELLS}px;line-height:1.45;display:flex;flex-direction:column;gap:.35em}
.k-bullets li{position:relative;padding-left:1.1em;transform:translateY(calc(var(--enter,0)*16px));border-radius:10px;background:rgba(253,224,71,calc(var(--f,0)*.14))}
.k-bullets li::before{content:'';position:absolute;left:.15em;top:.55em;width:.42em;height:.42em;border-radius:50%;background:${toneVar('blue')}}
.box{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:10px 14px;border:3px solid var(--tone);background:color-mix(in srgb,var(--tone) 14%,${PANEL});border-radius:18px;box-shadow:0 0 calc(var(--f,0)*36px) color-mix(in srgb,var(--tone) 80%,transparent);transform:scale(calc(1 + var(--f,0)*.05))}
.box .fit{font-size:${CELL_PX * ITEM_FONT_CELLS}px}
.box .label{font-weight:700;line-height:1.25}
.box .sub{font-size:.74em;color:${INK_DIM};margin-top:.25em;line-height:1.3}
.s-rect{border-radius:6px}
.s-circle{border-radius:50%}
.s-cylinder{border-radius:50%/14%}
.gcell{position:absolute;display:flex;align-items:center;justify-content:center;border:2px solid ${BACKGROUND};background:color-mix(in srgb,var(--tone,#475569) 32%,${PANEL});font-size:${CELL_PX * 0.27}px;font-weight:600;transform:translateY(calc(var(--enter,0)*14px)) scale(calc(1 + var(--f,0)*.08));box-shadow:inset 0 0 0 calc(var(--f,0)*4px) #fde047;border-radius:8px;z-index:calc(1 + var(--f,0))}
.glabel{position:absolute;display:flex;align-items:center;justify-content:center;font-size:${CELL_PX * 0.24}px;color:${INK_DIM};font-weight:600}
.glabel.row{justify-content:flex-end;padding-right:14px}
.k-table table{width:100%;height:100%;border-collapse:collapse;font-size:${CELL_PX * 0.28}px;table-layout:fixed}
.k-table th{background:color-mix(in srgb,${toneVar('blue')} 22%,transparent);font-weight:700;padding:6px 10px;text-align:left}
.k-table td{padding:6px 10px;border-top:1px solid rgba(148,163,184,.25);background:rgba(253,224,71,calc(var(--f,0)*.16))}
.k-table tr{transform:translateY(calc(var(--enter,0)*12px))}
.formula{display:flex;align-items:center;justify-content:center;height:100%;font-size:${CELL_PX * 0.46}px}
.formula .katex-display{margin:0}
.k-code pre{font-family:'JetBrains Mono',Menlo,Consolas,monospace;font-size:${CELL_PX * CODE_FONT_CELLS}px;line-height:1.5;background:#0b1220;border:1px solid rgba(148,163,184,.25);border-radius:14px;padding:18px 22px;height:100%;white-space:pre-wrap}
.k-chart .axis{stroke:${INK_DIM};stroke-width:2}
.k-chart .tick{fill:${INK_DIM};font-size:${CELL_PX * 0.22}px;font-family:inherit}
.k-chart g{transform:translateY(calc(var(--enter,0)*20px))}
svg.arrows{position:absolute;inset:0;width:${WIDTH}px;height:${HEIGHT}px;pointer-events:none;overflow:visible}
.arrow{opacity:0}
.arrow path{fill:none;stroke:var(--tone);stroke-width:5;stroke-dasharray:1;stroke-dashoffset:1;stroke-linecap:round}
.arrow path.dashed{stroke-width:4}
.arrow text{fill:${INK};font-size:${CELL_PX * 0.24}px;font-family:inherit;font-weight:600;paint-order:stroke;stroke:${BACKGROUND};stroke-width:8px}
.world{position:absolute;inset:0;width:${WIDTH}px;height:${HEIGHT}px;display:block}
section.over{background:linear-gradient(90deg,rgba(3,5,12,.88),rgba(3,5,12,.45) 70%,rgba(3,5,12,.2))}
section.over::before{display:none}
.cover{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 ${CELL_PX * 1.4}px}
.cover .series{font-size:${CELL_PX * 0.32}px;color:${toneVar('blue')};font-weight:700;letter-spacing:.04em}
.cover h1{font-size:${CELL_PX * 0.9}px;font-weight:800;line-height:1.2;margin-top:24px;max-width:${CELL_PX * 13}px}
.cover .part{font-size:${CELL_PX * 0.3}px;color:${INK_DIM};margin-top:30px}
.cover .bar{width:${CELL_PX * 1.6}px;height:10px;border-radius:5px;background:linear-gradient(90deg,${toneVar('blue')},${toneVar('purple')});margin-top:40px}
`;

const TALL_CSS = `html,body,.world{width:${HEIGHT}px;height:${WIDTH}px}`;

/** 썸네일 바탕을 찍는 쪽: 3D 장면 위에 제목을 얹는다. */
export interface PosterPage {
  readonly from: number;
  /** 제목 화면 대신 얹을 것(`thumbnail.ts` 의 문구). */
  readonly html?: string;
}

export function coverHtml(cover: CoverInfo, end: number, over: PosterPage | null = null): string {
  return (
    `<section class="scene${over === null ? '' : ' over'}" data-scene="__cover" data-start="${over?.from ?? 0}" data-end="${end}"><div class="cover">` +
    (cover.series === null ? '' : `<div class="series">${escapeHtml(cover.series)}</div>`) +
    `<h1>${inline(cover.title)}</h1><div class="bar"></div>` +
    (cover.part === null ? '' : `<div class="part">${escapeHtml(cover.part)}</div>`) +
    '</div></section>'
  );
}

export function buildPage(visual: EpisodeVisual, timeline: Timeline, cover: CoverInfo, poster: PosterPage | null = null): string {
  const cues: Record<string, Record<string, { a: number; d: number | null; f: (readonly [number, number])[] }>> = {};
  const worlds: Record<string, StageScene> = {};
  const palette = paletteOf(cover.look);
  const { width, height } = frameOf(cover.tall);
  const sections = visual.scenes.map((scene, i) => {
    const time = timeline.scenes[i]!;
    if (scene.world != null) {
      // 썸네일 바탕에는 제목만 적는다
      worlds[scene.id] = stageScene(scene, scene.world, time, poster === null, palette, cover.tall === true || poster?.html !== undefined);
      return (
        `<section class="scene" data-scene="${scene.id}" data-start="${time.start}" data-end="${time.end}">` +
        `<canvas class="world" width="${width}" height="${height}"></canvas></section>`
      );
    }
    cues[scene.id] = Object.fromEntries(
      [...time.cues.entries()].map(([ref, c]) => [ref, { a: c.appear, d: c.disappear, f: [...c.focus] }]),
    );
    return (
      `<section class="scene" data-scene="${scene.id}" data-start="${time.start}" data-end="${time.end}">` +
      (scene.heading === null ? '' : `<header class="heading">${inline(scene.heading)}</header>`) +
      scene.elements.map(elementHtml).join('') +
      arrowsSvg(scene) +
      '</section>'
    );
  });
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<link rel="stylesheet" href="${assetUrl(KATEX_CSS)}">
<style>${fontFaces()}\n${colorVars(palette)}\n${CSS}${cover.tall === true ? TALL_CSS : ''}</style></head><body>
${poster === null ? coverHtml(cover, timeline.cover.end) : ''}
${sections.join('\n')}
${poster === null ? '' : (poster.html ?? coverHtml(cover, timeline.total + 1, poster))}
${cover.tall === true ? '<script>window.__TALL=true</script>' : ''}${Object.keys(worlds).length === 0 ? '' : stageScript(worlds)}
<script>window.__CUES=${JSON.stringify(cues)};(${stageRuntime.toString()})();</script>
</body></html>`;
}
