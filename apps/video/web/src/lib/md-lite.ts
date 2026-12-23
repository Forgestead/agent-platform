/**
 * 작은 마크다운 -> HTML(제목, 목록, 인용, 코드 블록, 표, 가로줄, 굵게, 기울임, `코드`, [글](주소), http(s) 주소 링크).
 * 노트, RESEARCH.md, 대화 답을 간단히 그린다. **모든 글은 먼저 이스케이프한다**: 넣는 태그는 이 함수가 만든 것뿐이고,
 * 링크는 `http://`·`https://` 로 시작하는 주소만이다. 결과는 `dangerouslySetInnerHTML` 로 넣는다(시험: test/md-lite.test.ts).
 */
const ESC: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function esc(s: string | null | undefined): string {
  return (s ?? '').replace(/[&<>"']/g, (c) => ESC[c] ?? c);
}

const link = (href: string, label: string) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;

/** 한 줄 안의 꾸밈. 코드 조각 안은 그대로 둔다. */
export function inline(s: string): string {
  const parts = s.split(/(`[^`]+`)/g);
  return parts
    .map((part) => {
      if (part.length > 1 && part.startsWith('`') && part.endsWith('`')) {
        return `<code>${esc(part.slice(1, -1))}</code>`;
      }
      return esc(part)
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, href: string) => link(href, label))
        .replace(/(^|[^"=>])(https?:\/\/[^\s<)]+)/g, (_m, pre: string, href: string) => `${pre}${link(href, href)}`)
        .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
        .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1<i>$2</i>');
    })
    .join('');
}

const cells = (l: string) =>
  l
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());

export function mdLite(src: string): string {
  // HTML 주석(서버가 만든 노트 머리의 안내 등)은 보이지 않는다
  const lines = String(src)
    .replace(/\r/g, '')
    .replace(/<!--[\s\S]*?-->\n?/g, '')
    .split('\n');
  let out = '';
  let code = false;
  let list: 'ul' | 'ol' | null = null;
  let tbl = false;
  let quote = false;
  const closeList = () => {
    if (list !== null) {
      out += `</${list}>`;
      list = null;
    }
  };
  const closeTbl = () => {
    if (tbl) {
      out += '</tbody></table>';
      tbl = false;
    }
  };
  const closeQuote = () => {
    if (quote) {
      out += '</blockquote>';
      quote = false;
    }
  };
  for (const raw of lines) {
    if (raw.trimStart().startsWith('```')) {
      closeList();
      closeTbl();
      closeQuote();
      code = !code;
      out += code ? '<pre><code>' : '</code></pre>';
      continue;
    }
    if (code) {
      out += `${esc(raw)}\n`;
      continue;
    }
    const l = raw.trimEnd();
    let m: RegExpExecArray | null;
    if (/^\s*\|.*\|\s*$/.test(l)) {
      closeList();
      closeQuote();
      if (/^\s*\|[\s:|-]+\|\s*$/.test(l)) {
        continue; // 머리글 아래 구분선
      }
      if (!tbl) {
        tbl = true;
        out += `<table><thead><tr>${cells(l)
          .map((c) => `<th>${inline(c)}</th>`)
          .join('')}</tr></thead><tbody>`;
      } else {
        out += `<tr>${cells(l)
          .map((c) => `<td>${inline(c)}</td>`)
          .join('')}</tr>`;
      }
      continue;
    }
    closeTbl();
    if ((m = /^\s*>\s?(.*)$/.exec(l)) !== null) {
      closeList();
      if (!quote) {
        out += '<blockquote>';
        quote = true;
      }
      out += `<p>${inline(m[1] ?? '')}</p>`;
      continue;
    }
    closeQuote();
    if ((m = /^(#{1,6})\s+(.*)$/.exec(l)) !== null) {
      closeList();
      const lv = Math.min(4, (m[1]?.length ?? 1) + 1);
      out += `<h${lv}>${inline(m[2] ?? '')}</h${lv}>`;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) {
      closeList();
      out += '<hr>';
    } else if ((m = /^\s*[-*+•]\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(l)) !== null) {
      if (list !== 'ul') {
        closeList();
        out += '<ul>';
        list = 'ul';
      }
      const box = m[1] === undefined ? '' : m[1] === ' ' ? '☐ ' : '☑ ';
      out += `<li>${box}${inline(m[2] ?? '')}</li>`;
    } else if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(l)) !== null) {
      if (list !== 'ol') {
        closeList();
        out += '<ol>';
        list = 'ol';
      }
      out += `<li>${inline(m[1] ?? '')}</li>`;
    } else if (l.trim() === '') {
      closeList();
    } else {
      closeList();
      out += `<p>${inline(l)}</p>`;
    }
  }
  closeList();
  closeTbl();
  closeQuote();
  if (code) {
    out += '</code></pre>';
  }
  return out;
}

/** 글이 길어 접어 둘 만한가(줄 수나 글자 수). */
export function isLong(text: string, maxLines = 10, maxChars = 700): boolean {
  return text.length > maxChars || text.split('\n').length > maxLines;
}
