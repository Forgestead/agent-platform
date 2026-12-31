/**
 * 장면 쪽(브라우저)에서 도는 코드. `page.ts` 가 `toString()` 으로 쪽에 싣는다. 그래서 이 함수는 바깥의 아무것도
 * 가져오지 않고, 쪽에 실린 `window.__CUES`(장면 id -> 참조 -> 시각)만 읽는다.
 *
 * `window.__seek(t)` 는 시각 t(초)의 모습을 그린다. 같은 t 면 언제나 같은 모습이다(시계, 난수를 쓰지 않는다).
 * `window.__fit(장면 id)` 는 글꼴이 실린 뒤 한 번 불러, 모든 장면의 자리에 넘치는 글을 줄이고 그 장면에서 그래도 넘치는
 * 요소 id 를 돌려준다. 숨긴 장면은 크기가 0 이라 재는 동안만 보인다.
 *
 * 서버 타입 검사에는 DOM 타입이 없어서(Bun 타입과 부딪친다) 쓰는 만큼만 아래에 좁게 적는다.
 */

interface CueData {
  readonly a: number;
  readonly d: number | null;
  readonly f: readonly (readonly [number, number])[];
}

interface Style {
  opacity: string;
  display: string;
  fontSize: string;
  strokeDashoffset: string;
  strokeDasharray: string;
  setProperty(name: string, value: string): void;
}

interface Node {
  readonly style: Style;
  readonly dataset: Record<string, string | undefined>;
  readonly classList: { contains(name: string): boolean };
  readonly scrollHeight: number;
  readonly scrollWidth: number;
  readonly clientHeight: number;
  readonly clientWidth: number;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  querySelector(selector: string): Node | null;
  querySelectorAll(selector: string): ArrayLike<Node>;
  closest(selector: string): Node | null;
  getTotalLength(): number;
}

interface Page {
  __CUES: Record<string, Record<string, CueData>>;
  __seek: (t: number) => void;
  __fit: (sceneId: string | null) => string[];
  /** 3D 장면의 그리개(`stage/main.ts`). 3D 장면이 있는 쪽에만 있다. */
  __stage?: { readonly ready: Promise<void>; draw(id: string, t: number, canvas: Node): void };
  document: { querySelectorAll(selector: string): ArrayLike<Node> };
  getComputedStyle(node: Node): { fontSize: string };
}

export function stageRuntime(): void {
  const w = globalThis as unknown as Page;
  const IN = 0.45;
  const OUT = 0.35;
  const FOCUS = 0.25;
  const DRAW = 0.6;
  const FADE = 0.4;
  const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const ease = (v: number) => {
    const c = clamp(v);
    return c * c * (3 - 2 * c);
  };

  const nodes = Array.from(w.document.querySelectorAll('section.scene')).map((section) => ({
    section,
    start: Number(section.dataset['start']),
    end: Number(section.dataset['end']),
    id: section.dataset['scene'] ?? '',
    canvas: section.querySelector('canvas.world'),
    cues: w.__CUES[section.dataset['scene'] ?? ''] ?? {},
    items: Array.from(section.querySelectorAll('[data-cues]')).map((el) => {
      const path = el.classList.contains('arrow') ? el.querySelector('path') : null;
      // `pathLength=1` 이라 대시 길이도 1 기준이다. 화소로 14 긋고 12 띄우게 실제 길이로 나눈다
      const length = path === null ? 1 : path.getTotalLength() || 1;
      return {
        el,
        refs: (el.getAttribute('data-cues') ?? '').split(','),
        path,
        marker: path?.getAttribute('marker-end') ?? '',
        dashed: path?.classList.contains('dashed') ?? false,
        dash: `${14 / length} ${12 / length}`,
      };
    }),
  }));

  w.__seek = (t: number) => {
    for (const scene of nodes) {
      // 다음 장면이 위에서 나타나는 동안(FADE) 앞 장면을 밑에 남겨 둔다
      const visible = t >= scene.start && t < scene.end + FADE;
      scene.section.style.display = visible ? 'block' : 'none';
      if (!visible) {
        continue;
      }
      // 제목 화면 없이 시작하는 첫 장면은 빈 화면에서 나타나지 않는다
      scene.section.style.opacity = scene.start === 0 ? '1' : String(ease((t - scene.start) / FADE));
      if (scene.canvas !== null) {
        w.__stage!.draw(scene.id, t, scene.canvas);
      }
      for (const item of scene.items) {
        let appear = 1;
        let enter = 1;
        let focus = 0;
        let appearAt = -Infinity;
        for (const ref of item.refs) {
          const cue = scene.cues[ref];
          if (cue === undefined) {
            continue;
          }
          const e = ease((t - cue.a) / IN);
          const out = cue.d === null ? 1 : 1 - ease((t - cue.d) / OUT);
          appear *= e * out;
          enter = Math.min(enter, e);
          appearAt = Math.max(appearAt, cue.a);
          for (const [fs, fe] of cue.f) {
            focus = Math.max(focus, Math.min(ease((t - fs) / FOCUS), 1 - ease((t - fe) / FOCUS)));
          }
        }
        item.el.style.opacity = String(appear);
        item.el.style.setProperty('--enter', String(1 - enter));
        item.el.style.setProperty('--f', String(focus));
        if (item.path !== null) {
          // 선을 0->1 로 긋고, 다 그은 뒤에 머리를 달고 점선이면 점선으로 바꾼다
          const draw = clamp((t - appearAt) / DRAW);
          const done = draw >= 1;
          item.path.style.strokeDashoffset = done ? '0' : String(1 - draw);
          item.path.style.strokeDasharray = done ? (item.dashed ? item.dash : 'none') : '1';
          if (done) {
            item.path.setAttribute('marker-end', item.marker);
          } else {
            item.path.removeAttribute('marker-end');
          }
        }
      }
    }
  };

  w.__fit = (sceneId) => {
    const over: string[] = [];
    nodes.forEach((n) => (n.section.style.display = 'block'));
    for (const box of Array.from(w.document.querySelectorAll('.fit'))) {
      const host = box.closest('.el');
      if (host === null) {
        continue;
      }
      let size = parseFloat(w.getComputedStyle(box).fontSize);
      const min = size * 0.6;
      const fits = () => box.scrollHeight <= host.clientHeight + 1 && box.scrollWidth <= host.clientWidth + 1;
      while (!fits() && size > min) {
        size *= 0.94;
        box.style.fontSize = `${size}px`;
      }
      if (!fits() && host.closest('section.scene')?.dataset['scene'] === sceneId) {
        over.push(host.dataset['id'] ?? '?');
      }
    }
    nodes.forEach((n) => (n.section.style.display = 'none'));
    return over;
  };
}
