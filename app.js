(() => {
  let BUNDLE = null;
  let CHAPTERS = [];
  let activeView = 'catalog'; // catalog | reader | workbench
  let catalogFilter = 'all';  // all | part1 | part2 | synthesis
  let activeChapterIdx = 0;
  let activeWbTab = 'barbell'; // barbell | flywheel | kg | playbook | quiz | glossary
  let activePersonaIdx = 0;
  let activeQuizSub = 'mcq';
  let selectedKgNode = null;
  let quizAnswers = {};
  let simHoverMonth = 12;
  let glossaryQuery = '';

  const CHECK_STORAGE_KEY = 'zm2027_checklist_v2';
  let checklistState = {};
  try { checklistState = JSON.parse(localStorage.getItem(CHECK_STORAGE_KEY) || '{}'); } catch { checklistState = {}; }

  const barbellState = { guess: '线性交付', s: 3, d: 3, H: 2400, h: 360, M: 6000, l: 6, p: 2, a: 2 };
  const simState = { A: { Q: 80, L: 3.0, R: 75, B: 50 }, B: { Q: 40, L: 3.0, R: 75, B: 50 } };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function tsToSec(ts) {
    const clean = String(ts || '').replace(/[\[\]]/g, '').trim();
    const parts = clean.split(':').map(Number);
    if (parts.some(Number.isNaN)) return 0;
    return parts.length === 2 ? parts[0] * 60 + parts[1] : parts[0] * 3600 + parts[1] * 60 + parts[2];
  }

  function tsBtn(ts, jumpTs = null) {
    if (!ts) return '';
    const clean = String(ts).replace(/[\[\]]/g, '').trim();
    const m = String(jumpTs || clean).match(/\d{2}:\d{2}(?::\d{2})?/);
    const first = m ? m[0] : clean;
    return `<button type="button" class="ts-link" data-ts="${esc(first)}" title="点击溯源逐字稿原文"><span class="ts-icon" aria-hidden="true">⏱</span>${esc(clean)}</button>`;
  }

  /* ========= Pre-normalization & Timestamp Linkification ========= */
  function normalizeNewlines(str) {
    return String(str ?? '')
      .replace(/\r\n/g, '\n')
      // Convert escaped literal \n in JSON fields (e.g. A07/A17) while preserving LaTeX commands like \neq
      .replace(/\\n(?![a-zA-Z])/g, '\n');
  }

  function normalizeTimestamps(str) {
    return String(str ?? '')
      // Separate adjacent backticked timestamps like `[57:30]``[58:48]`
      .replace(/`(\[?\d{2}:\d{2}(?::\d{2})?\]?)``(\[?\d{2}:\d{2}(?::\d{2})?\]?)`/g, '$1 $2')
      // Unwrap any backtick span containing strictly timestamp(s) and range/list punctuation
      .replace(/`(\s*\[?\d{2}:(?:\d{2}(?::\d{2})?|\.\.\.)\]?(?:\s*[-–—~、，,\s]\s*\[?\d{2}:(?:\d{2}(?::\d{2})?|\.\.\.)\]?)*\s*)`/g, (_, inner) => {
        return inner.trim().replace(/\[?(\d{2}:\d{2}(?::\d{2})?)\]?/g, '[$1]');
      });
  }

  function linkifyTimestamps(html) {
    return String(html ?? '')
      // Two bracketed timestamps forming a range: [01:09:22]-[01:12:37] or [09:19]–[10:35]
      .replace(/\[(\d{2}:\d{2}(?::\d{2})?)\]\s*[-–—~]\s*\[(\d{2}:\d{2}(?::\d{2})?)\]/g,
        (_, t1, t2) => tsBtn(`${t1}–${t2}`, t1))
      // Partial-ellipsis range like [24:...]–[25:19]
      .replace(/\[(\d{2}:\.\.\.)\]\s*[-–—~]\s*\[(\d{2}:\d{2}(?::\d{2})?)\]/g,
        (_, t1, t2) => tsBtn(`${t1}–${t2}`, t2))
      // Single bracketed range like [01:09:22-01:12:37]
      .replace(/\[(\d{2}:\d{2}(?::\d{2})?)\s*[-–—~]\s*(\d{2}:\d{2}(?::\d{2})?)\]/g,
        (_, t1, t2) => tsBtn(`${t1}–${t2}`, t1))
      // Single bracketed timestamp [57:30] or [01:00:06]
      .replace(/\[(\d{2}:\d{2}(?::\d{2})?)\]/g,
        (_, ts) => tsBtn(ts, ts));
  }

  /* ========= Inline & Full Markdown Renderers ========= */
  function renderInlineMarkdown(str) {
    if (str === null || str === undefined) return '';
    let s = normalizeTimestamps(normalizeNewlines(str));
    const slots = [];
    const hold = (html) => {
      const idx = slots.length;
      slots.push(html);
      return `\x00SLOT${idx}\x00`;
    };

    // 1. Protect inline code spans before escaping/formatting
    s = s.replace(/`([^`\n]+)`/g, (_, code) => hold(`<code>${esc(code)}</code>`));
    // 2. Protect inline LaTeX math spans ($...$) so * or _ inside formulas never becomes italic
    s = s.replace(/\$(?!\s)([^$\n]+?)(?<!\s)\$/g, (m) => hold(esc(m)));
    // 3. Escape raw HTML
    s = esc(s);
    // 4. External HTTP(S) markdown links (protect href, format label)
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label, url) => {
      const fmtLabel = label
        .replace(/\*\*((?:(?!\*\*).)+?)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[^*])\*(?!\s|\*)([^*\n]+?)(?<!\s)\*(?!\*)/g, '$1<em>$2</em>');
      return hold(`<a href="${url}" target="_blank" rel="noopener noreferrer">${fmtLabel}</a>`);
    });
    // 5. Sanitize local file:// or relative .md/.txt/.json/.pdf links cleanly
    s = s.replace(/\[([^\]]+)\]\((?:file:\/\/|\.\.?\/|\/|[^)\s]+\.(?:md|txt|json|pdf)(?:#[^)\s]*)?)[^)]*\)/gi, '<strong>$1</strong>');
    s = s.replace(/file:\/\/[^\s<)"'）】]+/gi, (m) => {
      const base = m.split('/').pop() || '';
      return base ? `<code>${base}</code>` : '';
    });
    // 6. Bold **...** (handles inner single * like **杭州南瓜（可可*）** and code slots)
    s = s.replace(/\*\*((?:(?!\*\*).)+?)\*\*/g, '<strong>$1</strong>');
    // 7. Italic *...* (only genuine emphasis with non-whitespace inner boundaries)
    s = s.replace(/(^|[^*])\*(?!\s|\*)([^*\n]+?)(?<!\s)\*(?!\*)/g, '$1<em>$2</em>');
    // 8. Convert explicit <br> / <br/>
    s = s.replace(/&lt;br\s*\/?&gt;/gi, '<br/>');
    // 9. Linkify clickable timestamps
    s = linkifyTimestamps(s);
    // 10. Restore protected slots
    s = s.replace(/\x00SLOT(\d+)\x00/g, (_, i) => slots[Number(i)]);
    return s;
  }

  function stripMarkdown(str) {
    return normalizeTimestamps(normalizeNewlines(str))
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/\*\*((?:(?!\*\*).)+?)\*\*/g, '$1')
      .replace(/(^|[^*])\*(?!\s|\*)([^*\n]+?)(?<!\s)\*(?!\*)/g, '$1$2')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isTableRow(ln) {
    return /^\s*\|.+\|\s*$/.test(ln);
  }

  function isTableSep(ln) {
    return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(ln);
  }

  function parseTableRow(r) {
    return r.trim()
      .replace(/^\||\|$/g, '')
      .replace(/\\\|/g, '\x00PIPE\x00')
      .split('|')
      .map(c => c.replace(/\x00PIPE\x00/g, '|').trim());
  }

  function renderMarkdown(md) {
    if (!md) return '';
    const lines = normalizeNewlines(md).split('\n');
    const out = [];
    let inCode = false, codeLang = '', codeBuf = [];
    let inTable = false, tableRows = [];
    let inList = null;
    let bqBuf = [];

    const flushList = () => {
      if (inList) {
        out.push(inList === 'ol' ? '</ol>' : '</ul>');
        inList = null;
      }
    };

    const flushBq = () => {
      if (!bqBuf.length) return;
      let alertLabel = '';
      let alertCls = '';
      const cleaned = [];
      for (const raw of bqBuf) {
        const am = raw.trim().match(/^\[!(NOTE|IMPORTANT|TIP|WARNING|CAUTION)\]\s*(.*)$/i);
        if (am) {
          const map = {
            NOTE: ['提示', ''],
            IMPORTANT: ['重点', 'warn'],
            TIP: ['建议', 'ok'],
            WARNING: ['注意', 'warn'],
            CAUTION: ['警示', 'danger']
          };
          const [lbl, cls] = map[am[1].toUpperCase()] || ['提示', ''];
          alertLabel = lbl;
          alertCls = cls;
          if (am[2].trim()) cleaned.push(am[2].trim());
        } else if (raw.trim()) {
          cleaned.push(raw.trim());
        }
      }
      if (cleaned.length) {
        const inner = cleaned.map(l => `<p>${renderInlineMarkdown(l)}</p>`).join('');
        const prefix = alertLabel ? `<div class="bq-alert-label">${alertLabel}</div>` : '';
        out.push(`<blockquote class="${alertCls}">${prefix}${inner}</blockquote>`);
      }
      bqBuf = [];
    };

    const flushTable = () => {
      if (!inTable) return;
      if (tableRows.length >= 2 && isTableSep(tableRows[1])) {
        const headers = parseTableRow(tableRows[0]);
        const alignCells = parseTableRow(tableRows[1]).map(cell => {
          if (/^:-+:$/.test(cell)) return 'center';
          if (/^-+:$/.test(cell)) return 'right';
          return 'left';
        });
        const bodyRows = tableRows.slice(2).map(parseTableRow);
        const thHtml = headers.map((h, i) => {
          const al = alignCells[i] && alignCells[i] !== 'left' ? ` style="text-align:${alignCells[i]};"` : '';
          return `<th${al}>${renderInlineMarkdown(h)}</th>`;
        }).join('');
        const tbHtml = bodyRows.map(r =>
          `<tr>${headers.map((_, i) => {
            const al = alignCells[i] && alignCells[i] !== 'left' ? ` style="text-align:${alignCells[i]};"` : '';
            return `<td${al}>${renderInlineMarkdown(r[i] ?? '')}</td>`;
          }).join('')}</tr>`
        ).join('');
        out.push(`<div class="table-wrap"><table><thead><tr>${thHtml}</tr></thead><tbody>${tbHtml}</tbody></table></div>`);
      } else {
        tableRows.forEach(r => out.push(`<p>${renderInlineMarkdown(r)}</p>`));
      }
      tableRows = [];
      inTable = false;
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      if (trimmed.startsWith('```')) {
        flushList(); flushTable(); flushBq();
        if (!inCode) {
          inCode = true;
          codeLang = trimmed.slice(3).trim().toLowerCase();
          codeBuf = [];
        } else {
          const rawCode = codeBuf.join('\n');
          if (codeLang === 'mermaid') {
            out.push(`<div class="mermaid-wrap"><div class="mermaid" data-mermaid-src="${esc(rawCode)}">${esc(rawCode)}</div></div>`);
          } else {
            out.push(`<pre><code>${esc(rawCode)}</code></pre>`);
          }
          inCode = false; codeLang = ''; codeBuf = [];
        }
        continue;
      }
      if (inCode) { codeBuf.push(line); continue; }

      if (trimmed.startsWith('>')) {
        flushList(); flushTable();
        bqBuf.push(line.replace(/^\s*>\s?/, ''));
        continue;
      } else {
        flushBq();
      }

      if (trimmed === '<details>') { flushList(); flushTable(); out.push('<details>'); continue; }
      if (trimmed === '</details>') { flushList(); flushTable(); out.push('</details>'); continue; }
      const sumM = trimmed.match(/^<summary>(.*)<\/summary>$/);
      if (sumM) { flushList(); flushTable(); out.push(`<summary>${renderInlineMarkdown(sumM[1])}</summary>`); continue; }

      // Tables (works even when preceded directly by text with no blank line)
      if (inTable) {
        if (isTableRow(line)) {
          tableRows.push(trimmed);
          continue;
        } else {
          flushTable();
        }
      } else if (isTableRow(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        flushList();
        inTable = true;
        tableRows.push(trimmed);
        continue;
      }

      if (!trimmed) { flushList(); continue; }
      if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { flushList(); out.push('<hr/>'); continue; }

      const hm = line.match(/^\s*(#{1,4})\s+(.+)$/);
      if (hm) {
        flushList();
        out.push(`<h${hm[1].length}>${renderInlineMarkdown(hm[2])}</h${hm[1].length}>`);
        continue;
      }

      const ulm = line.match(/^(\s*)[-*+]\s+(.+)$/);
      if (ulm) {
        if (inList !== 'ul') { flushList(); out.push('<ul>'); inList = 'ul'; }
        const subCls = ulm[1].length >= 2 ? ' class="sub-li"' : '';
        out.push(`<li${subCls}>${renderInlineMarkdown(ulm[2])}</li>`);
        continue;
      }

      const olm = line.match(/^(\s*)\d+\.\s+(.+)$/);
      if (olm) {
        if (inList !== 'ol') { flushList(); out.push('<ol>'); inList = 'ol'; }
        const subCls = olm[1].length >= 2 ? ' class="sub-li"' : '';
        out.push(`<li${subCls}>${renderInlineMarkdown(olm[2])}</li>`);
        continue;
      }

      flushList();
      out.push(`<p>${renderInlineMarkdown(line)}</p>`);
    }

    flushList(); flushTable(); flushBq();
    if (inCode && codeBuf.length) {
      out.push(`<pre><code>${esc(codeBuf.join('\n'))}</code></pre>`);
    }
    return out.join('\n');
  }

  function renderRichOrInline(str) {
    const norm = normalizeNewlines(str).trim();
    if (!norm) return '';
    if (norm.includes('\n') || /^\s*([-*+]|\d+\.)\s+/.test(norm)) {
      return `<div class="md-rich">${renderMarkdown(norm)}</div>`;
    }
    return renderInlineMarkdown(norm);
  }

  function renderMermaidDiagrams(forceReset = false) {
    if (!window.mermaid) return;
    try {
      const themeAttr = document.documentElement.getAttribute('data-theme');
      const mTheme = themeAttr === 'dark' ? 'dark' : themeAttr === 'sepia' ? 'base' : 'neutral';
      const nodes = $$('#view-reader .mermaid, #wbBody .mermaid');
      if (!nodes.length) return;
      if (forceReset) {
        nodes.forEach(el => {
          const src = el.getAttribute('data-mermaid-src');
          if (src) {
            el.removeAttribute('data-processed');
            el.textContent = src;
          }
        });
      }
      window.mermaid.initialize({
        startOnLoad: false,
        theme: mTheme,
        securityLevel: 'loose',
        fontFamily: 'PingFang SC, Noto Sans SC, sans-serif'
      });
      window.mermaid.run({ nodes });
    } catch (e) { /* fallback cleanly */ }
  }

  function showToast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 2200);
  }

  /* ========= Bespoke Editorial Slide Cover SVG Generator ========= */
  const COVER_THEMES = [
    ['#0B1120', '#1D4ED8', '#F59E0B', '7 大模型 · 28 Agent 终极共识'],
    ['#0F172A', '#1E3A8A', '#F97316', '九字锚点 · 慢变量'],
    ['#0C1E35', '#0F766E', '#38BDF8', '本质 = 模型 × 动力机制'],
    ['#18181B', '#312E81', '#F59E0B', 'R1 本土 · R2 解耦'],
    ['#172554', '#1D4ED8', '#FB923C', '系统一 80% vs 系统二'],
    ['#1E1B4B', '#4338CA', '#34D399', '制度合法性 · 节点突变'],
    ['#0F172A', '#0369A1', '#FBBF24', '时间线分化 · 四层漏斗'],
    ['#14213D', '#1E40AF', '#F97316', '线性 · 流量 · 资产三问'],
    ['#1F2937', '#7C2D12', '#FDBA74', '平台租约 vs 数字匠人'],
    ['#0B1B3D', '#065F46', '#F59E0B', '宏观进攻 · 个人守底盘'],
    ['#1E293B', '#0F766E', '#60A5FA', '培训 > FDE · 双轨出海'],
    ['#1C1917', '#78350F', '#F59E0B', 'BATNA · ZOPA · 交易设计'],
    ['#111827', '#3730A3', '#34D399', '斯多葛角色 · 借势破局'],
    ['#0F172A', '#155E75', '#FB923C', '银发硬件 · 家庭端资产'],
    ['#1E1B4B', '#9A3412', '#FDE047', 'Claude Opus 5.5 独家纠偏'],
    ['#064E3B', '#1E3A8A', '#34D399', 'Codex 7案矩阵 × 反共识'],
    ['#0F172A', '#0C4A6E', '#38BDF8', 'DeepSeek Amdahl × 双栈套利'],
    ['#270E18', '#991B1B', '#FCA5A5', 'GPT-6.3 XHigh 红队压测'],
    ['#14261C', '#166534', '#FBBF24', 'GPT-6.2-Sol 配套与风控'],
    ['#1E1B4B', '#4C1D95', '#A78BFA', 'Hydrogen 4步SOP × PBL'],
    ['#1C1917', '#0F766E', '#5EEAD4', 'Helium 12处遗珠 × 思想谱系']
  ];

  function charUnits(ch) {
    return /[\u2E80-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/.test(ch) ? 1.0 : 0.56;
  }

  function textUnits(str) {
    let u = 0;
    for (const ch of String(str || '')) u += charUnits(ch);
    return u;
  }

  function truncateUnits(str, maxUnits) {
    const s = String(str || '').trim();
    if (textUnits(s) <= maxUnits) return s;
    let out = '', u = 0;
    for (const ch of s) {
      const cu = charUnits(ch);
      if (u + cu > maxUnits - 1) break;
      out += ch;
      u += cu;
    }
    return out.replace(/[：:、，,\s·—-]+$/, '') + '…';
  }

  function wrapSvgLines(text, maxUnits = 17.2, maxLines = 2) {
    const raw = String(text || '').trim();
    if (textUnits(raw) <= maxUnits) return [raw];

    // If there is a Chinese/ASCII colon whose prefix fits cleanly on line 1, split right there for crisp magazine hierarchy
    const colonIdx = raw.search(/[：:]/);
    if (colonIdx > 0) {
      const head = raw.slice(0, colonIdx).trim();
      const tail = raw.slice(colonIdx + 1).trim();
      if (tail && textUnits(head) >= 4 && textUnits(head) <= maxUnits + 0.4) {
        return [head, truncateUnits(tail, maxUnits)];
      }
    }

    // Prefer splitting at a natural pause (、 ， · 与) within the ideal range [8..maxUnits]
    const tokens = raw.match(/[A-Za-z0-9._+-]+(?:\s*[\u4E00-\u9FFF])?|[\s\S]/g) || [];
    const lines = [];
    let cur = '', curU = 0;
    const pauseChars = new Set(['、', '，', ',', '：', ':', '·', '—', '｜', '|', '）', ')']);

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const tu = textUnits(tok);
      // Consume dangling punctuation onto line 1 rather than starting line 2 with punctuation
      if (lines.length < maxLines - 1 && curU + tu > maxUnits && pauseChars.has(tok.trim())) {
        lines.push(cur.replace(/[：:、，,\s·—-]+$/, '').trim());
        cur = '';
        curU = 0;
        continue;
      }
      if (curU + tu <= maxUnits) {
        cur += tok;
        curU += tu;
      } else if (lines.length < maxLines - 1) {
        let splitAt = -1;
        for (let k = cur.length - 1; k >= Math.floor(cur.length * 0.45); k--) {
          if (pauseChars.has(cur[k])) { splitAt = k + 1; break; }
        }
        if (splitAt === -1) {
          for (let k = cur.length - 1; k >= Math.floor(cur.length * 0.45); k--) {
            if (cur[k] === '与' || cur[k] === '及' || cur[k] === '和') { splitAt = k; break; }
          }
        }
        if (splitAt > 0 && splitAt <= cur.length) {
          lines.push(cur.slice(0, splitAt).replace(/[：:、，,\s·—-]+$/, '').trim());
          cur = cur.slice(splitAt).replace(/^[：:、，,\s·—-]+/, '') + tok;
          curU = textUnits(cur);
        } else {
          lines.push(cur.replace(/[：:、，,\s·—-]+$/, '').trim());
          cur = tok.replace(/^[：:、，,\s·—-]+/, '');
          curU = textUnits(cur);
        }
      } else {
        lines.push(truncateUnits(cur + tok, maxUnits));
        cur = '';
        break;
      }
    }
    if (cur.trim() && lines.length < maxLines) {
      lines.push(truncateUnits(cur.replace(/^[：:、，,\s·—-]+/, '').trim(), maxUnits));
    }
    return lines;
  }

  function makeCoverSvg(idx, kicker, headline, subline) {
    const [c1, c2, acc, formula] = COVER_THEMES[idx % COVER_THEMES.length];
    const cleanKicker = truncateUnits(kicker, 24);
    const titleLines = wrapSvgLines(headline, 17.2, 2);
    const cleanSub = truncateUnits(subline, 26);
    const pillWidth = Math.min(352, Math.max(120, Math.round(textUnits(formula) * 11.4 + 28)));
    const isTwoLine = titleLines.length > 1;
    const ruleY = isTwoLine ? 142 : 122;
    const subY = isTwoLine ? 166 : 148;

    const motifType = idx % 5;
    let motif = '';
    if (motifType === 0) {
      motif = `<circle cx="332" cy="116" r="62" fill="none" stroke="${acc}" stroke-width="1.8" stroke-dasharray="6 4" opacity="0.42"/>
               <circle cx="332" cy="116" r="34" fill="${acc}" opacity="0.14"/>
               <circle cx="332" cy="116" r="7" fill="${acc}" opacity="0.72"/>`;
    } else if (motifType === 1) {
      motif = `<rect x="282" y="138" width="20" height="48" rx="4" fill="rgba(255,255,255,0.14)"/>
               <rect x="312" y="110" width="20" height="76" rx="4" fill="rgba(255,255,255,0.24)"/>
               <rect x="342" y="76" width="20" height="110" rx="4" fill="${acc}" opacity="0.68"/>`;
    } else if (motifType === 2) {
      motif = `<path d="M268 168 Q308 152 332 116 T382 68" fill="none" stroke="${acc}" stroke-width="2.6" opacity="0.75"/>
               <path d="M268 134 Q314 144 382 180" fill="none" stroke="rgba(255,255,255,0.32)" stroke-width="1.8" stroke-dasharray="5 4"/>`;
    } else if (motifType === 3) {
      motif = `<polygon points="282,76 376,76 356,106 302,106" fill="rgba(255,255,255,0.12)"/>
               <polygon points="302,112 356,112 342,140 316,140" fill="rgba(255,255,255,0.22)"/>
               <polygon points="316,146 342,146 335,172 323,172" fill="${acc}" opacity="0.75"/>`;
    } else {
      motif = `<rect x="268" y="122" width="110" height="10" rx="5" fill="rgba(255,255,255,0.16)"/>
               <rect x="268" y="122" width="82" height="10" rx="5" fill="rgba(255,255,255,0.58)"/>
               <rect x="354" y="122" width="24" height="10" rx="5" fill="${acc}" opacity="0.85"/>
               <circle cx="286" cy="127" r="16" fill="none" stroke="rgba(255,255,255,0.34)" stroke-width="1.8"/>
               <circle cx="366" cy="127" r="13" fill="none" stroke="${acc}" stroke-width="2.2" opacity="0.82"/>`;
    }

    return `<svg viewBox="0 0 400 250" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="cg${idx}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>
        </linearGradient>
        <linearGradient id="scrim${idx}" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="${c1}" stop-opacity="0.72"/>
          <stop offset="68%" stop-color="${c1}" stop-opacity="0.28"/>
          <stop offset="100%" stop-color="${c1}" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <rect width="400" height="250" fill="url(#cg${idx})"/>
      <g stroke="rgba(255,255,255,0.055)" stroke-width="1">
        <line x1="0" y1="62" x2="400" y2="62"/><line x1="0" y1="125" x2="400" y2="125"/><line x1="0" y1="188" x2="400" y2="188"/>
        <line x1="133" y1="0" x2="133" y2="250"/><line x1="266" y1="0" x2="266" y2="250"/>
      </g>
      ${motif}
      <rect width="400" height="250" fill="url(#scrim${idx})"/>
      <text x="22" y="68" fill="${acc}" font-size="11" font-weight="700" letter-spacing="0.6">${esc(cleanKicker)}</text>
      <text x="22" y="102" fill="#FFFFFF" font-size="18" font-weight="800" font-family="Songti SC, Noto Serif SC, Georgia, serif">${esc(titleLines[0] || '')}</text>
      ${isTwoLine ? `<text x="22" y="128" fill="rgba(255,255,255,0.95)" font-size="17.5" font-weight="800" font-family="Songti SC, Noto Serif SC, Georgia, serif">${esc(titleLines[1])}</text>` : ''}
      <rect x="22" y="${ruleY}" width="40" height="3" rx="1.5" fill="${acc}"/>
      <text x="22" y="${subY}" fill="rgba(255,255,255,0.78)" font-size="11.5">${esc(cleanSub)}</text>
      <rect x="22" y="196" width="${pillWidth}" height="24" rx="12" fill="rgba(255,255,255,0.13)" stroke="rgba(255,255,255,0.14)" stroke-width="0.8"/>
      <text x="34" y="212" fill="#F8FAFC" font-size="11" font-weight="600">${esc(formula)}</text>
    </svg>`;
  }

  /* ========= Codex Verified Pure-JS Engines ========= */
  function diagnose({ s, d, H, h, M, l, p, a }) {
    const n = l + p + a;
    if (![s, d, H, h, M, l, p, a].every(Number.isSafeInteger) || s < 0 || s > 3 || d < 1 || d > 4 || h < 0 || H < h || H > 10080 || M < 0 || Math.min(l, p, a) < 0 || n > 10) {
      throw new RangeError('请核对档位、预算、分钟和笔数（h ≤ H ≤ 10080，l+p+a ≤ 10）');
    }
    const target = [0, 10, 15, 20][s];
    const minutes = Math.min(h, Math.floor(H * target / 100));
    const explore = H ? minutes / H : 0;
    const yuan = H ? Number(BigInt(M) * BigInt(minutes) / BigInt(H)) : 0;
    const counts = [l, p, a], names = ['线性交付', '流量套利', '资产累积'];
    const top = Math.max(...counts);
    const leaders = n ? names.filter((_, i) => counts[i] === top) : [];
    const mode = !n ? '待验证' : top * 2 > n ? leaders[0] : '混合 · ' + leaders.join(' / ') + (leaders.length > 1 ? '并列' : '相对最多');
    const guard = !s ? '本周暂停新支出和新项目，先列出缺口与下一笔可确认回款。' :
      !minutes ? '本周不另开项目，先从一次既有交付记下可省的分钟数。' :
        `本周最多拿 ${minutes} 分钟做一个可撤销试验，本月新增支出最多 ${yuan} 元，任一额度用尽即停。`;
    const trade = !n ? '在下一次需求沟通中写下谁验收、验收什么、何时付款。' :
      n < 3 ? '在后续结算时补到三笔，逐笔标出付款依据与可带走的成果。' :
        top * 2 <= n ? '复盘占比最高的两类业务各一笔，比较净回款与占用工时。' :
          l === top ? '复盘最近一单，把重复步骤写成清单，下次记下节省工时与返工数。' :
            p === top ? '给下一条内容配一个明确的产品邀约，记录有效询价与实际成交。' :
              '在下一次复用时记录维护分钟和净回款，核对换平台后能否继续交付。';
    const test = [
      '用一份公开样例试做已有小任务，对照人工结果找一处差异。',
      '把下一次问答固定为输入、输出、验收三栏，交付前人工复核。',
      '用上次失败样例回测现有流程，记录漏检和人工接管位置。',
      '用同一组留出样例比较新旧流程，错误增加就回退旧版。'
    ][d - 1];
    return { n, mode, leaders, smallSample: n < 3, ownership: n ? a / n : null, target: target / 100, base: 1 - explore, explore, minutes, yuan, actions: [guard, trade, test] };
  }

  function simulate({ Q, L, R, B }) {
    const q = Q / 100, r = R / 100, b = B / 100;
    const marginal = 1 / (1 + r);
    const threshold = (1 + (0.01 + 0.04 * b) / (0.05 * L)) / (1 + r);
    let X = 100;
    const points = [{ month: 0, X, g: null, gain: 0, rework: 0, capacity: 0, decay: 0 }];
    for (let month = 1; month <= 12; month++) {
      const x = X / 100;
      const gain = 0.05 * L * q * r;
      const rework = 0.05 * L * (1 - q) * 2 / (1 + x);
      const capacity = 0.04 * b * x;
      const decay = 0.01;
      const g = gain - rework - capacity - decay;
      X *= 1 + g;
      points.push({ month, X, g, gain, rework, capacity, decay });
    }
    const label = Math.abs(X - 100) < 1e-8 ? '持平' : X > 100 ? '净增长' : '净衰减';
    return { points, marginal, threshold, label, end: X, change: X / 100 - 1 };
  }

  /* ========= Build 21 Unified Editorial Chapters (00 Meta + 13 Sections + 7 Frontier Models) ========= */
  function buildChapters() {
    const fr = BUNDLE.frontier_reviews;

    const ch00 = {
      num: '00',
      id: 'COUNCIL_META',
      group: 'synthesis',
      groupLabel: '终极元综合 · 7 大模型 / 28 Agent 会审总编',
      timeRange: '全场 00:00–02:28',
      readMin: '15 分钟',
      badge: '置顶必读 · 联合勘误',
      title: '七大顶尖模型共识铁律矩阵、5 场视角交锋与 2027 十个行动开关',
      excerpt: '没参会先看这篇！Claude Opus 5.5 总编统合 7 大模型近 74 万字节研究：提炼 7 条全模型共识铁律、5 场硬核视角辩论裁决表、10 个立刻能用的行动开关，并附跨模型联合勘误表。',
      hook: '7 条铁律 · 5 场交锋 · 10 开关',
      type: 'markdown',
      md: fr.council_meta_md
    };

    const secs = BUNDLE.sections.map((s, idx) => ({
      num: String(idx + 1).padStart(2, '0'),
      id: s.agent_id,
      group: idx < 9 ? 'part1' : 'part2',
      groupLabel: idx < 9 ? `Part I · 主题演讲 ${String(idx + 1).padStart(2, '0')}` : `Part II · 实战答疑 ${String(idx - 8).padStart(2, '0')}`,
      timeRange: s.time_range,
      readMin: `${Math.max(5, Math.round((s.key_concepts.length + s.deep_analysis_points.length) * 0.9))} 分钟`,
      badge: `${s.key_concepts.length} 概念 · ${s.cases_or_examples.length} 案例`,
      title: s.title,
      excerpt: stripMarkdown(s.one_line_takeaway),
      hook: s.key_concepts.slice(0, 2).map(c => c.name).join(' · '),
      type: 'section',
      data: s
    }));

    const modelSpecials = [
      {
        num: '14', id: 'OPUS', group: 'synthesis',
        groupLabel: '模型专论 01 · Claude Opus 5.5 (High)',
        timeRange: '全场 00:00–02:28', readMin: '12 分钟', badge: '5 大误读纠偏',
        title: '系统论底层闭环、5 大摘要误读纠偏与 1 页纸行动决策树',
        excerpt: '自动摘要把教授反讽质疑的“AI让你做不擅长的事”写成了主张！Claude Opus 5.5 逐句核验原声，重构 5 条因果链与 4 大跨界批判。',
        hook: '5 大误读纠偏 · 1 页决策树',
        type: 'markdown', md: fr.claude_opus_md
      },
      {
        num: '15', id: 'CODEX_ASTRA', group: 'synthesis',
        groupLabel: '模型专论 02 · Codex GPT-6.3-Astra (High) × A15/A16',
        timeRange: '全场 + 7 大答疑', readMin: '14 分钟', badge: '7 案矩阵 · 24 金句',
        title: '7 大真实答疑诊断矩阵、10 大反共识洞见与 24 条高光金句',
        excerpt: '严格区分教授原话与主持人补充的 7 案矩阵、10 条打破常规的反共识洞见、24 句值得抄录的原话金句与 A20 批判性盲区。',
        hook: '7 案诊断 · 24 条原话金句',
        type: 'synthesis_combo'
      },
      {
        num: '16', id: 'DEEPSEEK', group: 'synthesis',
        groupLabel: '模型专论 03 · DeepSeek V4.1 Flash',
        timeRange: '11:50–55:46 深挖', readMin: '18 分钟', badge: '77KB 硬核形式化',
        title: '系统动力学数学形式化、真伪飞轮辨析与国产/开源双栈套利',
        excerpt: '用 Amdahl 定律与 TOC 重构“模型×动力机制”公式；直面“DeepSeek 出海有去无回”论断，区分现金飞轮与开源标准飞轮，给出双栈合规套利路径。',
        hook: 'Amdahl 定律 · 双栈套利',
        type: 'markdown', md: fr.deepseek_md
      },
      {
        num: '17', id: 'GPT63_REDTEAM', group: 'synthesis',
        groupLabel: '模型专论 04 · Codex GPT-6.3-Astra (XHigh)',
        timeRange: '52 处时间戳核验', readMin: '13 分钟', badge: '红队压测 · 事实核查',
        title: '全球红队压力测试：向 6 大核心命题发难与海外一手案例核查',
        excerpt: '交叉查证 Elad Gil 原文、马斯克回复、The Cut（John 25万实为年收入）与 Sancar 51.4万多合伙人营收口径，提出 5 条硬核赔率铁律。',
        hook: '6 大红队拷问 · 一手核查',
        type: 'markdown', md: fr.gpt63_redteam_md
      },
      {
        num: '18', id: 'GPT62_SOL', group: 'synthesis',
        groupLabel: '模型专论 05 · Codex GPT-6.2-Sol (High)',
        timeRange: '46 处时间戳核验', readMin: '14 分钟', badge: '民企配套 · 现金流红线',
        title: '中国两套系统民企配套清单、90 天分布式出海与银发硬件过滤表',
        excerpt: '给中小企与小团队的实操风控手册：系统一配套垫资/账期死穴算例、传统制造为何“培训优于重 FDE”、以及银发 AI 硬件 5 项真伪刚需硬指标。',
        hook: '账期红线 · 5 项刚需指标',
        type: 'markdown', md: fr.gpt62_sol_md
      },
      {
        num: '19', id: 'HYDROGEN', group: 'synthesis',
        groupLabel: '模型专论 06 · Gemini 4 Hydrogen (High)',
        timeRange: '57:29–02:03:00', readMin: '14 分钟', badge: '4 步 SOP · 4 周课表',
        title: '从线性卖时间到资产累积：4 步工程 SOP、4 周 PBL 课表与斯多葛工具箱',
        excerpt: '把“资产三问”落地为 4 步可照抄工程 SOP（标准化→规则抽取→工具封装→关系沉淀），附 AI 第 2→4 层 4 周 PBL 自修课表与 5 分钟情绪中断法。',
        hook: '4 步资产 SOP · 4 周 PBL',
        type: 'markdown', md: fr.hydrogen_sop_md
      },
      {
        num: '20', id: 'HELIUM', group: 'synthesis',
        groupLabel: '模型专论 07 · Gemini Helium (High)',
        timeRange: '全场 3.7 万字精扫', readMin: '18 分钟', badge: '60KB · 12 处遗珠',
        title: '逐字稿被忽略的 12 处隐性“遗珠”、全场思想家谱系与现场氛围还原',
        excerpt: '深挖摘要漏掉的 12 处金矿（哈肯协同学、iThink 绘图局限、2008年多伦多大学女生 PBL、MIT 65年教改、短问答三案例），还原张教授/Punk/蜗牛现场交锋。',
        hook: '12 处遗珠 · 思想家谱系',
        type: 'markdown', md: fr.helium_gems_md
      }
    ];

    CHAPTERS = [ch00, ...secs, ...modelSpecials];
  }

  /* ========= View 1: Visual Catalog ========= */
  function renderCatalog() {
    const list = CHAPTERS.filter(c => catalogFilter === 'all' || c.group === catalogFilter);
    $('#view-catalog').innerHTML = `
      <div class="cards-grid">
        ${list.map((c) => {
          const origIdx = CHAPTERS.indexOf(c);
          return `
            <article class="story-card" data-open-chapter="${origIdx}">
              <div class="story-cover">
                ${makeCoverSvg(origIdx, c.groupLabel, c.title, c.hook)}
                <span class="story-num">${c.num}</span>
                <span class="story-badge">${esc(c.badge)}</span>
              </div>
              <div class="story-body">
                <div class="story-meta">
                  <span>${esc(c.timeRange)}</span>
                  <span>${esc(c.readMin)}</span>
                </div>
                <div class="story-cat">${esc(c.groupLabel)}</div>
                <h2 class="story-title">${esc(c.title)}</h2>
                <p class="story-excerpt">${esc(c.excerpt)}</p>
                <div class="story-foot">
                  <span class="story-hook">${esc(c.hook)}</span>
                  <span class="story-go">精读 →</span>
                </div>
              </div>
            </article>
          `;
        }).join('')}
      </div>
    `;
  }

  /* ========= View 2: Immersive Book Reader ========= */
  function renderReader() {
    const ch = CHAPTERS[activeChapterIdx] || CHAPTERS[0];
    const prevCh = activeChapterIdx > 0 ? CHAPTERS[activeChapterIdx - 1] : null;
    const nextCh = activeChapterIdx < CHAPTERS.length - 1 ? CHAPTERS[activeChapterIdx + 1] : null;

    let bodyHtml = '';
    if (ch.type === 'section') {
      const s = ch.data;
      bodyHtml = `
        <div class="article-lead">
          <strong>核心结论：</strong>${renderInlineMarkdown(s.one_line_takeaway)}
        </div>
        <div class="md-prose">${renderMarkdown(s.core_thesis)}</div>

        <h2 class="article-h2">一、核心概念拆解（${s.key_concepts.length}）</h2>
        ${s.key_concepts.map(c => `
          <div class="editorial-card">
            <div class="editorial-card-title">
              <span>${renderInlineMarkdown(c.name)}</span>
              ${tsBtn(c.timestamp)}
            </div>
            <div class="md-rich">${renderMarkdown(c.definition)}</div>
            <div class="why-line"><strong>为何关键：</strong>${renderInlineMarkdown(c.why_it_matters)}</div>
          </div>
        `).join('')}

        <h2 class="article-h2">二、深度逻辑推演（${s.deep_analysis_points.length}）</h2>
        ${s.deep_analysis_points.map(p => `
          <section class="analysis-point">
            <h3 class="analysis-point-head">
              <span>${renderInlineMarkdown(p.heading)}</span>
              ${tsBtn(p.timestamp)}
            </h3>
            <div class="md-prose">${renderMarkdown(p.analysis)}</div>
            <div class="callout-box">
              <div class="callout-label">实战启示</div>
              <div>${renderRichOrInline(p.practical_implication)}</div>
            </div>
          </section>
        `).join('')}

        <h2 class="article-h2">三、现场案例与证据（${s.cases_or_examples.length}）</h2>
        ${s.cases_or_examples.map(ce => `
          <div class="editorial-card">
            <div class="editorial-card-title">
              <span>${renderInlineMarkdown(ce.name)}</span>
              ${tsBtn(ce.timestamp)}
            </div>
            <div class="md-rich">${renderMarkdown(ce.details)}</div>
            <div class="callout-box warn">
              <div class="callout-label">提炼教训</div>
              <div>${renderRichOrInline(ce.lesson)}</div>
            </div>
          </div>
        `).join('')}

        <h2 class="article-h2">四、本节高光原话（${s.quotes.length}）</h2>
        ${s.quotes.map(q => `
          <blockquote class="quote-block">
            <p>“${renderInlineMarkdown(q.quote)}”</p>
            <footer>
              <span>${renderInlineMarkdown(q.context)}</span>
              ${tsBtn(q.timestamp)}
            </footer>
          </blockquote>
        `).join('')}

        <h2 class="article-h2">五、留给没参会小伙伴的自省思考</h2>
        <ol class="reflection-list">
          ${s.reflection_questions.map(rq => `<li>${renderInlineMarkdown(String(rq).replace(/^\s*\d+[\.\、]\s*/, ''))}</li>`).join('')}
        </ol>
      `;
    } else if (ch.type === 'markdown') {
      bodyHtml = `<div class="md-prose">${renderMarkdown(ch.md)}</div>`;
    } else {
      const a16 = BUNDLE.cross_cutting.A16.insights;
      const a15 = BUNDLE.cross_cutting.A15.quotes;
      const a20 = BUNDLE.cross_cutting.A20;
      const codexMd = BUNDLE.frontier_reviews.codex_astra_md || '';
      const cutIdx = codexMd.indexOf('## 二、工具一');
      const matrixMd = cutIdx > 0 ? codexMd.slice(0, cutIdx) : codexMd;
      bodyHtml = `
        <div class="md-prose">${renderMarkdown(matrixMd)}</div>
        <h2 class="article-h2">二、10 大反共识洞见（A16）</h2>
        ${a16.map((ins, i) => `
          <div class="editorial-card">
            <div class="editorial-card-title">
              <span>${i + 1}. ${renderInlineMarkdown(ins.title)}</span>
              ${tsBtn(ins.timestamp)}
            </div>
            <div style="font-size:14.5px;color:var(--rose);margin-bottom:7px;line-height:1.72;"><strong>常见误区：</strong>${renderInlineMarkdown(ins.common_myth)}</div>
            <div class="md-rich" style="margin-bottom:8px;"><strong>教授洞见：</strong>${renderRichOrInline(ins.professors_view)}</div>
            <div class="why-line"><strong>辩证补充：</strong>${renderInlineMarkdown(ins.dialectical_note)}</div>
          </div>
        `).join('')}
        <h2 class="article-h2">三、24 条值得抄录的原话金句（A15）</h2>
        ${a15.map(q => `
          <blockquote class="quote-block">
            <p>“${renderInlineMarkdown(q.quote)}”</p>
            <footer>
              <span>[${esc(q.theme)}] ${renderInlineMarkdown(q.deep_meaning)}</span>
              <span style="display:flex;gap:6px;align-items:center;flex:none;">
                ${tsBtn(q.timestamp)}
                <button class="chip" data-copy-quote="${esc(q.quote + ' —— 张斌教授 [' + q.timestamp + ']')}">复制</button>
              </span>
            </footer>
          </blockquote>
        `).join('')}
        <h2 class="article-h2">四、总编批判性盲区（A20）</h2>
        ${a20.critical_blindspots.map((b, i) => `
          <div class="editorial-card">
            <div class="editorial-card-title"><span>${i + 1}. ${renderInlineMarkdown(b.blindspot)}</span></div>
            <p class="article-p" style="font-size:14.5px;margin:0 0 8px;"><strong>警惕点：</strong>${renderInlineMarkdown(b.why_it_matters)}</p>
            <div class="callout-box">
              <div class="callout-label">平衡补丁</div>
              <div>${renderInlineMarkdown(b.balanced_perspective)}</div>
            </div>
          </div>
        `).join('')}
      `;
    }

    $('#view-reader').innerHTML = `
      <div class="reader-layout">
        <aside class="reader-toc">
          <div class="toc-heading">全部 21 篇手记目录</div>
          ${CHAPTERS.map((c, idx) => `
            <button class="toc-item ${idx === activeChapterIdx ? 'active' : ''}" data-open-chapter="${idx}">
              <span class="toc-num">${c.num}</span>
              <span class="toc-text">${esc(c.title)}</span>
            </button>
          `).join('')}
        </aside>

        <article class="article-sheet">
          <div class="article-meta-bar">
            <span style="color:var(--cobalt);font-weight:700;">${esc(ch.groupLabel)}</span>
            <span>·</span>
            <span>${esc(ch.readMin)}</span>
            <span>·</span>
            ${tsBtn(ch.timeRange)}
          </div>
          <h1 class="article-h1">${esc(ch.title)}</h1>
          ${bodyHtml}

          <nav class="article-pager" aria-label="篇章导航">
            ${prevCh ? `
              <button class="pager-btn prev" data-open-chapter="${activeChapterIdx - 1}">
                <span class="pager-dir">← 上一篇 · ${prevCh.num}</span>
                <span class="pager-title">${esc(prevCh.title)}</span>
              </button>
            ` : '<div></div>'}
            ${nextCh ? `
              <button class="pager-btn next" data-open-chapter="${activeChapterIdx + 1}">
                <span class="pager-dir">下一篇 · ${nextCh.num} →</span>
                <span class="pager-title">${esc(nextCh.title)}</span>
              </button>
            ` : '<div></div>'}
          </nav>
        </article>
      </div>
    `;

    $$('[data-copy-quote]').forEach(b => b.onclick = () => {
      navigator.clipboard?.writeText(b.dataset.copyQuote);
      showToast('已复制金句到剪贴板');
    });
    renderMermaidDiagrams();
  }

  /* ========= View 3: Interactive Workbench ========= */
  function renderWorkbench() {
    $('#view-workbench').innerHTML = `
      <div class="wb-nav">
        <button class="chip ${activeWbTab === 'barbell' ? 'active' : ''}" data-wb="barbell">个人杠铃 &amp; 生产函数诊断仪</button>
        <button class="chip ${activeWbTab === 'flywheel' ? 'active' : ''}" data-wb="flywheel">系统回路模拟器（飞轮 vs 漩涡）</button>
        <button class="chip ${activeWbTab === 'kg' ? 'active' : ''}" data-wb="kg">核心概念因果知识图谱</button>
        <button class="chip ${activeWbTab === 'playbook' ? 'active' : ''}" data-wb="playbook">6 类角色 30/90 天行动清单</button>
        <button class="chip ${activeWbTab === 'quiz' ? 'active' : ''}" data-wb="quiz">实战自测 &amp; 100 分决策考题</button>
        <button class="chip ${activeWbTab === 'glossary' ? 'active' : ''}" data-wb="glossary">术语词典 (25) &amp; ASR 纠偏 (20)</button>
      </div>
      <div id="wbBody"></div>
    `;
    $$('[data-wb]').forEach(b => b.onclick = () => { activeWbTab = b.dataset.wb; renderWorkbench(); });

    if (activeWbTab === 'barbell') renderBarbellWb();
    else if (activeWbTab === 'flywheel') renderFlywheelWb();
    else if (activeWbTab === 'kg') renderKgWb();
    else if (activeWbTab === 'playbook') renderPlaybookWb();
    else if (activeWbTab === 'quiz') renderQuizWb();
    else renderGlossaryWb();
  }

  function renderBarbellWb() {
    const presets = [
      { name: '高稳定线性交付者', v: { s: 3, d: 3, H: 2400, h: 120, M: 6000, l: 7, p: 2, a: 1 } },
      { name: '零预算流量博主', v: { s: 2, d: 4, H: 2400, h: 600, M: 0, l: 1, p: 7, a: 2 } },
      { name: '有资产但现金缺口', v: { s: 0, d: 2, H: 1800, h: 300, M: 2000, l: 0, p: 1, a: 4 } },
      { name: '线性/流量混合型', v: { s: 3, d: 3, H: 2100, h: 600, M: 3000, l: 4, p: 4, a: 2 } },
      { name: '稳健资产累积者', v: { s: 3, d: 4, H: 2400, h: 480, M: 10000, l: 2, p: 1, a: 7 } }
    ];

    $('#wbBody').innerHTML = `
      <div class="wb-panel">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:18px;">
          <div>
            <h2 class="wb-h2">个人杠铃策略 &amp; 生产函数诊断仪</h2>
            <p class="muted" style="margin:0;">依据逐字稿 ${tsBtn('01:09:20')} 与 ${tsBtn('01:24:35')}，由 Codex GPT-6.3-Astra 设计的纯前端定量诊断引擎</p>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            ${presets.map((p, i) => `<button class="chip" data-bpreset="${i}">${esc(p.name)}</button>`).join('')}
          </div>
        </div>

        <div class="sim-grid">
          <div class="editorial-card" style="margin:0;">
            <div class="control-group">
              <label class="control-label"><span>先猜：我以为自己主要靠什么赚钱？</span></label>
              <select id="b_guess" style="width:100%;">
                <option value="线性交付" ${barbellState.guess === '线性交付' ? 'selected' : ''}>线性交付（卖时间/项目交付）</option>
                <option value="流量套利" ${barbellState.guess === '流量套利' ? 'selected' : ''}>流量套利（平台播放/广告/导流）</option>
                <option value="资产累积" ${barbellState.guess === '资产累积' ? 'selected' : ''}>资产累积（复购产品/工具产权/自有名单）</option>
              </select>
            </div>
            <div class="control-group">
              <label class="control-label"><span>主业稳定性 s</span><span id="bv_s">${barbellState.s}</span></label>
              <select id="b_s" style="width:100%;">
                <option value="0" ${barbellState.s === 0 ? 'selected' : ''}>0 档：必要支出或关键交付已有缺口（暂停探索）</option>
                <option value="1" ${barbellState.s === 1 ? 'selected' : ''}>1 档：勉强覆盖且下期未定（目标探索 ≤10%）</option>
                <option value="2" ${barbellState.s === 2 ? 'selected' : ''}>2 档：可覆盖且下期明确（目标探索 ≤15%）</option>
                <option value="3" ${barbellState.s === 3 ? 'selected' : ''}>3 档：可覆盖且有替代方案（目标探索 ≤20%）</option>
              </select>
            </div>
            <div class="control-group">
              <label class="control-label"><span>AI 使用深度 d（四层漏斗）</span><span id="bv_d">第 ${barbellState.d} 层</span></label>
              <select id="b_d" style="width:100%;">
                <option value="1" ${barbellState.d === 1 ? 'selected' : ''}>第 1 层：尚未实际使用</option>
                <option value="2" ${barbellState.d === 2 ? 'selected' : ''}>第 2 层：偶尔单次问答</option>
                <option value="3" ${barbellState.d === 3 ? 'selected' : ''}>第 3 层：已嵌入反复运行的工作流</option>
                <option value="4" ${barbellState.d === 4 ? 'selected' : ''}>第 4 层：持续试验前沿方法并用同批样本评测</option>
              </select>
            </div>
            <div class="control-group">
              <label class="control-label"><span>每周可投入总分钟 H</span><span id="bv_H">${barbellState.H} 分钟 (${(barbellState.H / 60).toFixed(1)}h)</span></label>
              <input type="range" id="b_H" min="0" max="4200" step="60" value="${barbellState.H}" />
            </div>
            <div class="control-group">
              <label class="control-label"><span>其中可自由调配分钟 h (≤ H)</span><span id="bv_h">${barbellState.h} 分钟 (${(barbellState.h / 60).toFixed(1)}h)</span></label>
              <input type="range" id="b_h" min="0" max="${Math.max(barbellState.H, 60)}" step="30" value="${Math.min(barbellState.h, barbellState.H)}" />
            </div>
            <div class="control-group">
              <label class="control-label"><span>本月可自由分配预算 M（元）</span></label>
              <input type="number" class="input" id="b_M" min="0" step="500" value="${barbellState.M}" style="width:100%;" />
            </div>
            <div style="border-top:1px solid var(--line);padding-top:12px;margin-top:10px;">
              <div style="font-size:13px;font-weight:700;color:var(--ink);margin-bottom:8px;">近 90 天最近 ≤10 笔已验收业务分类</div>
              <div class="grid-3" style="gap:8px;">
                <div><label class="control-label" style="font-size:12px;">线性交付 l</label><input type="number" class="input" id="b_l" min="0" max="10" value="${barbellState.l}" style="width:100%;" /></div>
                <div><label class="control-label" style="font-size:12px;">流量套利 p</label><input type="number" class="input" id="b_p" min="0" max="10" value="${barbellState.p}" style="width:100%;" /></div>
                <div><label class="control-label" style="font-size:12px;">资产累积 a</label><input type="number" class="input" id="b_a" min="0" max="10" value="${barbellState.a}" style="width:100%;" /></div>
              </div>
              <div class="control-hint">资产三问判定为 a：过去构建的成果已再次产生回款 + 换平台能带走 + 自己有持续受益权。</div>
            </div>
          </div>
          <div id="barbellOutput"></div>
        </div>
      </div>
    `;

    $$('[data-bpreset]').forEach(btn => btn.onclick = () => { Object.assign(barbellState, presets[Number(btn.dataset.bpreset)].v); renderBarbellWb(); });
    const update = () => {
      barbellState.guess = $('#b_guess').value;
      barbellState.s = parseInt($('#b_s').value, 10);
      barbellState.d = parseInt($('#b_d').value, 10);
      barbellState.H = parseInt($('#b_H').value, 10);
      const hEl = $('#b_h');
      hEl.max = String(Math.max(barbellState.H, 0));
      barbellState.h = Math.min(parseInt(hEl.value, 10), barbellState.H);
      hEl.value = String(barbellState.h);
      barbellState.M = Math.max(0, parseInt($('#b_M').value || '0', 10));
      barbellState.l = Math.max(0, parseInt($('#b_l').value || '0', 10));
      barbellState.p = Math.max(0, parseInt($('#b_p').value || '0', 10));
      barbellState.a = Math.max(0, parseInt($('#b_a').value || '0', 10));
      $('#bv_s').textContent = barbellState.s;
      $('#bv_d').textContent = `第 ${barbellState.d} 层`;
      $('#bv_H').textContent = `${barbellState.H} 分钟 (${(barbellState.H / 60).toFixed(1)}h)`;
      $('#bv_h').textContent = `${barbellState.h} 分钟 (${(barbellState.h / 60).toFixed(1)}h)`;
      renderBarbellOutput();
    };
    ['b_guess', 'b_s', 'b_d', 'b_H', 'b_h', 'b_M', 'b_l', 'b_p', 'b_a'].forEach(id => {
      $('#' + id).addEventListener('input', update);
      $('#' + id).addEventListener('change', update);
    });
    renderBarbellOutput();
  }

  function renderBarbellOutput() {
    const out = $('#barbellOutput');
    try {
      const r = diagnose(barbellState);
      const basePct = (r.base * 100).toFixed(1);
      const expPct = (r.explore * 100).toFixed(1);
      const ownerPct = r.ownership === null ? '—' : (r.ownership * 100).toFixed(1) + '%';
      const mismatch = r.n > 0 && !r.mode.includes(barbellState.guess);

      out.innerHTML = `
        <div class="grid-3" style="margin-bottom:14px;">
          <div class="editorial-card" style="margin:0;">
            <div class="muted" style="font-size:12px;">诊断生产函数</div>
            <div style="font-family:var(--font-serif);font-size:20px;font-weight:800;color:var(--cobalt);margin-top:4px;">${esc(r.mode)}</div>
            <div class="control-hint">${r.smallSample ? '样本少于 3 笔，建议继续记录' : `基于近 90 天 ${r.n} 笔业务`}</div>
          </div>
          <div class="editorial-card" style="margin:0;">
            <div class="muted" style="font-size:12px;">资产归属度 (a / n)</div>
            <div style="font-family:var(--font-num);font-size:26px;font-weight:700;color:var(--ok);margin-top:2px;">${ownerPct}</div>
            <div class="control-hint">线性 ${barbellState.l} · 流量 ${barbellState.p} · 资产 ${barbellState.a}</div>
          </div>
          <div class="editorial-card" style="margin:0;">
            <div class="muted" style="font-size:12px;">探索硬上限（时间 / 预算）</div>
            <div style="font-family:var(--font-num);font-size:19px;font-weight:700;color:var(--accent);margin-top:4px;">${r.minutes} 分/周 · ¥${r.yuan}/月</div>
            <div class="control-hint">其余预算至少保留 ¥${Math.max(0, barbellState.M - r.yuan)}</div>
          </div>
        </div>

        ${mismatch ? `<div class="callout-box warn" style="margin-bottom:14px;"><strong>认知校准提示：</strong>你以为自己靠「${esc(barbellState.guess)}」，但近 90 天真实结算显示当前属于「${esc(r.mode)}」。</div>` : ''}

        <div style="margin:14px 0 18px;">
          <div style="display:flex;justify-content:space-between;font-size:13px;font-weight:700;color:var(--ink);">
            <span>守底盘：${basePct}%</span>
            <span>可行探索仓：${expPct}%（稳定性目标上限 ${(r.target * 100).toFixed(0)}%）</span>
          </div>
          <div class="barbell-visual">
            <div class="barbell-base" style="width:${basePct}%;">${Number(basePct) >= 18 ? '守底盘 ' + basePct + '%' : ''}</div>
            <div class="barbell-explore" style="width:${expPct}%;">${Number(expPct) >= 12 ? '探索 ' + expPct + '%' : ''}</div>
          </div>
        </div>

        <h3 style="font-family:var(--font-serif);margin:0 0 10px;color:var(--ink);">本周必须执行的 3 条精准行动</h3>
        <div class="callout-box info" style="margin-bottom:10px;"><strong>① 资源边界守卫：</strong>${esc(r.actions[0])}</div>
        <div class="callout-box" style="margin-bottom:10px;"><strong>② 交易与资产动作：</strong>${esc(r.actions[1])}</div>
        <div class="callout-box warn"><strong>③ AI 工作流验证（第 ${barbellState.d} 层）：</strong>${esc(r.actions[2])}</div>
      `;
    } catch (err) {
      out.innerHTML = `<div class="callout-box danger"><strong>参数超限：</strong>${esc(err.message)}</div>`;
    }
  }

  function renderFlywheelWb() {
    const resA = simulate(simState.A);
    const resB = simulate(simState.B);
    const gap = resA.end - resB.end;
    const maxY = Math.ceil(Math.max(120, ...resA.points.map(p => p.X), ...resB.points.map(p => p.X)) / 20) * 20;
    const W = 720, H = 310, padL = 48, padR = 24, padT = 22, padB = 34;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const xPos = m => padL + (m / 12) * plotW;
    const yPos = val => padT + plotH - (val / maxY) * plotH;
    const pathA = resA.points.map((p, i) => `${i ? 'L' : 'M'}${xPos(p.month).toFixed(1)},${yPos(p.X).toFixed(1)}`).join(' ');
    const pathB = resB.points.map((p, i) => `${i ? 'L' : 'M'}${xPos(p.month).toFixed(1)},${yPos(p.X).toFixed(1)}`).join(' ');
    const y100 = yPos(100);
    const yTicks = [0, maxY * 0.25, maxY * 0.5, maxY * 0.75, maxY];
    const mA = resA.points[simHoverMonth], mB = resB.points[simHoverMonth];

    const sliderCard = (k, title, colVar) => {
      const s = simState[k], r = k === 'A' ? resA : resB;
      return `
        <div class="editorial-card" style="margin:0;border-top:3px solid ${colVar};">
          <div class="editorial-card-title"><span>${title}</span><span style="color:${colVar};font-family:var(--font-num);">${r.label} · ${r.end.toFixed(2)}</span></div>
          <div class="control-group"><label class="control-label"><span>输入质量 q</span><span>${s.Q}%</span></label><input type="range" data-sim="${k}:Q" min="0" max="100" step="1" value="${s.Q}" /></div>
          <div class="control-group"><label class="control-label"><span>AI 杠杆 L</span><span>${s.L.toFixed(1)}x</span></label><input type="range" data-sim="${k}:L" min="1" max="4" step="0.1" value="${s.L}" /></div>
          <div class="control-group"><label class="control-label"><span>资产沉淀率 r</span><span>${s.R}%</span></label><input type="range" data-sim="${k}:R" min="0" max="100" step="1" value="${s.R}" /></div>
          <div class="control-group" style="margin-bottom:6px;"><label class="control-label"><span>平衡回路阻力 b</span><span>${s.B}%</span></label><input type="range" data-sim="${k}:B" min="0" max="100" step="1" value="${s.B}" /></div>
          <div class="control-hint">加速有利门槛 q &gt; <strong>${(r.marginal * 100).toFixed(1)}%</strong> ｜ 首月转正门槛 q* = <strong>${r.threshold >= 1 ? '≥100%' : (r.threshold * 100).toFixed(1) + '%'}</strong></div>
        </div>
      `;
    };

    $('#wbBody').innerHTML = `
      <div class="wb-panel">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:16px;">
          <div>
            <h2 class="wb-h2">系统回路模拟器：飞轮 vs 漩涡（12 个月复利推演）</h2>
            <p class="muted" style="margin:0;">反直觉实验：<strong>把 AI 杠杆从 1 倍提到 3 倍，一年后一定更好吗？</strong> 调低输入质量 q，观察低质量流程如何被加速拖进漩涡。</p>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            <button class="chip" id="simCopyAB">复制 A 到 B</button>
            <button class="chip" id="simBoth1x">两组改为 1 倍杠杆</button>
            <button class="chip" id="simReset">恢复默认</button>
          </div>
        </div>

        <div class="grid-2" style="margin-bottom:16px;">
          ${sliderCard('A', '情景 A（实线 · 高质量输入）', 'var(--cobalt)')}
          ${sliderCard('B', '情景 B（虚线 · 低质量输入）', 'var(--accent)')}
        </div>

        <div class="chart-box">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;font-size:13.5px;font-weight:700;margin-bottom:8px;gap:8px;">
            <div>
              <span style="color:var(--cobalt);">● A 末月：${resA.end.toFixed(2)}</span> &nbsp;|&nbsp;
              <span style="color:var(--accent);">■ B 末月：${resB.end.toFixed(2)}</span> &nbsp;|&nbsp;
              <span style="color:var(--ink);">末月差距：${gap >= 0 ? '+' : ''}${gap.toFixed(2)}</span>
            </div>
            <span class="muted" style="font-weight:500;">点击节点查看单月 4 项分解（当前：第 ${simHoverMonth} 月）</span>
          </div>
          <svg class="svg-chart" viewBox="0 0 ${W} ${H}">
            ${yTicks.map(v => `<line x1="${padL}" y1="${yPos(v)}" x2="${W - padR}" y2="${yPos(v)}" stroke="var(--line-strong)" stroke-width="1"/><text x="${padL - 8}" y="${yPos(v) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${v.toFixed(0)}</text>`).join('')}
            <line x1="${padL}" y1="${y100}" x2="${W - padR}" y2="${y100}" stroke="var(--ok)" stroke-width="1.4" stroke-dasharray="5 4"/>
            ${resA.points.map(p => `<text x="${xPos(p.month)}" y="${H - 10}" text-anchor="middle" font-size="11" fill="${p.month === simHoverMonth ? 'var(--cobalt)' : 'var(--muted)'}" font-weight="${p.month === simHoverMonth ? '700' : '400'}">${p.month}月</text>`).join('')}
            <path d="${pathA}" fill="none" stroke="var(--cobalt)" stroke-width="3"/>
            <path d="${pathB}" fill="none" stroke="var(--accent)" stroke-width="3" stroke-dasharray="7 5"/>
            ${resA.points.map(p => `<circle cx="${xPos(p.month)}" cy="${yPos(p.X)}" r="${p.month === simHoverMonth ? 6 : 4}" fill="var(--cobalt)" stroke="var(--surface)" stroke-width="1.5" style="cursor:pointer;" data-sim-month="${p.month}"/>`).join('')}
            ${resB.points.map(p => `<rect x="${xPos(p.month) - (p.month === simHoverMonth ? 5.5 : 3.5)}" y="${yPos(p.X) - (p.month === simHoverMonth ? 5.5 : 3.5)}" width="${p.month === simHoverMonth ? 11 : 7}" height="${p.month === simHoverMonth ? 11 : 7}" fill="var(--accent)" stroke="var(--surface)" stroke-width="1.5" style="cursor:pointer;" data-sim-month="${p.month}"/>`).join('')}
          </svg>
          <div class="grid-2" style="margin-top:12px;">
            <div class="editorial-card" style="margin:0;background:var(--surface);">
              <strong style="color:var(--cobalt);">情景 A · 第 ${simHoverMonth} 月（${mA.X.toFixed(2)}）</strong>
              ${simHoverMonth === 0 ? '<div class="muted">初始基线 100.00</div>' : `<div style="font-size:12.5px;margin-top:6px;">复用 R₁ +${(mA.gain * 100).toFixed(2)}% ｜ 返工 R₂ -${(mA.rework * 100).toFixed(2)}% ｜ 约束 B -${(mA.capacity * 100).toFixed(2)}% ｜ 失效 -1.00% ｜ 净增速 <strong>${(mA.g * 100).toFixed(2)}%</strong></div>`}
            </div>
            <div class="editorial-card" style="margin:0;background:var(--surface);">
              <strong style="color:var(--accent);">情景 B · 第 ${simHoverMonth} 月（${mB.X.toFixed(2)}）</strong>
              ${simHoverMonth === 0 ? '<div class="muted">初始基线 100.00</div>' : `<div style="font-size:12.5px;margin-top:6px;">复用 R₁ +${(mB.gain * 100).toFixed(2)}% ｜ 返工 R₂ -${(mB.rework * 100).toFixed(2)}% ｜ 约束 B -${(mB.capacity * 100).toFixed(2)}% ｜ 失效 -1.00% ｜ 净增速 <strong>${(mB.g * 100).toFixed(2)}%</strong></div>`}
            </div>
          </div>
        </div>
      </div>
    `;

    $$('[data-sim]').forEach(el => {
      el.oninput = () => {
        const [k, f] = el.dataset.sim.split(':');
        simState[k][f] = f === 'L' ? parseFloat(el.value) : parseInt(el.value, 10);
        renderFlywheelWb();
      };
    });
    $$('[data-sim-month]').forEach(el => el.onclick = () => { simHoverMonth = parseInt(el.dataset.simMonth, 10); renderFlywheelWb(); });
    $('#simCopyAB').onclick = () => { simState.B = { ...simState.A }; renderFlywheelWb(); showToast('已复制 A 到 B'); };
    $('#simBoth1x').onclick = () => { simState.A.L = 1.0; simState.B.L = 1.0; renderFlywheelWb(); showToast('两组杠杆均设为 1.0x'); };
    $('#simReset').onclick = () => { simState.A = { Q: 80, L: 3.0, R: 75, B: 50 }; simState.B = { Q: 40, L: 3.0, R: 75, B: 50 }; simHoverMonth = 12; renderFlywheelWb(); };
  }

  function renderKgWb() {
    const nodes = BUNDLE.cross_cutting.A19.knowledge_graph_nodes;
    const edges = BUNDLE.cross_cutting.A19.knowledge_graph_edges;
    const groups = [...new Set(nodes.map(n => n.group))];
    const palette = ['#2563EB', '#059669', '#EA580C', '#DC2626', '#7C3AED', '#0891B2'];
    const colorOf = g => palette[groups.indexOf(g) % palette.length];
    const W = 740, H = 500, cx = W / 2, cy = H / 2, rx = 285, ry = 195;
    const pos = {};
    nodes.forEach((n, i) => {
      const ang = (i / nodes.length) * Math.PI * 2 - Math.PI / 2;
      pos[n.id] = { x: cx + rx * Math.cos(ang), y: cy + ry * Math.sin(ang) };
    });
    if (!selectedKgNode || !nodes.find(n => n.id === selectedKgNode)) selectedKgNode = nodes[0].id;
    const activeNode = nodes.find(n => n.id === selectedKgNode);
    const relEdges = edges.filter(e => e.from === selectedKgNode || e.to === selectedKgNode);
    const relIds = new Set([selectedKgNode, ...relEdges.flatMap(e => [e.from, e.to])]);

    $('#wbBody').innerHTML = `
      <div class="wb-panel">
        <h2 class="wb-h2">核心概念因果知识图谱（${nodes.length} 节点 · ${edges.length} 因果边）</h2>
        <p class="muted" style="margin:0 0 16px;">点击任意概念节点，高亮它的上下游因果链条与底层解释</p>
        <div class="kg-wrap">
          <div class="chart-box" style="padding:8px;">
            <svg class="svg-chart" viewBox="0 0 ${W} ${H}">
              <defs><marker id="arrow" viewBox="0 0 10 10" refX="22" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="var(--cobalt)"/></marker></defs>
              ${edges.map(e => {
                const p1 = pos[e.from], p2 = pos[e.to]; if (!p1 || !p2) return '';
                const isRel = e.from === selectedKgNode || e.to === selectedKgNode;
                return `<line x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" stroke="${isRel ? 'var(--cobalt)' : 'var(--line-strong)'}" stroke-width="${isRel ? 2.4 : 1}" opacity="${isRel ? 0.95 : 0.4}" ${isRel ? 'marker-end="url(#arrow)"' : ''}/>`;
              }).join('')}
              ${nodes.map(n => {
                const p = pos[n.id], isSel = n.id === selectedKgNode, isRel = relIds.has(n.id), col = colorOf(n.group);
                return `<g class="kg-node" data-kg-id="${esc(n.id)}" opacity="${isRel ? 1 : 0.35}"><circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${isSel ? 18 : 13}" fill="${col}" stroke="${isSel ? 'var(--ink)' : 'var(--surface)'}" stroke-width="${isSel ? 3 : 2}"/><text x="${p.x.toFixed(1)}" y="${(p.y + (p.y > cy ? 28 : -20)).toFixed(1)}" text-anchor="middle" font-size="${isSel ? 12.5 : 11}" font-weight="${isSel ? 700 : 500}" fill="var(--ink)">${esc(n.label)}</text></g>`;
              }).join('')}
            </svg>
          </div>
          <div class="editorial-card" style="margin:0;">
            <div style="font-size:12px;font-weight:700;color:${colorOf(activeNode.group)};margin-bottom:4px;">${esc(activeNode.group)}</div>
            <h3 style="font-family:var(--font-serif);margin:0 0 8px;color:var(--ink);">${esc(activeNode.label)}</h3>
            <p style="font-size:14px;margin:0 0 14px;line-height:1.75;">${renderInlineMarkdown(activeNode.summary)}</p>
            <div style="font-size:12px;font-weight:700;color:var(--muted);margin-bottom:6px;">关联因果链（${relEdges.length}）</div>
            ${relEdges.map(e => {
              const otherId = e.from === selectedKgNode ? e.to : e.from;
              const other = nodes.find(x => x.id === otherId);
              return `<button class="toc-item" data-kg-id="${esc(otherId)}" style="border:1px solid var(--line);background:var(--surface);margin-bottom:6px;"><span class="toc-num">${e.from === selectedKgNode ? '→' : '←'}</span><span class="toc-text"><strong>${esc(e.relation)}</strong> · ${esc(other?.label || otherId)}</span></button>`;
            }).join('')}
          </div>
        </div>
      </div>
    `;
    $$('[data-kg-id]').forEach(el => el.onclick = () => { selectedKgNode = el.dataset.kgId; renderKgWb(); });
  }

  function renderPlaybookWb() {
    const personas = BUNDLE.cross_cutting.A18.personas;
    const p = personas[activePersonaIdx] || personas[0];
    const allItems = [
      ...p.actions_30d.map((txt, i) => ({ key: `${p.id}_30_${i}`, group: '30', text: txt.replace(/^\[[ xX]?\]\s*/, '') })),
      ...p.actions_90d.map((txt, i) => ({ key: `${p.id}_90_${i}`, group: '90', text: txt.replace(/^\[[ xX]?\]\s*/, '') }))
    ];
    const doneCount = allItems.filter(it => checklistState[it.key]).length;
    const pct = allItems.length ? Math.round((doneCount / allItems.length) * 100) : 0;

    $('#wbBody').innerHTML = `
      <div class="wb-panel">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px;">
          <div>
            <h2 class="wb-h2">6 类角色专属 30/90 天落地行动清单</h2>
            <p class="muted" style="margin:0;">勾选进度自动存入本地浏览器，支持一键导出 Markdown 个人复盘计划</p>
          </div>
          <button class="pill-btn pill-btn-dark btn-xs" id="exportPlaybookBtn">导出复盘清单 (.md)</button>
        </div>

        <div class="wb-nav">
          ${personas.map((per, i) => `<button class="chip ${i === activePersonaIdx ? 'active' : ''}" data-persona="${i}">${esc(per.name)}</button>`).join('')}
        </div>

        <div class="callout-box info" style="margin-bottom:14px;">
          <strong>痛点画像：</strong>${renderInlineMarkdown(p.pain_point)}<br/>
          <strong>底层诊断：</strong>${renderInlineMarkdown(p.core_diagnosis)}
        </div>

        <div class="grid-2" style="margin-bottom:16px;">
          <div class="editorial-card" style="margin:0;border-left:3.5px solid var(--cobalt);"><strong>守底盘（80%）</strong><p style="margin:6px 0 0;font-size:14px;line-height:1.72;">${renderInlineMarkdown(p.barbell_base)}</p></div>
          <div class="editorial-card" style="margin:0;border-left:3.5px solid var(--accent);"><strong>探索仓（20%）</strong><p style="margin:6px 0 0;font-size:14px;line-height:1.72;">${renderInlineMarkdown(p.barbell_explore)}</p></div>
        </div>

        <div style="margin:14px 0 18px;">
          <div style="display:flex;justify-content:space-between;font-size:13px;font-weight:700;margin-bottom:6px;">
            <span>当前角色执行进度：${doneCount} / ${allItems.length}</span><span style="color:var(--ok);">${pct}%</span>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%;"></div></div>
        </div>

        <div class="grid-2">
          <div>
            <h3 style="font-family:var(--font-serif);color:var(--ink);">未来 30 天（止血与立基线）</h3>
            ${allItems.filter(x => x.group === '30').map(it => `<label class="check-item ${checklistState[it.key] ? 'done' : ''}"><input type="checkbox" data-ck="${esc(it.key)}" ${checklistState[it.key] ? 'checked' : ''}/><span style="font-size:14px;line-height:1.68;">${renderInlineMarkdown(it.text)}</span></label>`).join('')}
          </div>
          <div>
            <h3 style="font-family:var(--font-serif);color:var(--ink);">未来 90 天（沉淀可带走资产）</h3>
            ${allItems.filter(x => x.group === '90').map(it => `<label class="check-item ${checklistState[it.key] ? 'done' : ''}"><input type="checkbox" data-ck="${esc(it.key)}" ${checklistState[it.key] ? 'checked' : ''}/><span style="font-size:14px;line-height:1.68;">${renderInlineMarkdown(it.text)}</span></label>`).join('')}
          </div>
        </div>

        <div class="callout-box danger" style="margin-top:16px;">
          <strong>2027 避坑红线：</strong>
          <ul style="margin:6px 0 0;padding-left:20px;">${p.avoid_traps.map(t => `<li>${renderInlineMarkdown(t)}</li>`).join('')}</ul>
        </div>
      </div>
    `;
    $$('[data-persona]').forEach(b => b.onclick = () => { activePersonaIdx = Number(b.dataset.persona); renderPlaybookWb(); });
    $$('[data-ck]').forEach(cb => cb.onchange = () => {
      checklistState[cb.dataset.ck] = cb.checked;
      localStorage.setItem(CHECK_STORAGE_KEY, JSON.stringify(checklistState));
      renderPlaybookWb();
    });
    $('#exportPlaybookBtn').onclick = () => {
      const md = [
        `# 2027 个人复盘行动清单｜${p.name}`,
        `> 来源：张斌教授《看见巨变，理解不变，发展自身》跨年分享会深度复盘\n`,
        `## 杠铃配置\n- 守底盘：${p.barbell_base}\n- 探索仓：${p.barbell_explore}`,
        `\n## 30 天行动\n` + allItems.filter(x => x.group === '30').map(it => `- [${checklistState[it.key] ? 'x' : ' '}] ${it.text}`).join('\n'),
        `\n## 90 天行动\n` + allItems.filter(x => x.group === '90').map(it => `- [${checklistState[it.key] ? 'x' : ' '}] ${it.text}`).join('\n'),
        `\n## 避坑红线\n` + p.avoid_traps.map(t => `- ${t}`).join('\n')
      ].join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }));
      a.download = `zhangming-2027-${p.id}.md`; a.click();
      showToast('已导出 Markdown 个人复盘清单');
    };
  }

  function renderQuizWb() {
    const qs = BUNDLE.cross_cutting.A17.questions;
    const answered = Object.keys(quizAnswers).length;
    const correctCount = qs.filter(q => quizAnswers[q.id] === q.correct_index).length;
    const codexMd = BUNDLE.frontier_reviews.codex_astra_md || '';
    const idx4 = codexMd.indexOf('## 四、硬核学习检验');
    const hardcoreMd = idx4 >= 0 ? codexMd.slice(idx4) : '';

    $('#wbBody').innerHTML = `
      <div class="wb-panel">
        <div class="wb-nav">
          <button class="chip ${activeQuizSub === 'mcq' ? 'active' : ''}" data-qsub="mcq">12 道情景选择题（已完成 ${answered}/${qs.length} · 对 ${correctCount}）</button>
          <button class="chip ${activeQuizSub === 'hardcore' ? 'active' : ''}" data-qsub="hardcore">3 道 100 分硬核决策考题（Codex）</button>
        </div>

        ${activeQuizSub === 'mcq' ? `
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
            <h2 class="wb-h2" style="margin:0;">情景应用自测</h2>
            <button class="chip" id="resetQuizBtn">重置作答</button>
          </div>
          ${qs.map((q, idx) => {
            const chosen = quizAnswers[q.id], isDone = chosen !== undefined;
            return `
              <div class="editorial-card" style="background:var(--surface);">
                <div class="editorial-card-title">
                  <span>${idx + 1}. ${renderInlineMarkdown(q.question)}</span>
                  <span style="flex:none;font-size:12px;color:var(--muted);">${esc(q.topic)} · ${esc(q.difficulty)}</span>
                </div>
                ${q.options.map((opt, oi) => {
                  let cls = 'quiz-opt';
                  if (isDone) { if (oi === q.correct_index) cls += ' correct'; else if (oi === chosen) cls += ' wrong'; }
                  return `<button class="${cls}" data-qid="${esc(q.id)}" data-oi="${oi}" ${isDone ? 'disabled' : ''}>${String.fromCharCode(65 + oi)}. ${renderInlineMarkdown(opt)}</button>`;
                }).join('')}
                ${isDone ? `
                  <div class="callout-box ${chosen === q.correct_index ? '' : 'danger'}">
                    <div style="margin-bottom:6px;"><strong>${chosen === q.correct_index ? '回答正确' : '正确答案：' + String.fromCharCode(65 + q.correct_index)}</strong> ${tsBtn(q.timestamp)}</div>
                    ${renderRichOrInline(q.explanation)}
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        ` : `<div class="md-prose">${renderMarkdown(hardcoreMd)}</div>`}
      </div>
    `;
    $$('[data-qsub]').forEach(b => b.onclick = () => { activeQuizSub = b.dataset.qsub; renderQuizWb(); });
    $$('[data-qid]').forEach(b => b.onclick = () => { quizAnswers[b.dataset.qid] = parseInt(b.dataset.oi, 10); renderQuizWb(); });
    const rb = $('#resetQuizBtn');
    if (rb) rb.onclick = () => { quizAnswers = {}; renderQuizWb(); showToast('已重置测验'); };
    renderMermaidDiagrams();
  }

  function renderGlossaryWb() {
    const a14 = BUNDLE.cross_cutting.A14;
    const q = glossaryQuery.trim().toLowerCase();
    const gloss = a14.glossary.filter(g => !q || JSON.stringify(g).toLowerCase().includes(q));
    const asr = a14.asr_corrections.filter(c => !q || JSON.stringify(c).toLowerCase().includes(q));

    $('#wbBody').innerHTML = `
      <div class="wb-panel">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:16px;">
          <h2 class="wb-h2" style="margin:0;">硬核术语词典（${gloss.length}）&amp; ASR 错字纠偏（${asr.length}）</h2>
          <input type="text" class="input" id="glossSearch" placeholder="搜索术语或错字，如 TOC、FDE、新质、大睡…" value="${esc(glossaryQuery)}" style="min-width:250px;" />
        </div>
        <div class="grid-2" style="margin-bottom:24px;">
          ${gloss.map(g => `
            <div class="editorial-card" style="margin:0;">
              <div class="editorial-card-title"><span>${renderInlineMarkdown(g.term)} <span class="muted" style="font-size:12px;font-weight:500;">· ${esc(g.category)}</span></span>${tsBtn(g.timestamp)}</div>
              <p style="margin:0 0 6px;font-size:14px;line-height:1.72;">${renderInlineMarkdown(g.plain_explanation)}</p>
              <div class="why-line"><strong>会场语境：</strong>${renderInlineMarkdown(g.meeting_context)}</div>
            </div>
          `).join('')}
        </div>
        <h3 style="font-family:var(--font-serif);color:var(--ink);">原始逐字稿 ASR 同音错别字纠偏表</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>ASR 原文错字</th><th>正确写法</th><th>时间戳</th><th>语境说明</th></tr></thead>
            <tbody>
              ${asr.map(c => `<tr><td style="color:var(--rose);font-weight:600;">${esc(c.wrong)}</td><td style="color:var(--ok);font-weight:700;">${esc(c.correct)}</td><td>${tsBtn(c.timestamp)}</td><td>${renderInlineMarkdown(c.explanation)}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
    $('#glossSearch').oninput = (e) => { glossaryQuery = e.target.value; renderGlossaryWb(); };
  }

  /* ========= Transcript & Chapter Unified Search Modal ========= */
  function openTranscript(targetTs = null, query = '') {
    const modal = $('#transcriptModal');
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    if (query) $('#transcriptSearchInput').value = query;
    renderTranscriptList($('#transcriptSearchInput').value, targetTs);
  }
  function closeTranscript() {
    $('#transcriptModal').classList.remove('open');
    $('#transcriptModal').setAttribute('aria-hidden', 'true');
  }
  function renderTranscriptList(query = '', targetTs = null) {
    if (!BUNDLE) return;
    const q = query.trim();
    const ql = q.toLowerCase();
    const blocks = BUNDLE.transcript;
    let targetIdx = -1;
    if (targetTs) {
      const targetSec = tsToSec(targetTs);
      let best = Infinity;
      blocks.forEach((b, i) => { const d = Math.abs(tsToSec(b.ts) - targetSec); if (d < best) { best = d; targetIdx = i; } });
    }
    const chHits = q ? CHAPTERS.map((c, idx) => ({ c, idx })).filter(({ c }) => {
      const hay = `${c.title} ${c.excerpt} ${c.hook} ${c.groupLabel} ${c.md || ''} ${c.data ? JSON.stringify(c.data) : ''}`.toLowerCase();
      return hay.includes(ql);
    }).slice(0, 6) : [];

    const filtered = q ? blocks.map((b, i) => ({ ...b, i })).filter(b => b.text.toLowerCase().includes(ql) || b.ts.includes(q)) : blocks.map((b, i) => ({ ...b, i }));
    $('#transcriptSearchCount').textContent = q
      ? `${chHits.length} 篇长文 · ${filtered.length} / ${blocks.length} 段原声`
      : `${filtered.length} / ${blocks.length} 段`;
    const hl = (txt) => {
      const safe = esc(txt);
      if (!q) return safe;
      return safe.replace(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'), '<mark>$1</mark>');
    };

    const chHtml = chHits.length ? `
      <div class="search-group-label">命中精读长文（点击直达）</div>
      ${chHits.map(({ c, idx }) => `
        <button type="button" class="search-ch-hit" data-modal-chapter="${idx}">
          <div class="search-ch-hit-title">${c.num} · ${hl(c.title)}</div>
          <div class="search-ch-hit-sub">${esc(c.groupLabel)} · ${esc(c.timeRange)}</div>
        </button>
      `).join('')}
      <div class="search-group-label" style="margin-top:14px;">命中会议原声逐字稿（${filtered.length} 段）</div>
    ` : '';

    $('#transcriptList').innerHTML = chHtml + filtered.map(b => `
      <div class="tx-row ${b.i === targetIdx ? 'highlight' : ''}" id="tx-row-${b.i}">
        <div class="tx-ts">⏱ [${esc(b.ts)}]</div>
        <div class="tx-text">${hl(b.text)}</div>
      </div>
    `).join('');

    $$('[data-modal-chapter]').forEach(btn => btn.onclick = () => {
      activeChapterIdx = parseInt(btn.dataset.modalChapter, 10);
      closeTranscript();
      setView('reader', true);
    });

    if (targetIdx >= 0) requestAnimationFrame(() => $(`#tx-row-${targetIdx}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }

  /* ========= View & Theme Controls ========= */
  function setView(view, scrollToMain = false) {
    activeView = view;
    $$('.nav-link').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    $$('.mode-tab').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    $$('.view-section').forEach(s => s.classList.toggle('active', s.id === 'view-' + view));
    $('#catalogFilters').style.display = view === 'catalog' ? 'flex' : 'none';
    if (view === 'catalog') renderCatalog();
    else if (view === 'reader') renderReader();
    else if (view === 'workbench') renderWorkbench();
    if (scrollToMain) $('#modeBar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('zm2027_theme_v2', theme);
    $$('[data-set-theme]').forEach(b => b.classList.toggle('active', b.dataset.setTheme === theme));
    const metaTheme = $('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#0C0F14' : theme === 'sepia' ? '#F5EFE2' : '#FAF9F6');
    }
    renderMermaidDiagrams(true);
  }

  function initEvents() {
    applyTheme(localStorage.getItem('zm2027_theme_v2') || 'light');
    $$('[data-set-theme]').forEach(b => b.onclick = () => applyTheme(b.dataset.setTheme));
    $$('[data-view]').forEach(b => b.onclick = () => setView(b.dataset.view, true));
    $$('[data-jump-view]').forEach(b => b.onclick = () => setView(b.dataset.jumpView, true));
    $('#heroStartRead').onclick = () => { activeChapterIdx = 0; setView('reader', true); };
    $('#brandHome').onclick = (e) => { e.preventDefault(); setView('catalog', false); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    $$('[data-cat-filter]').forEach(b => b.onclick = () => {
      catalogFilter = b.dataset.catFilter;
      $$('[data-cat-filter]').forEach(x => x.classList.toggle('active', x === b));
      renderCatalog();
    });

    document.addEventListener('click', (e) => {
      const chEl = e.target.closest('[data-open-chapter]');
      if (chEl) {
        activeChapterIdx = parseInt(chEl.dataset.openChapter, 10);
        setView('reader', true);
        return;
      }
      const tsEl = e.target.closest('[data-ts]');
      if (tsEl) {
        $('#transcriptSearchInput').value = '';
        openTranscript(tsEl.dataset.ts);
      }
    });

    $('#openTranscriptBtn').onclick = () => openTranscript();
    $('#closeTranscriptBtn').onclick = closeTranscript;
    $('#transcriptModal').onclick = (e) => { if (e.target.id === 'transcriptModal') closeTranscript(); };
    $('#transcriptSearchInput').oninput = (e) => renderTranscriptList(e.target.value);

    // Reading progress bar
    window.addEventListener('scroll', () => {
      const h = document.documentElement.scrollHeight - window.innerHeight;
      const pct = h > 0 ? Math.min(1, Math.max(0, window.scrollY / h)) : 0;
      $('#read-progress').style.transform = `scaleX(${pct})`;
    }, { passive: true });

    // Keyboard shortcuts: / for search, Esc to close, ArrowLeft/Right in reader
    document.addEventListener('keydown', (e) => {
      const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
      if (e.key === '/' && !inField) {
        e.preventDefault(); openTranscript(); setTimeout(() => $('#transcriptSearchInput').focus(), 40);
      } else if (e.key === 'Escape') {
        closeTranscript();
      } else if (!inField && activeView === 'reader') {
        if (e.key === 'ArrowRight' && activeChapterIdx < CHAPTERS.length - 1) { activeChapterIdx++; renderReader(); $('#modeBar')?.scrollIntoView({ behavior: 'smooth' }); }
        if (e.key === 'ArrowLeft' && activeChapterIdx > 0) { activeChapterIdx--; renderReader(); $('#modeBar')?.scrollIntoView({ behavior: 'smooth' }); }
      }
    });
  }

  async function boot() {
    initEvents();
    try {
      const res = await fetch('./data/bundle.json');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      BUNDLE = await res.json();
      buildChapters();
      $('#loadingState').style.display = 'none';
      $('#mainContent').style.display = 'block';
      renderCatalog();
    } catch (err) {
      $('#loadingState').innerHTML = `<div class="callout-box danger">载入研究数据失败：${esc(err.message)}</div>`;
    }
  }

  boot();
})();
