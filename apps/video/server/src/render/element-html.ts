import katex from 'katex';

import type { ChartElement, GridElement, VisualElement, VisualScene } from '../api/visual.ts';
import { edgePoint, gridBody, refRect } from './geometry.ts';
import { CELL_PX, FONT_CELLS, TONE_COLORS } from './theme.ts';

/**
 * 요소 하나를 장면 쪽의 HTML 로 바꾼다. 나타남, 강조를 받는 마디에는 `data-cues`(자기와 부모 참조, 쉼표)를 단다.
 * 장면 쪽 실행 코드(`page-runtime.ts`)가 그 참조들의 시각으로 투명도와 강조를 정한다.
 */

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** `**굵게**`, `` `코드` `` 와 줄바꿈만 꾸밈으로 바꾼다(나머지는 글자 그대로). */
export function inline(s: string): string {
  return escapeHtml(s)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/\n/g, '<br>');
}

const px = (cells: number) => `${Math.round(cells * CELL_PX * 100) / 100}px`;
const cues = (...refs: string[]) => `data-cues="${refs.map(escapeHtml).join(',')}"`;

function placed(el: Exclude<VisualElement, { kind: 'arrow' }>, inner: string, extra = ''): string {
  const [x, y] = el.at;
  const [w, h] = el.size;
  return (
    `<div class="el k-${el.kind}${extra}" ${cues(el.id)} data-id="${el.id}" ` +
    `style="left:${px(x)};top:${px(y)};width:${px(w)};height:${px(h)}">${inner}</div>`
  );
}

export function elementHtml(el: VisualElement): string {
  switch (el.kind) {
    case 'text':
      return placed(
        el,
        `<div class="fit t-${el.style}" style="font-size:${px(FONT_CELLS[el.style])};text-align:${el.align}">${inline(el.text)}</div>`,
      );
    case 'bullets':
      return placed(
        el,
        `<ul class="fit">${el.items.map((item, i) => `<li ${cues(el.id, `${el.id}.${i + 1}`)}>${inline(item)}</li>`).join('')}</ul>`,
      );
    case 'box':
      return placed(
        el,
        `<div class="box s-${el.shape}" style="--tone:${TONE_COLORS[el.tone]}"><div class="fit"><div class="label">${inline(el.label)}</div>` +
          (el.sub === null ? '' : `<div class="sub">${inline(el.sub)}</div>`) +
          '</div></div>',
        ' focusable',
      );
    case 'grid':
      return placed(el, gridHtml(el));
    case 'table':
      return placed(
        el,
        `<table><thead><tr>${el.header.map((h) => `<th>${inline(h)}</th>`).join('')}</tr></thead><tbody>` +
          el.rows
            .map((r, i) => `<tr ${cues(el.id, `${el.id}.r${i + 1}`)}>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`)
            .join('') +
          '</tbody></table>',
      );
    case 'formula':
      return placed(el, `<div class="fit formula">${katex.renderToString(el.tex, { displayMode: true, throwOnError: false })}</div>`);
    case 'chart':
      return placed(el, chartSvg(el));
    case 'code':
      return placed(el, `<pre class="fit">${escapeHtml(el.code)}</pre>`);
    case 'arrow':
      return '';
  }
}

function gridHtml(el: GridElement): string {
  const body = gridBody(el);
  const left = (body.x - el.at[0]) * CELL_PX;
  const top = (body.y - el.at[1]) * CELL_PX;
  const cols = el.rows[0]?.length ?? 1;
  const cw = (body.w * CELL_PX) / cols;
  const ch = (body.h * CELL_PX) / el.rows.length;
  const out: string[] = [];
  el.colLabels?.forEach((label, c) => {
    out.push(
      `<div class="glabel" ${cues(el.id, `${el.id}.c${c + 1}`)} style="left:${left + cw * c}px;top:0;width:${cw}px;height:${top}px">${inline(label)}</div>`,
    );
  });
  el.rowLabels?.forEach((label, r) => {
    out.push(
      `<div class="glabel row" ${cues(el.id, `${el.id}.r${r + 1}`)} style="left:0;top:${top + ch * r}px;width:${left}px;height:${ch}px">${inline(label)}</div>`,
    );
  });
  el.rows.forEach((row, r) => {
    row.forEach((cell, c) => {
      const tone = el.tones?.[r]?.[c] ?? null;
      const refs = [el.id, `${el.id}.r${r + 1}`, `${el.id}.c${c + 1}`, `${el.id}.r${r + 1}c${c + 1}`];
      out.push(
        `<div class="gcell focusable" ${cues(...refs)} style="left:${left + cw * c}px;top:${top + ch * r}px;width:${cw}px;height:${ch}px;` +
          `${tone === null ? '' : `--tone:${TONE_COLORS[tone]}`}"><span>${inline(cell)}</span></div>`,
      );
    });
  });
  return out.join('');
}

function chartSvg(el: ChartElement): string {
  const W = el.size[0] * CELL_PX;
  const H = el.size[1] * CELL_PX;
  const pad = { l: 70, r: 20, t: el.series.length > 1 ? 70 : 20, b: 50 };
  const values = el.series.flatMap((s) => s.values);
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - (v - min) / span);
  const n = el.labels.length;
  const slot = (W - pad.l - pad.r) / n;
  const parts: string[] = [];
  parts.push(`<line class="axis" x1="${pad.l}" y1="${y(0)}" x2="${W - pad.r}" y2="${y(0)}"/>`);
  for (const v of [min, max]) {
    if (v !== 0) {
      parts.push(`<text class="tick" x="${pad.l - 10}" y="${y(v) + 8}" text-anchor="end">${fmt(v)}${escapeHtml(el.unit ?? '')}</text>`);
    }
  }
  el.labels.forEach((label, i) => {
    parts.push(`<text class="tick" x="${pad.l + slot * (i + 0.5)}" y="${H - 14}" text-anchor="middle">${escapeHtml(label)}</text>`);
  });
  const bw = (slot * 0.7) / el.series.length;
  el.series.forEach((s, k) => {
    const color = TONE_COLORS[s.tone];
    const g: string[] = [];
    if (el.chart === 'bar') {
      s.values.forEach((v, i) => {
        const x = pad.l + slot * i + slot * 0.15 + bw * k;
        const top = Math.min(y(v), y(0));
        g.push(`<rect x="${x}" y="${top}" width="${bw * 0.9}" height="${Math.abs(y(v) - y(0))}" rx="4" fill="${color}"/>`);
      });
    } else {
      const pts = s.values.map((v, i) => `${pad.l + slot * (i + 0.5)},${y(v)}`);
      g.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="5"/>`);
      pts.forEach((p) => {
        const [cx, cy] = p.split(',');
        g.push(`<circle cx="${cx}" cy="${cy}" r="7" fill="${color}"/>`);
      });
    }
    parts.push(`<g ${cues(el.id, `${el.id}.s${k + 1}`)}>${g.join('')}</g>`);
  });
  if (el.series.length > 1) {
    // 범례는 그림 위 한 줄(막대와 겹치지 않게)
    let x = pad.l;
    el.series.forEach((s, k) => {
      parts.push(
        `<g ${cues(el.id, `${el.id}.s${k + 1}`)}><rect x="${x}" y="8" width="20" height="20" rx="4" fill="${TONE_COLORS[s.tone]}"/>` +
          `<text class="tick" x="${x + 30}" y="26">${escapeHtml(s.name)}</text></g>`,
      );
      x += 60 + s.name.length * 26;
    });
  }
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join('')}</svg>`;
}

function fmt(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/** 장면의 화살표들(한 SVG). 선은 `pathLength=1` 로 그려 나타날 때 실행 코드가 0->1 로 긋는다. */
export function arrowsSvg(scene: VisualScene): string {
  const out: string[] = [];
  for (const el of scene.elements) {
    if (el.kind !== 'arrow') {
      continue;
    }
    const a = refRect(scene, el.from);
    const b = refRect(scene, el.to);
    if (a === null || b === null) {
      continue;
    }
    const p = edgePoint(a, b);
    const q = edgePoint(b, a, 0.14);
    const color = TONE_COLORS[el.tone];
    const [x1, y1, x2, y2] = [p.x, p.y, q.x, q.y].map((v) => Math.round(v * CELL_PX * 10) / 10);
    out.push(
      `<g class="arrow" ${cues(el.id)} style="--tone:${color}">` +
        `<path d="M${x1} ${y1} L${x2} ${y2}" pathLength="1" ${el.dashed ? 'class="dashed"' : ''} marker-end="url(#head-${scene.id}-${el.tone})"/>` +
        (el.label === null
          ? ''
          : `<text x="${(x1! + x2!) / 2}" y="${(y1! + y2!) / 2 - 14}" text-anchor="middle">${escapeHtml(el.label)}</text>`) +
        '</g>',
    );
  }
  // 쪽에 장면이 둘 실리므로 장면마다 이름을 달리한다. 같으면 숨은 장면의 것을 가리켜 머리가 그려지지 않는다
  const markers = Object.entries(TONE_COLORS)
    .map(
      ([tone, color]) =>
        `<marker id="head-${scene.id}-${tone}" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${color}"/></marker>`,
    )
    .join('');
  return `<svg class="arrows" viewBox="0 0 1920 1080"><defs>${markers}</defs>${out.join('')}</svg>`;
}
