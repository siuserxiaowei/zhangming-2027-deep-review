(() => {
  let BUNDLE = null;
  let activeTab = 'overview';
  let activeSectionIdx = 0;
  let sectionFilter = 'all';
  let sectionQuery = '';
  let activePersonaIdx = 0;
  let activeQuoteTheme = '全部';
  let activeModelSub = 'claude';
  let activeLabSub = 'barbell';
  let activeQuizSub = 'mcq';
  let selectedKgNode = null;
  let quizAnswers = {};
  let simHoverMonth = 12;

  const CHECK_STORAGE_KEY = 'zm2027_checklist_v1';
  let checklistState = {};
  try {
    checklistState = JSON.parse(localStorage.getItem(CHECK_STORAGE_KEY) || '{}');
  } catch { checklistState = {}; }

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function tsToSec(ts) {
    const clean = String(ts || '').replace(/[\[\]]/g, '').trim();
    const parts = clean.split(':').map(Number);
    if (parts.some(Number.isNaN)) return 0;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return 0;
  }

  function tsBtn(ts) {
    if (!ts) return '';
    const clean = String(ts).replace(/[\[\]]/g, '').trim();
    const first = clean.split(/[-–—~、，,]/)[0].trim();
    return `<button type="button" class="ts-link" data-ts="${esc(first)}" title="点击溯源逐字稿原文">⏱ ${esc(clean)}</button>`;
  }

  function linkifyTimestamps(html) {
    return html.replace(/\[(\d{2}:\d{2}(?::\d{2})?)\]/g, (_, ts) => tsBtn(ts));
  }

  function showToast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 2200);
  }

  /* ========= Lightweight Markdown Renderer ========= */
  function renderMarkdown(md) {
    if (!md) return '';
    const lines = md.replace(/\r\n/g, '\n').split('\n');
    let out = [];
    let inCode = false, codeBuf = [];
    let inTable = false, tableRows = [];
    let inList = null;

    const flushList = () => {
      if (inList) { out.push(inList === 'ol' ? '</ol>' : '</ul>'); inList = null; }
    };
    const flushTable = () => {
      if (!inTable) return;
      if (tableRows.length >= 2) {
        const parseRow = r => r.replace(/^\||\|$/g, '').split('|').map(c => inlineMd(c.trim()));
        const headers = parseRow(tableRows[0]);
        const bodyRows = tableRows.slice(2).map(parseRow);
        out.push(`<div class="table-wrap"><table><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${bodyRows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      }
      tableRows = [];
      inTable = false;
    };
    const inlineMd = (s) => {
      let h = esc(s)
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
        .replace(/&lt;br&gt;/gi, '<br/>');
      return linkifyTimestamps(h);
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('```')) {
        flushList(); flushTable();
        if (!inCode) { inCode = true; codeBuf = []; }
        else { out.push(`<pre><code>${esc(codeBuf.join('\n'))}</code></pre>`); inCode = false; }
        continue;
      }
      if (inCode) { codeBuf.push(line); continue; }

      if (line.trim() === '<details>') { flushList(); flushTable(); out.push('<details>'); continue; }
      if (line.trim() === '</details>') { flushList(); flushTable(); out.push('</details>'); continue; }
      const sumM = line.trim().match(/^<summary>(.*)<\/summary>$/);
      if (sumM) { out.push(`<summary>${inlineMd(sumM[1])}</summary>`); continue; }

      if (/^\|.*\|$/.test(line.trim())) {
        flushList();
        inTable = true;
        tableRows.push(line.trim());
        continue;
      } else {
        flushTable();
      }

      if (!line.trim()) { flushList(); continue; }
      if (/^---+$/.test(line.trim())) { flushList(); out.push('<hr/>'); continue; }

      const hm = line.match(/^(#{1,4})\s+(.+)$/);
      if (hm) {
        flushList();
        const lvl = hm[1].length;
        out.push(`<h${lvl}>${inlineMd(hm[2])}</h${lvl}>`);
        continue;
      }
      if (line.startsWith('>')) {
        flushList();
        const txt = line.replace(/^>\s?/, '').replace(/^\[!(NOTE|IMPORTANT|TIP|WARNING)\]\s*/i, '<strong>$1：</strong>');
        out.push(`<blockquote>${inlineMd(txt)}</blockquote>`);
        continue;
      }
      const ulm = line.match(/^\s*[-*]\s+(.+)$/);
      if (ulm) {
        if (inList !== 'ul') { flushList(); out.push('<ul>'); inList = 'ul'; }
        out.push(`<li>${inlineMd(ulm[1])}</li>`);
        continue;
      }
      const olm = line.match(/^\s*\d+\.\s+(.+)$/);
      if (olm) {
        if (inList !== 'ol') { flushList(); out.push('<ol>'); inList = 'ol'; }
        out.push(`<li>${inlineMd(olm[1])}</li>`);
        continue;
      }
      flushList();
      out.push(`<p>${inlineMd(line)}</p>`);
    }
    flushList(); flushTable();
    return out.join('\n');
  }

  /* ========= Codex Verified Pure-JS Engines ========= */
  function diagnose({ s, d, H, h, M, l, p, a }) {
    const n = l + p + a;
    if (![s, d, H, h, M, l, p, a].every(Number.isSafeInteger) ||
      s < 0 || s > 3 || d < 1 || d > 4 ||
      h < 0 || H < h || H > 10080 || M < 0 ||
      Math.min(l, p, a) < 0 || n > 10) {
      throw new RangeError('请核对档位、预算、分钟和笔数（h ≤ H ≤ 10080，l+p+a ≤ 10）');
    }
    const target = [0, 10, 15, 20][s];
    const minutes = Math.min(h, Math.floor(H * target / 100));
    const explore = H ? minutes / H : 0;
    const yuan = H ? Number(BigInt(M) * BigInt(minutes) / BigInt(H)) : 0;
    const counts = [l, p, a], names = ['线性交付', '流量套利', '资产累积'];
    const top = Math.max(...counts);
    const leaders = n ? names.filter((_, i) => counts[i] === top) : [];
    const mode = !n ? '待验证' : top * 2 > n ? leaders[0] :
      '混合 · ' + leaders.join(' / ') + (leaders.length > 1 ? '并列' : '相对最多');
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
    return {
      n, mode, leaders, smallSample: n < 3, ownership: n ? a / n : null,
      target: target / 100, base: 1 - explore, explore, minutes, yuan,
      actions: [guard, trade, test]
    };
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

  /* ========= Tab 1: Overview ========= */
  function renderOverview() {
    const a20 = BUNDLE.cross_cutting.A20;
    const a19 = BUNDLE.cross_cutting.A19;
    const misreads = [
      {
        title: '误读 1：“紧跟国家战略” = 个人也该 All in AI / 新质赛道',
        wrong: '平台摘要：建议向新质底座靠拢，获取稀缺资源。',
        right: '原文纠偏：民营企业更多是参与外包、服务与配套，想主导难度极大；「同一个杠铃两种朝向——宏观进攻，个人守底盘」。个人进新质是在 20% 探索仓做配套，绝非 All in。',
        ts: '01:29:06'
      },
      {
        title: '误读 2：“判断力更重要” = AI 时代可以大胆做自己不擅长的事',
        wrong: '平台摘要：强调 AI 使人们能从事原本不擅长的工作，不再受限于个人技能。',
        right: '原文纠偏（完全相反！）：教授明确称这是「似是而非的结论」——“因为你不懂，谁懂？AI 懂吗？你懂得越多，AI 对你的帮助才越大。”',
        ts: '01:08:44'
      },
      {
        title: '误读 3：“资产累积” = 好好做自媒体账号、攒粉丝',
        wrong: '平台摘要：内容创作者需注重资产沉淀。',
        right: '原文纠偏：1.5 亿创作者内卷下，账号和粉丝权重只是「平台租约」；真正过三问（攒得下/带得走/归自己）的是客户名单、垂类工具产权与可复用知识库。',
        ts: '01:30:32'
      },
      {
        title: '误读 4：只要用 AI 提效了，就会带来收入增长',
        wrong: '平台摘要：强调 AI 提高工作效率与创新商业模式的潜力。',
        right: '原文纠偏：在存量竞争中，AI 放大供给反而加剧价格内卷，是「放大器」而非增长发动机；AI 压缩的是非瓶颈，核心约束仍在成交、信任与责任。',
        ts: '56:31'
      },
      {
        title: '误读 5：宁波企业更适合直接做 FDE（前线部署工程）',
        wrong: '平台摘要：强调 AI 培训与 FDE 服务在宁波企业中的应用潜力。',
        right: '原文纠偏：教授明确判断「培训比 FDE 好」，国内很多企业数字化是“一锅夹生饭”，盲目做 FDE 极易沦为低利润的长期驻场软件外包。',
        ts: '01:44:39'
      }
    ];

    const funnelWidths = [100, 72, 42, 18];

    $('#tab-overview').innerHTML = `
      <div class="card">
        <div class="card-header">
          <h2>⚡ 15 分钟极速复盘导读</h2>
          <span class="pill pill-accent">A20 总编 × Claude Opus 5.5 联合提炼</span>
        </div>
        <div class="callout">
          <strong>一句话总纲（Claude Opus 5.5）：</strong>
          AI 是快变量，只能加速非瓶颈环节；真正卡住人的瓶颈在慢变量上（人性、信任、成交、责任、制度资源）。
          所以 2027 年个人最理性的策略是：<strong>用 80% 守住存量市场里的真实交易，用 20% 押注损失有下限、收益无上限的机会，并把每次交付沉淀成带得走、归自己的资产。</strong>
        </div>
        <div class="md-prose">${renderMarkdown(a20.executive_summary_15min)}</div>
        <div class="callout callout-emerald md-prose" style="margin-top:16px;">
          <strong>整场 2.5 小时底层逻辑弧线：</strong>
          ${renderMarkdown(a20.logic_arc_narrative)}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2>🚨 独家纠偏：只看自动摘要必踩的 5 大误读</h2>
          <span class="pill pill-rose">Claude Opus 5.5 逐字稿核验发现</span>
        </div>
        <p class="muted" style="margin-top:0;">很多没参会的小伙伴只看了平台自动生成的摘要，结果把教授<strong>反讽质疑</strong>的观点当成了主张！以下 5 条已逐句回查原始逐字稿：</p>
        <div class="grid-2">
          ${misreads.map(m => `
            <div class="misread-item">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                <strong style="font-size:14.5px;">${esc(m.title)}</strong>
                ${tsBtn(m.ts)}
              </div>
              <div class="misread-wrong">❌ ${esc(m.wrong)}</div>
              <div class="misread-right">✅ ${esc(m.right)}</div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2>🧭 2 小时深度学习路线图</h2>
          <span class="pill pill-indigo">4 阶段循序渐进</span>
        </div>
        <div class="grid-4">
          ${a20.deep_study_roadmap_2h.map((st, idx) => `
            <div class="stat-card" style="display:flex;flex-direction:column;justify-content:space-between;gap:8px;">
              <div>
                <div class="pill pill-accent" style="margin-bottom:8px;">阶段 ${idx + 1} · ${esc(st.duration)}</div>
                <h3 style="font-size:15px;margin:0 0 6px;">${esc(st.stage)}</h3>
                <p class="muted" style="margin:0;font-size:13px;">${esc(st.focus)}</p>
              </div>
              <div style="font-size:12.5px;padding-top:8px;border-top:1px dashed var(--border);">
                <strong>产出：</strong>${esc(st.key_output)}
              </div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h2>🏛️ 中国经济「两套系统」宏观二分</h2>
            ${tsBtn('30:37')}
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>维度</th><th>系统一（国家战略/新质底座）</th><th>系统二（民营市场化/存量博弈）</th></tr></thead>
              <tbody>
                ${a19.two_systems_comparison.map(r => `
                  <tr>
                    <td><strong>${esc(r.dimension)}</strong></td>
                    <td>${esc(r.system_one)}</td>
                    <td>${esc(r.system_two)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2>⏳ AI 使用深度「四层漏斗」模型</h2>
            ${tsBtn('01:00:06')}
          </div>
          <p class="muted" style="margin-top:0;">不要再谈“代沟”，AI 时代真正的分化是大家处在完全不同的时间线与使用深度上：</p>
          <div class="funnel-wrap">
            ${a19.four_layer_funnel.map((f, i) => `
              <div class="funnel-row">
                <div class="funnel-bar-box">
                  <strong style="font-size:13.5px;">${esc(f.layer)}</strong>
                  <span class="pill pill-amber" style="width:fit-content;">${esc(f.share_hint)}</span>
                  <div class="funnel-bar" style="width:${funnelWidths[i] || 30}%;"></div>
                </div>
                <div style="font-size:13px;">
                  <div><strong>现状：</strong>${linkifyTimestamps(esc(f.behavior))}</div>
                  <div style="color:var(--emerald);margin-top:4px;"><strong>跃迁抓手：</strong>${esc(f.breakthrough)}</div>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2>⚙️ AI 时代的三种生产函数矩阵</h2>
          <div>
            ${tsBtn('01:09:20')}
            <button class="btn btn-sm btn-primary" data-jump="lab" style="margin-left:6px;">🧪 测测我属于哪一种</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>生产函数类型</th><th>核心瓶颈</th><th>资产归属</th><th>长期结局</th><th>典型案例</th><th>跃迁路径</th></tr></thead>
            <tbody>
              ${a19.production_functions_matrix.map(r => `
                <tr>
                  <td><strong>${esc(r.type)}</strong></td>
                  <td>${esc(r.bottleneck)}</td>
                  <td>${esc(r.asset_ownership)}</td>
                  <td>${esc(r.outcome)}</td>
                  <td>${esc(r.example)}</td>
                  <td>${esc(r.upgrade_path)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  /* ========= Tab 2: 20-Agent Sections ========= */
  function renderSections() {
    const allSecs = BUNDLE.sections;
    const filtered = allSecs.filter((s, idx) => {
      if (sectionFilter === 'part1' && idx >= 9) return false;
      if (sectionFilter === 'part2' && idx < 9) return false;
      if (sectionQuery.trim()) {
        const q = sectionQuery.trim().toLowerCase();
        const hay = JSON.stringify(s).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      $('#tab-sections').innerHTML = `
        <div class="card">
          ${renderSectionsFilterHtml()}
          <p class="muted">没有找到包含 “${esc(sectionQuery)}” 的章节，试试换一个关键词。</p>
        </div>`;
      bindSectionsEvents();
      return;
    }

    let current = filtered.find(s => s.agent_id === allSecs[activeSectionIdx]?.agent_id) || filtered[0];
    activeSectionIdx = allSecs.findIndex(s => s.agent_id === current.agent_id);

    $('#tab-sections').innerHTML = `
      ${renderSectionsFilterHtml()}
      <div class="sections-layout">
        <aside class="sections-sidebar">
          <div style="font-size:12px;font-weight:700;color:var(--text-3);padding:4px 8px 8px;">共 ${filtered.length} 个深度拆解单元</div>
          ${filtered.map(s => `
            <button class="sidebar-item ${s.agent_id === current.agent_id ? 'active' : ''}" data-sec-id="${s.agent_id}">
              <span class="sidebar-item-meta">${esc(s.agent_id)} · ${esc(s.time_range)}</span>
              <span class="sidebar-item-title">${esc(s.title)}</span>
            </button>
          `).join('')}
        </aside>

        <div>
          <div class="card">
            <div class="card-header">
              <div>
                <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px;flex-wrap:wrap;">
                  <span class="pill pill-accent">${esc(current.agent_id)} 专项研究员</span>
                  ${tsBtn(current.time_range)}
                  <span class="pill">${activeSectionIdx < 9 ? 'Part I · 主题演讲' : 'Part II · 实战答疑'}</span>
                </div>
                <h2>${esc(current.title)}</h2>
              </div>
              <div style="display:flex;gap:6px;">
                <button class="btn btn-sm btn-secondary" id="prevSecBtn" ${activeSectionIdx === 0 ? 'disabled' : ''}>← 上一节</button>
                <button class="btn btn-sm btn-secondary" id="nextSecBtn" ${activeSectionIdx === allSecs.length - 1 ? 'disabled' : ''}>下一节 →</button>
              </div>
            </div>

            <div class="callout">
              <strong>一句话核心结论：</strong>${linkifyTimestamps(esc(current.one_line_takeaway))}
            </div>
            <p style="font-size:14.5px;">${linkifyTimestamps(esc(current.core_thesis))}</p>

            <h3 style="margin-top:22px;">🔑 核心概念拆解（${current.key_concepts.length}）</h3>
            <div class="grid-2">
              ${current.key_concepts.map(c => `
                <div class="stat-card">
                  <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;margin-bottom:6px;">
                    <strong style="font-size:14.5px;color:var(--accent);">${esc(c.name)}</strong>
                    ${tsBtn(c.timestamp)}
                  </div>
                  <p style="margin:0 0 6px;font-size:13.5px;">${esc(c.definition)}</p>
                  <div style="font-size:12.5px;color:var(--text-2);"><strong>为何关键：</strong>${esc(c.why_it_matters)}</div>
                </div>
              `).join('')}
            </div>

            <h3 style="margin-top:22px;">🧠 深度逻辑推演（${current.deep_analysis_points.length}）</h3>
            ${current.deep_analysis_points.map(p => `
              <div style="border:1px solid var(--border);border-radius:10px;padding:14px 16px;margin-bottom:10px;">
                <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;margin-bottom:6px;">
                  <strong style="font-size:15px;">${esc(p.heading)}</strong>
                  ${tsBtn(p.timestamp)}
                </div>
                <p style="margin:0 0 8px;font-size:14px;">${linkifyTimestamps(esc(p.analysis))}</p>
                <div class="callout callout-emerald" style="margin:0;padding:10px 14px;font-size:13.5px;">
                  <strong>实战启示：</strong>${esc(p.practical_implication)}
                </div>
              </div>
            `).join('')}

            <h3 style="margin-top:22px;">📌 案例与现场证据（${current.cases_or_examples.length}）</h3>
            <div class="grid-2">
              ${current.cases_or_examples.map(ce => `
                <div class="misread-item">
                  <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
                    <strong>${esc(ce.name)}</strong>
                    ${tsBtn(ce.timestamp)}
                  </div>
                  <p style="margin:0;font-size:13.5px;color:var(--text-2);">${linkifyTimestamps(esc(ce.details))}</p>
                  <div style="font-size:13px;color:var(--amber);"><strong>提炼教训：</strong>${esc(ce.lesson)}</div>
                </div>
              `).join('')}
            </div>

            <h3 style="margin-top:22px;">💬 本节原话金句（${current.quotes.length}）</h3>
            <div class="grid-2">
              ${current.quotes.map(q => `
                <div class="quote-card">
                  <p class="quote-text">“${esc(q.quote)}”</p>
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                    <span class="muted" style="font-size:12.5px;">${esc(q.context)}</span>
                    ${tsBtn(q.timestamp)}
                  </div>
                </div>
              `).join('')}
            </div>

            <h3 style="margin-top:22px;">🤔 留给没参会小伙伴的自省思考题</h3>
            <ul style="padding-left:20px;margin:6px 0 0;">
              ${current.reflection_questions.map(rq => `<li style="margin-bottom:6px;font-size:14px;">${esc(rq)}</li>`).join('')}
            </ul>
          </div>
        </div>
      </div>
    `;
    bindSectionsEvents();
  }

  function renderSectionsFilterHtml() {
    return `
      <div class="filter-bar">
        <button class="sub-tab ${sectionFilter === 'all' ? 'active' : ''}" data-sfilter="all">全部 13 节</button>
        <button class="sub-tab ${sectionFilter === 'part1' ? 'active' : ''}" data-sfilter="part1">Part I · 主题演讲 (A01–A09)</button>
        <button class="sub-tab ${sectionFilter === 'part2' ? 'active' : ''}" data-sfilter="part2">Part II · 实战答疑 (A10–A13)</button>
        <input type="text" class="input" id="secSearchInput" style="flex:1;min-width:220px;" placeholder="在 13 个深度章节中搜索概念、案例或关键词…" value="${esc(sectionQuery)}" />
      </div>
    `;
  }

  function bindSectionsEvents() {
    $$('[data-sfilter]').forEach(btn => btn.onclick = () => { sectionFilter = btn.dataset.sfilter; renderSections(); });
    const inp = $('#secSearchInput');
    if (inp) inp.oninput = (e) => { sectionQuery = e.target.value; renderSections(); };
    $$('[data-sec-id]').forEach(btn => btn.onclick = () => {
      activeSectionIdx = BUNDLE.sections.findIndex(s => s.agent_id === btn.dataset.secId);
      renderSections();
      window.scrollTo({ top: 120, behavior: 'smooth' });
    });
    const prev = $('#prevSecBtn');
    const next = $('#nextSecBtn');
    if (prev) prev.onclick = () => { if (activeSectionIdx > 0) { activeSectionIdx--; renderSections(); window.scrollTo({ top: 120, behavior: 'smooth' }); } };
    if (next) next.onclick = () => { if (activeSectionIdx < BUNDLE.sections.length - 1) { activeSectionIdx++; renderSections(); window.scrollTo({ top: 120, behavior: 'smooth' }); } };
  }

  /* ========= Tab 3: Interactive Lab ========= */
  const barbellState = { guess: '线性交付', s: 3, d: 3, H: 2400, h: 360, M: 6000, l: 6, p: 2, a: 2 };
  const simState = {
    A: { Q: 80, L: 3.0, R: 75, B: 50 },
    B: { Q: 40, L: 3.0, R: 75, B: 50 }
  };

  function renderLab() {
    $('#tab-lab').innerHTML = `
      <div class="sub-tabs">
        <button class="sub-tab ${activeLabSub === 'barbell' ? 'active' : ''}" data-lab="barbell">⚖️ 实验 1：个人杠铃 &amp; 生产函数诊断仪</button>
        <button class="sub-tab ${activeLabSub === 'flywheel' ? 'active' : ''}" data-lab="flywheel">🔄 实验 2：系统回路模拟器（飞轮 vs 漩涡）</button>
        <button class="sub-tab ${activeLabSub === 'kg' ? 'active' : ''}" data-lab="kg">🕸️ 实验 3：核心概念因果知识图谱</button>
      </div>
      <div id="labContent"></div>
    `;
    $$('[data-lab]').forEach(b => b.onclick = () => { activeLabSub = b.dataset.lab; renderLab(); });

    if (activeLabSub === 'barbell') renderBarbellLab();
    else if (activeLabSub === 'flywheel') renderFlywheelLab();
    else renderKgLab();
  }

  function renderBarbellLab() {
    const presets = [
      { name: '预设1：高稳定线性交付者', v: { s: 3, d: 3, H: 2400, h: 120, M: 6000, l: 7, p: 2, a: 1 } },
      { name: '预设2：零预算流量博主', v: { s: 2, d: 4, H: 2400, h: 600, M: 0, l: 1, p: 7, a: 2 } },
      { name: '预设3：有资产但现金缺口', v: { s: 0, d: 2, H: 1800, h: 300, M: 2000, l: 0, p: 1, a: 4 } },
      { name: '预设4：线性/流量混合型', v: { s: 3, d: 3, H: 2100, h: 600, M: 3000, l: 4, p: 4, a: 2 } },
      { name: '预设5：稳健资产累积者', v: { s: 3, d: 4, H: 2400, h: 480, M: 10000, l: 2, p: 1, a: 7 } }
    ];

    $('#labContent').innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>⚖️ 个人杠铃策略 &amp; 生产函数诊断仪</h2>
            <p class="muted" style="margin:4px 0 0;">由 Codex GPT-6.3-Astra 依据逐字稿 ${tsBtn('01:09:20')} 与 ${tsBtn('01:24:35')} 设计的纯前端诊断引擎</p>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            ${presets.map((p, i) => `<button class="btn btn-sm btn-secondary" data-bpreset="${i}">${esc(p.name)}</button>`).join('')}
          </div>
        </div>

        <div class="sim-grid">
          <div style="background:var(--surface-2);padding:16px;border-radius:12px;border:1px solid var(--border);">
            <div class="control-group">
              <label class="control-label"><span>先猜一下：我以为自己主要靠什么赚钱？</span></label>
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
              <label class="control-label"><span>每周可投入工作总分钟 H</span><span id="bv_H">${barbellState.H} 分钟 (${(barbellState.H / 60).toFixed(1)}h)</span></label>
              <input type="range" id="b_H" min="0" max="4200" step="60" value="${barbellState.H}" />
            </div>

            <div class="control-group">
              <label class="control-label"><span>其中可自由调配的分钟 h (≤ H)</span><span id="bv_h">${barbellState.h} 分钟 (${(barbellState.h / 60).toFixed(1)}h)</span></label>
              <input type="range" id="b_h" min="0" max="${Math.max(barbellState.H, 60)}" step="30" value="${Math.min(barbellState.h, barbellState.H)}" />
            </div>

            <div class="control-group">
              <label class="control-label"><span>本月可自由分配预算 M（元）</span></label>
              <input type="number" class="input" id="b_M" min="0" step="500" value="${barbellState.M}" style="width:100%;" />
            </div>

            <div style="border-top:1px solid var(--border);padding-top:12px;margin-top:12px;">
              <div style="font-size:13px;font-weight:700;margin-bottom:8px;">近 90 天最近 ≤10 笔已验收业务分类（互斥计数）</div>
              <div class="grid-3" style="gap:8px;">
                <div>
                  <label class="control-label" style="font-size:12px;">线性交付 l</label>
                  <input type="number" class="input" id="b_l" min="0" max="10" value="${barbellState.l}" style="width:100%;" />
                </div>
                <div>
                  <label class="control-label" style="font-size:12px;">流量套利 p</label>
                  <input type="number" class="input" id="b_p" min="0" max="10" value="${barbellState.p}" style="width:100%;" />
                </div>
                <div>
                  <label class="control-label" style="font-size:12px;">资产累积 a</label>
                  <input type="number" class="input" id="b_a" min="0" max="10" value="${barbellState.a}" style="width:100%;" />
                </div>
              </div>
              <div class="control-hint">资产三问判定为 a：过去构建的成果已再次产生回款 + 换平台能带走 + 自己有持续受益权。</div>
            </div>
          </div>

          <div id="barbellOutput"></div>
        </div>
      </div>
    `;

    $$('[data-bpreset]').forEach(btn => btn.onclick = () => {
      Object.assign(barbellState, presets[Number(btn.dataset.bpreset)].v);
      renderBarbellLab();
    });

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
      const el = $('#' + id);
      el.addEventListener('input', update);
      el.addEventListener('change', update);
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
          <div class="stat-card">
            <div class="stat-label">诊断生产函数</div>
            <div style="font-size:20px;font-weight:800;color:var(--accent);margin-top:4px;">${esc(r.mode)}</div>
            <div class="control-hint">${r.smallSample ? '⚠️ 样本少于 3 笔，建议继续记录' : `基于近 90 天 ${r.n} 笔业务`}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">资产归属度 (a / n)</div>
            <div style="font-size:24px;font-weight:800;color:var(--emerald);margin-top:4px;">${ownerPct}</div>
            <div class="control-hint">线性 ${barbellState.l} · 流量 ${barbellState.p} · 资产 ${barbellState.a}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">探索硬上限（时间 / 预算）</div>
            <div style="font-size:18px;font-weight:800;color:var(--amber);margin-top:4px;">${r.minutes} 分钟/周 · ¥${r.yuan}/月</div>
            <div class="control-hint">其余预算至少保留 ¥${Math.max(0, barbellState.M - r.yuan)}</div>
          </div>
        </div>

        ${mismatch ? `
          <div class="callout callout-amber">
            <strong>🔍 认知校准提示：</strong>你以为自己主要靠「<strong>${esc(barbellState.guess)}</strong>」，但近 90 天真实结算记录显示你当前实际属于「<strong>${esc(r.mode)}</strong>」。这就是教授强调的“不要凭直觉判断，要用真实交易记录核对回路”。
          </div>
        ` : ''}

        <div style="margin:14px 0;">
          <div style="display:flex;justify-content:space-between;font-size:13px;font-weight:700;">
            <span>🛡️ 守底盘：${basePct}%</span>
            <span>🚀 可行探索仓：${expPct}%（稳定性目标上限 ${(r.target * 100).toFixed(0)}%）</span>
          </div>
          <div class="barbell-visual">
            <div class="barbell-base" style="width:${basePct}%;">${Number(basePct) >= 18 ? '守底盘 ' + basePct + '%' : ''}</div>
            <div class="barbell-explore" style="width:${expPct}%;">${Number(expPct) >= 12 ? '探索 ' + expPct + '%' : ''}</div>
          </div>
          <p class="control-hint">规则说明：当可自由调配时间 h 低于目标探索比例时，自动压低可行探索比例与预算上限，防止没时间执行却预付长期费用；提高 AI 使用深度 d 只改变第 3 条验证动作，不额外增加风险额度。</p>
        </div>

        <h3 style="margin-top:16px;">🎯 本周必须执行的 3 条精准行动</h3>
        <div style="display:flex;flex-direction:column;gap:10px;">
          <div class="callout" style="margin:0;"><strong>① 资源边界守卫：</strong>${esc(r.actions[0])}</div>
          <div class="callout callout-emerald" style="margin:0;"><strong>② 交易与资产动作：</strong>${esc(r.actions[1])}</div>
          <div class="callout callout-amber" style="margin:0;"><strong>③ AI 工作流验证（第 ${barbellState.d} 层）：</strong>${esc(r.actions[2])}</div>
        </div>
      `;
    } catch (err) {
      out.innerHTML = `<div class="callout callout-rose"><strong>参数超限：</strong>${esc(err.message)}</div>`;
    }
  }

  function renderFlywheelLab() {
    const resA = simulate(simState.A);
    const resB = simulate(simState.B);
    const gap = resA.end - resB.end;
    const maxY = Math.ceil(Math.max(120, ...resA.points.map(p => p.X), ...resB.points.map(p => p.X)) / 20) * 20;

    // Build SVG chart
    const W = 700, H = 310, padL = 48, padR = 24, padT = 22, padB = 34;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const xPos = m => padL + (m / 12) * plotW;
    const yPos = val => padT + plotH - (val / maxY) * plotH;

    const pathA = resA.points.map((p, i) => `${i ? 'L' : 'M'}${xPos(p.month).toFixed(1)},${yPos(p.X).toFixed(1)}`).join(' ');
    const pathB = resB.points.map((p, i) => `${i ? 'L' : 'M'}${xPos(p.month).toFixed(1)},${yPos(p.X).toFixed(1)}`).join(' ');
    const y100 = yPos(100);

    const yTicks = [0, maxY * 0.25, maxY * 0.5, maxY * 0.75, maxY];
    const mA = resA.points[simHoverMonth];
    const mB = resB.points[simHoverMonth];

    const sliderBlock = (key, title, color) => {
      const s = simState[key];
      const r = key === 'A' ? resA : resB;
      return `
        <div style="background:var(--surface-2);border:1px solid var(--border);border-radius:12px;padding:14px;border-top:3px solid ${color};">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <strong style="font-size:14.5px;">${title}</strong>
            <span class="pill" style="color:${color};">${r.label} · ${r.end.toFixed(2)}</span>
          </div>
          <div class="control-group">
            <label class="control-label"><span>输入质量 q</span><span>${s.Q}%</span></label>
            <input type="range" data-sim="${key}:Q" min="0" max="100" step="1" value="${s.Q}" />
          </div>
          <div class="control-group">
            <label class="control-label"><span>AI 杠杆 L</span><span>${s.L.toFixed(1)}x</span></label>
            <input type="range" data-sim="${key}:L" min="1" max="4" step="0.1" value="${s.L}" />
          </div>
          <div class="control-group">
            <label class="control-label"><span>资产沉淀率 r</span><span>${s.R}%</span></label>
            <input type="range" data-sim="${key}:R" min="0" max="100" step="1" value="${s.R}" />
          </div>
          <div class="control-group" style="margin-bottom:6px;">
            <label class="control-label"><span>平衡回路阻力 b</span><span>${s.B}%</span></label>
            <input type="range" data-sim="${key}:B" min="0" max="100" step="1" value="${s.B}" />
          </div>
          <div style="font-size:12px;color:var(--text-2);padding-top:8px;border-top:1px dashed var(--border);">
            AI 加速有利门槛 q &gt; <strong>${(r.marginal * 100).toFixed(1)}%</strong> ｜
            首月正增长门槛 q* = <strong>${r.threshold >= 1 ? '≥100% (无法单靠提q转正)' : (r.threshold * 100).toFixed(1) + '%'}</strong>
          </div>
        </div>
      `;
    };

    $('#labContent').innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>🔄 系统回路模拟器：飞轮 vs 漩涡（12 个月复利推演）</h2>
            <p class="muted" style="margin:4px 0 0;">先想一个反直觉问题：<strong>把 AI 杠杆从 1 倍提到 3 倍，一年后一定更好吗？</strong> 试试调低输入质量 q，看看 AI 如何把低质量流程加速拖进“漩涡”！</p>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            <button class="btn btn-sm btn-secondary" id="simCopyAB">📋 复制 A 到 B</button>
            <button class="btn btn-sm btn-secondary" id="simBoth1x">⏪ 两组都改为 1 倍杠杆</button>
            <button class="btn btn-sm btn-secondary" id="simReset">↺ 恢复默认对比</button>
          </div>
        </div>

        <div class="grid-2" style="margin-bottom:16px;">
          ${sliderBlock('A', '情景 A（实线圆点 · 默认高质量输入）', '#2563eb')}
          ${sliderBlock('B', '情景 B（虚线方点 · 默认低质量输入）', '#e11d48')}
        </div>

        <div class="chart-box">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px;">
            <div style="font-size:13.5px;font-weight:700;">
              <span style="color:#2563eb;">● 情景 A 末月：${resA.end.toFixed(2)}</span> &nbsp;|&nbsp;
              <span style="color:#e11d48;">■ 情景 B 末月：${resB.end.toFixed(2)}</span> &nbsp;|&nbsp;
              <span>末月差距 (A−B)：<strong>${gap >= 0 ? '+' : ''}${gap.toFixed(2)}</strong> 指数点</span>
            </div>
            <div style="font-size:12.5px;color:var(--text-2);">点击下方任意月份节点查看 4 项因果拆解（当前：<strong>第 ${simHoverMonth} 月</strong>）</div>
          </div>

          <svg class="svg-chart" viewBox="0 0 ${W} ${H}" aria-label="12个月系统回路对比图">
            ${yTicks.map(v => `
              <line x1="${padL}" y1="${yPos(v)}" x2="${W - padR}" y2="${yPos(v)}" stroke="var(--border)" stroke-width="1" />
              <text x="${padL - 8}" y="${yPos(v) + 4}" text-anchor="end" font-size="11" fill="var(--text-3)">${v.toFixed(0)}</text>
            `).join('')}
            <line x1="${padL}" y1="${y100}" x2="${W - padR}" y2="${y100}" stroke="var(--amber)" stroke-width="1.5" stroke-dasharray="5 4" />
            <text x="${W - padR - 4}" y="${y100 - 5}" text-anchor="end" font-size="11" fill="var(--amber)" font-weight="700">100 初始基准</text>

            ${resA.points.map(p => `
              <text x="${xPos(p.month)}" y="${H - 10}" text-anchor="middle" font-size="11" fill="${p.month === simHoverMonth ? 'var(--accent)' : 'var(--text-3)'}" font-weight="${p.month === simHoverMonth ? '700' : '400'}">${p.month}月</text>
            `).join('')}

            <path d="${pathA}" fill="none" stroke="#2563eb" stroke-width="3" />
            <path d="${pathB}" fill="none" stroke="#e11d48" stroke-width="3" stroke-dasharray="7 5" />

            ${resA.points.map(p => `
              <circle cx="${xPos(p.month)}" cy="${yPos(p.X)}" r="${p.month === simHoverMonth ? 6 : 4}" fill="#2563eb" stroke="#fff" stroke-width="1.5" style="cursor:pointer;" data-sim-month="${p.month}" />
            `).join('')}
            ${resB.points.map(p => `
              <rect x="${xPos(p.month) - (p.month === simHoverMonth ? 5.5 : 3.5)}" y="${yPos(p.X) - (p.month === simHoverMonth ? 5.5 : 3.5)}" width="${p.month === simHoverMonth ? 11 : 7}" height="${p.month === simHoverMonth ? 11 : 7}" fill="#e11d48" stroke="#fff" stroke-width="1.5" style="cursor:pointer;" data-sim-month="${p.month}" />
            `).join('')}
          </svg>

          <div class="grid-2" style="margin-top:12px;">
            <div class="stat-card" style="background:var(--surface);">
              <strong style="color:#2563eb;">情景 A · 第 ${simHoverMonth} 月分解（指数 ${mA.X.toFixed(2)}）</strong>
              ${simHoverMonth === 0 ? '<div class="muted">初始基线 X[0] = 100.00</div>' : `
                <div style="font-size:12.5px;margin-top:6px;display:grid;grid-template-columns:1fr 1fr;gap:4px;">
                  <span>成果复用 R₁：<strong>+${(mA.gain * 100).toFixed(2)}%</strong></span>
                  <span>返工侵蚀 R₂：<strong>-${(mA.rework * 100).toFixed(2)}%</strong></span>
                  <span>容量约束 B：<strong>-${(mA.capacity * 100).toFixed(2)}%</strong></span>
                  <span>自然失效：<strong>-${(mA.decay * 100).toFixed(2)}%</strong></span>
                </div>
                <div style="font-size:13px;margin-top:6px;">当月净增速 g：<strong>${(mA.g * 100).toFixed(2)}%</strong></div>
              `}
            </div>
            <div class="stat-card" style="background:var(--surface);">
              <strong style="color:#e11d48;">情景 B · 第 ${simHoverMonth} 月分解（指数 ${mB.X.toFixed(2)}）</strong>
              ${simHoverMonth === 0 ? '<div class="muted">初始基线 X[0] = 100.00</div>' : `
                <div style="font-size:12.5px;margin-top:6px;display:grid;grid-template-columns:1fr 1fr;gap:4px;">
                  <span>成果复用 R₁：<strong>+${(mB.gain * 100).toFixed(2)}%</strong></span>
                  <span>返工侵蚀 R₂：<strong>-${(mB.rework * 100).toFixed(2)}%</strong></span>
                  <span>容量约束 B：<strong>-${(mB.capacity * 100).toFixed(2)}%</strong></span>
                  <span>自然失效：<strong>-${(mB.decay * 100).toFixed(2)}%</strong></span>
                </div>
                <div style="font-size:13px;margin-top:6px;">当月净增速 g：<strong>${(mB.g * 100).toFixed(2)}%</strong></div>
              `}
            </div>
          </div>
        </div>
      </div>
    `;

    $$('[data-sim]').forEach(el => {
      el.oninput = () => {
        const [k, field] = el.dataset.sim.split(':');
        simState[k][field] = field === 'L' ? parseFloat(el.value) : parseInt(el.value, 10);
        renderFlywheelLab();
      };
    });
    $$('[data-sim-month]').forEach(el => {
      el.onclick = () => { simHoverMonth = parseInt(el.dataset.simMonth, 10); renderFlywheelLab(); };
    });
    $('#simCopyAB').onclick = () => { simState.B = { ...simState.A }; renderFlywheelLab(); showToast('已复制情景 A 参数到情景 B'); };
    $('#simBoth1x').onclick = () => { simState.A.L = 1.0; simState.B.L = 1.0; renderFlywheelLab(); showToast('已将两组杠杆都设为 1.0x，观察反事实对比'); };
    $('#simReset').onclick = () => {
      simState.A = { Q: 80, L: 3.0, R: 75, B: 50 };
      simState.B = { Q: 40, L: 3.0, R: 75, B: 50 };
      simHoverMonth = 12;
      renderFlywheelLab();
    };
  }

  function renderKgLab() {
    const nodes = BUNDLE.cross_cutting.A19.knowledge_graph_nodes;
    const edges = BUNDLE.cross_cutting.A19.knowledge_graph_edges;
    const groups = [...new Set(nodes.map(n => n.group))];
    const palette = ['#2563eb', '#059669', '#d97706', '#e11d48', '#7c3aed', '#0891b2'];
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

    $('#labContent').innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>🕸️ 全场核心概念因果知识图谱（${nodes.length} 节点 · ${edges.length} 因果边）</h2>
            <p class="muted" style="margin:4px 0 0;">点击任意概念节点，高亮它的上下游因果链条与底层解释</p>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            ${groups.map(g => `<span class="pill" style="border-color:${colorOf(g)};color:${colorOf(g)};">● ${esc(g)}</span>`).join('')}
          </div>
        </div>
        <div class="kg-wrap">
          <div class="chart-box" style="padding:8px;">
            <svg class="svg-chart" viewBox="0 0 ${W} ${H}">
              <defs>
                <marker id="arrow" viewBox="0 0 10 10" refX="22" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--accent)" />
                </marker>
              </defs>
              ${edges.map(e => {
                const p1 = pos[e.from], p2 = pos[e.to];
                if (!p1 || !p2) return '';
                const isRel = e.from === selectedKgNode || e.to === selectedKgNode;
                return `<line x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}"
                  stroke="${isRel ? 'var(--accent)' : 'var(--border)'}" stroke-width="${isRel ? 2.4 : 1}"
                  opacity="${isRel ? 0.95 : 0.45}" ${isRel ? 'marker-end="url(#arrow)"' : ''} />`;
              }).join('')}
              ${nodes.map(n => {
                const p = pos[n.id];
                const isSel = n.id === selectedKgNode;
                const isRel = relIds.has(n.id);
                const col = colorOf(n.group);
                return `
                  <g class="kg-node" data-kg-id="${esc(n.id)}" opacity="${isRel ? 1 : 0.35}">
                    <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${isSel ? 18 : 13}" fill="${col}" stroke="${isSel ? 'var(--text)' : '#fff'}" stroke-width="${isSel ? 3 : 2}" />
                    <text x="${p.x.toFixed(1)}" y="${(p.y + (p.y > cy ? 28 : -20)).toFixed(1)}" text-anchor="middle" font-size="${isSel ? 12.5 : 11}" font-weight="${isSel ? 700 : 500}" fill="var(--text)">${esc(n.label)}</text>
                  </g>
                `;
              }).join('')}
            </svg>
          </div>

          <div class="stat-card" style="background:var(--surface);">
            <span class="pill" style="color:${colorOf(activeNode.group)};border-color:${colorOf(activeNode.group)};margin-bottom:8px;">${esc(activeNode.group)}</span>
            <h3 style="margin:0 0 8px;">${esc(activeNode.label)}</h3>
            <p style="font-size:13.5px;margin:0 0 14px;">${linkifyTimestamps(esc(activeNode.summary))}</p>
            <div style="font-size:12.5px;font-weight:700;color:var(--text-3);margin-bottom:6px;">直接关联因果链（${relEdges.length}）</div>
            <div style="display:flex;flex-direction:column;gap:6px;">
              ${relEdges.map(e => {
                const otherId = e.from === selectedKgNode ? e.to : e.from;
                const other = nodes.find(x => x.id === otherId);
                const dir = e.from === selectedKgNode ? '→' : '←';
                return `
                  <button class="sidebar-item" data-kg-id="${esc(otherId)}" style="border:1px solid var(--border);padding:7px 9px;">
                    <span style="font-size:12px;color:var(--accent);font-weight:700;">${dir} ${esc(e.relation)}</span>
                    <span style="font-size:13px;">${esc(other?.label || otherId)}</span>
                  </button>
                `;
              }).join('')}
            </div>
          </div>
        </div>
      </div>
    `;
    $$('[data-kg-id]').forEach(el => el.onclick = () => { selectedKgNode = el.dataset.kgId; renderKgLab(); });
  }

  /* ========= Tab 4: 7 Real Q&A Cases ========= */
  function renderCases() {
    const cases = [
      {
        id: '01', ts: '01:38:17', title: 'AI 培训与出海：先保国内回款还是冲海外？',
        who: 'B 端 AIGC 交付 / 广告文旅影片转型线下培训者',
        pain: '担心国内培训红利窗口缩短，纠结先保现金流还是转海外市场。',
        diag: '两件事可以并行：「国内先坐稳，海外开始发展」。用项目式学习（PBL）承接真实企业交付任务；入门课红利衰减后，真正值钱的是能直接创造商业价值的垂类工具/能力。',
        method: '保留国内班次守底盘，把一场工作坊拆成带验收条件的实战项目；用同一套获准展示的样片向海外细分客群试售，比较回款、返工与本地化支持成本。',
        trap: '报名量 ≠ 课后交付力，海外点赞 ≠ 本地化付费能力；未验证海外付费前切勿撤掉国内班次。'
      },
      {
        id: '02', ts: '01:42:27', title: '宁波制造、瓷器手工与 FDE 服务陷阱',
        who: '宁波本地企服探索者 + 流量型自媒体 + 家族手工艺资源',
        pain: '想做前线部署工程（FDE）服务传统工厂，也想用 AI 做瓷器电商，不知客户到底买什么。',
        diag: '教授明确判断「培训比 FDE 好」！国内很多传统企业数字化是“一锅夹生饭”，数据口径未统一时做 FDE 极易沦为低利驻场外包。瓷器则需先分清“帮卖”还是“帮提效”，走电商与分布式出海。',
        method: '进厂先让销售、生产、财务对同一张订单独立对账，先卖“字段对齐+培训”；瓷器单算单件损益表（含破损补发与履约），两条线分别验收。',
        trap: '未明确数据口径、负责人和验收标准前，绝不承诺全流程 AI 效果；绝不用内容热度倒推压库存。'
      },
      {
        id: '03', ts: '01:48:14', title: '硬件初创面对两家 VC 的融资博弈',
        who: '杭州娱乐情绪类 AI 硬件创始人（无清北/大厂背书，线下 SOP 论证期）',
        pain: '一家早期雪中送炭但未出资，一家名气大刚约面谈；同时纠结是否花 10 万元请顾问。',
        diag: '先完成情绪闭环（剥离“雪中送炭”情结与名校滤镜），再用谈判三维度推进：1）布局（摸清 BATNA 最佳替代方案、底线、ZOPA 可达成区间）；2）交易设计；3）讨价还价。同时多谈几家。',
        method: '先算自筹能走到哪一步（BATNA），要求两家书面写清到账日、里程碑、资源兑现与决策权；把顾问费拆成可验收阶段，核对是否挤占打样现金。',
        trap: '口头兴趣、陪跑、约谈都不算到账；不要把早期鼓励自动折成永久股权，也不要在情绪开环时签字。'
      },
      {
        id: '04', ts: '02:00:03', title: '低能量状态与斯多葛主义突围',
        who: '自述“低精力/苟着”的群友',
        pain: '看了很多信息与观点，但起不来、找不到方向，无法形成个人增长飞轮。',
        diag: '先区分个人与环境，借斯多葛主义的「角色（given role）、目的、责任」缩小选择面；情绪反刍时主动中断，通过换环境、交流试做、身体活动（徒步）重启能量。',
        method: '选一件当下认可的小责任（如帮同伴改一页草稿），写明截止时间与反馈对象；下次只换一个地点或搭档，记录启动阻力。',
        trap: '不要给精力低打道德分，也不要把“角色责任”异化成新的过量承诺。'
      },
      {
        id: '05', ts: '02:03:47', title: '上海体制内职场困境与 AI 副业探索',
        who: '非上海籍贯/非本地高校的上海体制内员工，曾为腾时间调岗现被领导召回',
        pain: '卖时间与做流量都缺优势，纠结要不要重建与直属领导的关系，同时想做 AI 副业。',
        diag: '教授干脆表态：「直接抱领导大腿，毫无疑问」——先接住体制内现有的合作与信任资源稳住底盘；探索 AI 副业时去功利化、找乐趣、扩大社交面打破信息差与认知差。',
        method: '把“重建关系”落到一件可验收的本职任务上；个人 AI 实验单独记账（时间、成本、复购），先核对岗位合规与利益冲突红线。',
        trap: '单位数据、职务便利和服务对象绝不进入个人副业；一次调岗也不等于自动晋升，仍需持续积累可带走的能力。'
      },
      {
        id: '06', ts: '02:06:55', title: '浙大设计保研天花板 → 银发 AI 硬件跃迁',
        who: '浙大软件学院人机交互研一学生（设计保研工作室年规模估 300–500 万）',
        pain: '保研细分客群太窄、分润后留才难，想让已升学学员继续合作却触顶。',
        diag: '教授判断其底盘已足够厚，「一定要去做一些尝试了」：别“一只羊反复薅”，保留 80% 现金流，拿 20% 扩大客群并把审美与设计思维产品化。<strong>（主持人补充）</strong>可结合政策导向的“银发经济 AI 硬件”切入。',
        method: '把设计能力落到老人可独立完成的一个高频任务，先用纸模/现成设备同时访谈使用者、照护者与付款人，拿到试用承诺后再决定是否开模打样。',
        trap: '300–500 万仅为讨论中的客群量级估算，非净利；切忌跳过真实需求验证直接重资产量产硬件。'
      },
      {
        id: '07', ts: '02:17:47', title: '小学奥数老师的 AI 提效与个人工具资产化',
        who: '计划转行的小学奥数/竞赛教师，已尝试做错题变式练习工具',
        pain: '家长直接拍照就能让大模型出题，担心自己写工具落入“杠铃中间地带”。',
        diag: '<strong>（主持人先谈）</strong>用 AI 批改提效并让教学成果可见；<strong>（教授核心解法）</strong>不要只做单向出题，而是把家长和孩子放进同一个「家庭端」跟进错题、增强粘性——即便将来转行，这套能持续起作用的工具也是「留得住」的个人资产。',
        method: '让孩子先口述错因、家长只看追问提示，隔周换题独立复测；分开追踪批改省时、家庭复用率与独立答对率，沉淀自己的原创错因规则与测试集。',
        trap: '家长代答会污染掌握率；儿童隐私、原机构题库与账号代码在权属未明前不能直接当作个人资产带走。'
      }
    ];

    $('#tab-cases').innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>🎯 7 大真实答疑现场深度诊断室</h2>
            <p class="muted" style="margin:4px 0 0;">融合 A10–A13 专项拆解 × Codex GPT-6.3-Astra 诊断矩阵（严格区分教授原话与主持人补充）</p>
          </div>
          ${tsBtn('01:36:38')}
        </div>
        <div class="callout callout-amber">
          <strong>万能自检三问（Codex 总结）：</strong>
          ① 如果明天停止获客，现有交付还能维持多久？
          ② 客户这笔钱究竟购买了哪一步可验收结果？
          ③ 今天这个动作会改变下一轮的起点吗？
        </div>
      </div>

      <div class="grid-2">
        ${cases.map(c => `
          <div class="card" style="margin-bottom:0;display:flex;flex-direction:column;gap:10px;">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
              <div>
                <span class="pill pill-indigo">案例 ${c.id}</span>
                <h3 style="margin:6px 0 2px;font-size:16.5px;">${esc(c.title)}</h3>
                <div class="muted" style="font-size:12.5px;">画像：${esc(c.who)}</div>
              </div>
              ${tsBtn(c.ts)}
            </div>
            <div style="font-size:13.5px;"><strong>核心卡点：</strong>${esc(c.pain)}</div>
            <div class="callout" style="margin:0;padding:10px 14px;font-size:13.5px;"><strong>底层诊断：</strong>${c.diag}</div>
            <div class="callout callout-emerald" style="margin:0;padding:10px 14px;font-size:13.5px;"><strong>可迁移方法论：</strong>${esc(c.method)}</div>
            <div class="callout callout-rose" style="margin:0;padding:10px 14px;font-size:13.5px;"><strong>避坑红线：</strong>${esc(c.trap)}</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  /* ========= Tab 5: Contrarian Insights & Quotes ========= */
  function renderInsights() {
    const insights = BUNDLE.cross_cutting.A16.insights;
    const quotes = BUNDLE.cross_cutting.A15.quotes;
    const themes = ['全部', ...new Set(quotes.map(q => q.theme))];
    const visibleQuotes = activeQuoteTheme === '全部' ? quotes : quotes.filter(q => q.theme === activeQuoteTheme);

    $('#tab-insights').innerHTML = `
      <div class="card">
        <div class="card-header">
          <h2>⚡ 10 大反共识洞见与认知颠覆（A16）</h2>
          <span class="pill pill-amber">破除常识幻觉 · 附辩证补充</span>
        </div>
        <div class="grid-2">
          ${insights.map((ins, i) => `
            <div class="misread-item">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                <strong style="font-size:15px;">${i + 1}. ${esc(ins.title)}</strong>
                ${tsBtn(ins.timestamp)}
              </div>
              <div style="font-size:13.5px;color:var(--rose);"><strong>常见误区：</strong>${esc(ins.common_myth)}</div>
              <div style="font-size:13.5px;color:var(--text);"><strong>教授洞见：</strong>${esc(ins.professors_view)}</div>
              <div style="font-size:13px;color:var(--text-2);background:var(--surface-2);padding:8px 10px;border-radius:8px;">
                <strong>⚖️ 辩证补充：</strong>${esc(ins.dialectical_note)}
              </div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2>💎 24 条高光原话金句墙（A15）</h2>
          <div class="sub-tabs" style="margin:0;">
            ${themes.map(t => `<button class="sub-tab ${t === activeQuoteTheme ? 'active' : ''}" data-qtheme="${esc(t)}">${esc(t)}</button>`).join('')}
          </div>
        </div>
        <div class="grid-2">
          ${visibleQuotes.map(q => `
            <div class="quote-card">
              <div>
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                  <span class="pill pill-accent">${esc(q.theme)}</span>
                  ${tsBtn(q.timestamp)}
                </div>
                <p class="quote-text">“${esc(q.quote)}”</p>
                <p class="muted" style="margin:10px 0 0;font-size:13px;">${esc(q.deep_meaning)}</p>
              </div>
              <div style="display:flex;justify-content:flex-end;">
                <button class="btn btn-sm btn-ghost" data-copy-quote="${esc(q.quote + ' —— 张鸣教授 [' + q.timestamp + ']')}">📋 复制金句</button>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;

    $$('[data-qtheme]').forEach(b => b.onclick = () => { activeQuoteTheme = b.dataset.qtheme; renderInsights(); });
    $$('[data-copy-quote]').forEach(b => b.onclick = () => {
      navigator.clipboard?.writeText(b.dataset.copyQuote);
      showToast('已复制金句到剪贴板！');
    });
  }

  /* ========= Tab 6: Playbook & Checklist ========= */
  function renderPlaybook() {
    const personas = BUNDLE.cross_cutting.A18.personas;
    const p = personas[activePersonaIdx] || personas[0];
    const allItems = [
      ...p.actions_30d.map((txt, i) => ({ key: `${p.id}_30_${i}`, group: '30', text: txt.replace(/^\[[ xX]?\]\s*/, '') })),
      ...p.actions_90d.map((txt, i) => ({ key: `${p.id}_90_${i}`, group: '90', text: txt.replace(/^\[[ xX]?\]\s*/, '') }))
    ];
    const doneCount = allItems.filter(it => checklistState[it.key]).length;
    const pct = allItems.length ? Math.round((doneCount / allItems.length) * 100) : 0;

    $('#tab-playbook').innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>🗺️ 6 类角色专属 30/90 天落地行动清单（A18）</h2>
            <p class="muted" style="margin:4px 0 0;">选择最贴近你的现状，勾选进度自动保存在本地浏览器，并可一键导出 Markdown 个人复盘计划</p>
          </div>
          <button class="btn btn-primary btn-sm" id="exportPlaybookBtn">⬇️ 导出我的复盘清单 (.md)</button>
        </div>

        <div class="sub-tabs">
          ${personas.map((per, i) => `
            <button class="sub-tab ${i === activePersonaIdx ? 'active' : ''}" data-persona="${i}">${esc(per.name)}</button>
          `).join('')}
        </div>

        <div class="callout">
          <strong>痛点画像：</strong>${esc(p.pain_point)}<br/>
          <strong>底层诊断：</strong>${esc(p.core_diagnosis)}
        </div>

        <div class="grid-2" style="margin:14px 0;">
          <div class="stat-card" style="border-left:4px solid var(--accent);">
            <strong style="color:var(--accent);">🛡️ 杠铃底盘（80% 守住什么）</strong>
            <p style="margin:6px 0 0;font-size:13.5px;">${esc(p.barbell_base)}</p>
          </div>
          <div class="stat-card" style="border-left:4px solid var(--amber);">
            <strong style="color:var(--amber);">🚀 杠铃探索仓（20% 试什么）</strong>
            <p style="margin:6px 0 0;font-size:13.5px;">${esc(p.barbell_explore)}</p>
          </div>
        </div>

        <div style="margin:16px 0;">
          <div style="display:flex;justify-content:space-between;font-size:13px;font-weight:700;margin-bottom:6px;">
            <span>当前角色执行进度：${doneCount} / ${allItems.length} 项</span>
            <span style="color:var(--emerald);">${pct}%</span>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%;"></div></div>
        </div>

        <div class="grid-2">
          <div>
            <h3>📅 未来 30 天（止血与立基线）</h3>
            ${allItems.filter(x => x.group === '30').map(it => `
              <label class="check-item ${checklistState[it.key] ? 'done' : ''}">
                <input type="checkbox" data-ck="${esc(it.key)}" ${checklistState[it.key] ? 'checked' : ''} />
                <span style="font-size:13.5px;">${esc(it.text)}</span>
              </label>
            `).join('')}
          </div>
          <div>
            <h3>🚀 未来 90 天（沉淀可带走资产）</h3>
            ${allItems.filter(x => x.group === '90').map(it => `
              <label class="check-item ${checklistState[it.key] ? 'done' : ''}">
                <input type="checkbox" data-ck="${esc(it.key)}" ${checklistState[it.key] ? 'checked' : ''} />
                <span style="font-size:13.5px;">${esc(it.text)}</span>
              </label>
            `).join('')}
          </div>
        </div>

        <div class="callout callout-rose" style="margin-top:16px;">
          <strong>🚫 本角色 2027 绝对避坑红线：</strong>
          <ul style="margin:6px 0 0;padding-left:20px;">
            ${p.avoid_traps.map(t => `<li>${esc(t)}</li>`).join('')}
          </ul>
        </div>
      </div>
    `;

    $$('[data-persona]').forEach(b => b.onclick = () => { activePersonaIdx = Number(b.dataset.persona); renderPlaybook(); });
    $$('[data-ck]').forEach(cb => cb.onchange = () => {
      checklistState[cb.dataset.ck] = cb.checked;
      localStorage.setItem(CHECK_STORAGE_KEY, JSON.stringify(checklistState));
      renderPlaybook();
    });
    $('#exportPlaybookBtn').onclick = () => {
      const md = [
        `# 2027 个人复盘行动清单｜${p.name}`,
        `> 来源：张鸣教授《看见巨变，理解不变，发展自身》跨年分享会深度学习复盘\n`,
        `## 核心诊断\n- 痛点：${p.pain_point}\n- 诊断：${p.core_diagnosis}`,
        `\n## 杠铃配置\n- 守底盘（80%）：${p.barbell_base}\n- 探索仓（20%）：${p.barbell_explore}`,
        `\n## 30 天行动清单\n` + allItems.filter(x => x.group === '30').map(it => `- [${checklistState[it.key] ? 'x' : ' '}] ${it.text}`).join('\n'),
        `\n## 90 天行动清单\n` + allItems.filter(x => x.group === '90').map(it => `- [${checklistState[it.key] ? 'x' : ' '}] ${it.text}`).join('\n'),
        `\n## 避坑红线\n` + p.avoid_traps.map(t => `- ❌ ${t}`).join('\n')
      ].join('\n');
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `zhangming-2027-${p.id}.md`; a.click();
      URL.revokeObjectURL(url);
      showToast('已导出 Markdown 个人复盘清单！');
    };
  }

  /* ========= Tab 7: Quiz & Hardcore Cases ========= */
  function renderQuiz() {
    const qs = BUNDLE.cross_cutting.A17.questions;
    const answered = Object.keys(quizAnswers).length;
    const correctCount = qs.filter(q => quizAnswers[q.id] === q.correct_index).length;

    // Extract section 4 (hardcore cases) from Codex review
    const codexMd = BUNDLE.frontier_reviews.codex_astra_md || '';
    const idx4 = codexMd.indexOf('## 四、硬核学习检验');
    const hardcoreMd = idx4 >= 0 ? codexMd.slice(idx4) : '';

    $('#tab-quiz').innerHTML = `
      <div class="sub-tabs">
        <button class="sub-tab ${activeQuizSub === 'mcq' ? 'active' : ''}" data-qsub="mcq">📝 12 道情景选择题（即时判分 · A17）</button>
        <button class="sub-tab ${activeQuizSub === 'hardcore' ? 'active' : ''}" data-qsub="hardcore">🔥 3 道 100 分硬核决策案例题（Codex GPT-6.3-Astra）</button>
      </div>

      ${activeQuizSub === 'mcq' ? `
        <div class="card">
          <div class="card-header">
            <div>
              <h2>📝 情景应用自测考场（已完成 ${answered}/${qs.length} · 正确 ${correctCount} 题）</h2>
              <p class="muted" style="margin:4px 0 0;">检验你是否真正吃透了系统动力学、两套系统、生产函数与谈判三维</p>
            </div>
            <button class="btn btn-sm btn-secondary" id="resetQuizBtn">↺ 重置所有作答</button>
          </div>
          <div class="progress-track" style="margin-bottom:18px;">
            <div class="progress-fill" style="width:${Math.round((answered / qs.length) * 100)}%;"></div>
          </div>

          ${qs.map((q, idx) => {
            const chosen = quizAnswers[q.id];
            const isDone = chosen !== undefined;
            return `
              <div style="border:1px solid var(--border);border-radius:12px;padding:18px;margin-bottom:14px;background:var(--surface);">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap;">
                  <div style="display:flex;gap:6px;align-items:center;">
                    <span class="pill pill-accent">第 ${idx + 1} 题</span>
                    <span class="pill">${esc(q.topic)}</span>
                    <span class="pill pill-amber">${esc(q.difficulty)}</span>
                  </div>
                  ${isDone ? tsBtn(q.timestamp) : ''}
                </div>
                <p style="font-weight:700;font-size:15px;margin:0 0 12px;">${esc(q.question)}</p>
                ${q.options.map((opt, oi) => {
                  let cls = 'quiz-opt';
                  if (isDone) {
                    if (oi === q.correct_index) cls += ' correct';
                    else if (oi === chosen) cls += ' wrong';
                  }
                  return `<button class="${cls}" data-qid="${esc(q.id)}" data-oi="${oi}" ${isDone ? 'disabled' : ''}>${String.fromCharCode(65 + oi)}. ${esc(opt)}</button>`;
                }).join('')}
                ${isDone ? `
                  <div class="callout ${chosen === q.correct_index ? 'callout-emerald' : 'callout-rose'}" style="margin-top:10px;margin-bottom:0;">
                    <strong>${chosen === q.correct_index ? '✅ 回答正确！' : '❌ 回答有偏差，正确答案是 ' + String.fromCharCode(65 + q.correct_index)}</strong><br/>
                    ${linkifyTimestamps(esc(q.explanation))}
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      ` : `
        <div class="card md-prose">
          <div class="pill pill-indigo" style="margin-bottom:10px;">Codex GPT-6.3-Astra 出品 · 建议先自己写一页纸决策单，再展开参考答案与评分标准</div>
          ${renderMarkdown(hardcoreMd)}
        </div>
      `}
    `;

    $$('[data-qsub]').forEach(b => b.onclick = () => { activeQuizSub = b.dataset.qsub; renderQuiz(); });
    $$('[data-qid]').forEach(b => b.onclick = () => {
      quizAnswers[b.dataset.qid] = parseInt(b.dataset.oi, 10);
      renderQuiz();
    });
    const resetBtn = $('#resetQuizBtn');
    if (resetBtn) resetBtn.onclick = () => { quizAnswers = {}; renderQuiz(); showToast('已重置测验记录'); };
  }

  /* ========= Tab 8: Multi-Model Reviews & Glossary ========= */
  let glossaryQuery = '';
  function renderModels() {
    const a14 = BUNDLE.cross_cutting.A14;
    const a20 = BUNDLE.cross_cutting.A20;

    $('#tab-models').innerHTML = `
      <div class="card" style="padding:18px 22px;">
        <div class="grid-3">
          ${BUNDLE.meta.models_used.map(m => `
            <div class="stat-card">
              <div class="pill pill-accent" style="margin-bottom:6px;">${m.count} Agent</div>
              <strong style="display:block;font-size:15px;">${esc(m.engine)}</strong>
              <p class="muted" style="margin:4px 0 0;font-size:12.5px;">${esc(m.role)}</p>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="sub-tabs">
        <button class="sub-tab ${activeModelSub === 'claude' ? 'active' : ''}" data-msub="claude">🟣 Claude Opus 5.5 战略深评全文</button>
        <button class="sub-tab ${activeModelSub === 'codex' ? 'active' : ''}" data-msub="codex">🟢 Codex GPT-6.3-Astra 定量架构全文</button>
        <button class="sub-tab ${activeModelSub === 'blindspots' ? 'active' : ''}" data-msub="blindspots">⚖️ A20 批判性盲区（5 条）</button>
        <button class="sub-tab ${activeModelSub === 'glossary' ? 'active' : ''}" data-msub="glossary">📖 A14 术语词典 (25) &amp; ASR 纠偏 (20)</button>
      </div>

      <div id="modelsBody"></div>
    `;

    $$('[data-msub]').forEach(b => b.onclick = () => { activeModelSub = b.dataset.msub; renderModels(); });

    const body = $('#modelsBody');
    if (activeModelSub === 'claude') {
      body.innerHTML = `<div class="card md-prose">${renderMarkdown(BUNDLE.frontier_reviews.claude_opus_md)}</div>`;
    } else if (activeModelSub === 'codex') {
      body.innerHTML = `<div class="card md-prose">${renderMarkdown(BUNDLE.frontier_reviews.codex_astra_md)}</div>`;
    } else if (activeModelSub === 'blindspots') {
      body.innerHTML = `
        <div class="card">
          <h2>⚖️ 保持独立判断：整场演讲的 5 个批判性盲区与延伸思考（A20）</h2>
          ${a20.critical_blindspots.map((b, i) => `
            <div class="misread-item" style="margin-bottom:12px;">
              <strong style="font-size:15.5px;">${i + 1}. ${esc(b.blindspot)}</strong>
              <div style="font-size:13.5px;color:var(--amber);"><strong>为什么值得警惕：</strong>${esc(b.why_it_matters)}</div>
              <div style="font-size:13.5px;color:var(--emerald);"><strong>平衡视角与补丁：</strong>${esc(b.balanced_perspective)}</div>
            </div>
          `).join('')}
        </div>
      `;
    } else {
      const q = glossaryQuery.trim().toLowerCase();
      const gloss = a14.glossary.filter(g => !q || JSON.stringify(g).toLowerCase().includes(q));
      const asr = a14.asr_corrections.filter(c => !q || JSON.stringify(c).toLowerCase().includes(q));
      body.innerHTML = `
        <div class="card">
          <div class="card-header">
            <h2>📖 硬核术语词典（${gloss.length}）&amp; 语音转写 ASR 纠偏表（${asr.length}）</h2>
            <input type="text" class="input" id="glossSearch" placeholder="搜索术语或错别字，如：TOC、FDE、新质、大睡…" value="${esc(glossaryQuery)}" style="min-width:260px;" />
          </div>
          <h3>1. 核心理论与商业术语词典</h3>
          <div class="grid-2" style="margin-bottom:22px;">
            ${gloss.map(g => `
              <div class="stat-card">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:6px;">
                  <div><strong style="color:var(--accent);font-size:15px;">${esc(g.term)}</strong> <span class="pill" style="margin-left:4px;">${esc(g.category)}</span></div>
                  ${tsBtn(g.timestamp)}
                </div>
                <p style="margin:0 0 6px;font-size:13.5px;">${esc(g.plain_explanation)}</p>
                <div class="muted" style="font-size:12.5px;"><strong>会场语境：</strong>${esc(g.meeting_context)}</div>
              </div>
            `).join('')}
          </div>

          <h3>2. 原始逐字稿 ASR 同音错别字纠偏表</h3>
          <div class="table-wrap">
            <table>
              <thead><tr><th>ASR 原文错字</th><th>正确写法</th><th>时间戳</th><th>语境说明</th></tr></thead>
              <tbody>
                ${asr.map(c => `
                  <tr>
                    <td style="color:var(--rose);font-weight:600;">${esc(c.wrong)}</td>
                    <td style="color:var(--emerald);font-weight:700;">${esc(c.correct)}</td>
                    <td>${tsBtn(c.timestamp)}</td>
                    <td>${esc(c.explanation)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
      $('#glossSearch').oninput = (e) => { glossaryQuery = e.target.value; renderModels(); };
    }
  }

  /* ========= Transcript Modal Drawer ========= */
  function openTranscript(targetTs = null, query = '') {
    const modal = $('#transcriptModal');
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    const input = $('#transcriptSearchInput');
    if (query) input.value = query;
    renderTranscriptList(input.value, targetTs);
  }

  function closeTranscript() {
    const modal = $('#transcriptModal');
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  }

  function renderTranscriptList(query = '', targetTs = null) {
    if (!BUNDLE) return;
    const list = $('#transcriptList');
    const q = query.trim();
    const blocks = BUNDLE.transcript;
    let targetIdx = -1;

    if (targetTs) {
      const targetSec = tsToSec(targetTs);
      let bestDiff = Infinity;
      blocks.forEach((b, i) => {
        const diff = Math.abs(tsToSec(b.ts) - targetSec);
        if (diff < bestDiff) { bestDiff = diff; targetIdx = i; }
      });
    }

    const filtered = q
      ? blocks.map((b, i) => ({ ...b, i })).filter(b => b.text.toLowerCase().includes(q.toLowerCase()) || b.ts.includes(q))
      : blocks.map((b, i) => ({ ...b, i }));

    $('#transcriptSearchCount').textContent = `显示 ${filtered.length} / ${blocks.length} 段`;

    const hl = (txt) => {
      const safe = esc(txt);
      if (!q) return safe;
      const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
      return safe.replace(re, '<mark>$1</mark>');
    };

    list.innerHTML = filtered.map(b => `
      <div class="tx-row ${b.i === targetIdx ? 'highlight' : ''}" id="tx-row-${b.i}">
        <div class="tx-ts">⏱ [${esc(b.ts)}]</div>
        <div class="tx-text">${hl(b.text)}</div>
      </div>
    `).join('');

    if (targetIdx >= 0) {
      requestAnimationFrame(() => {
        const el = $(`#tx-row-${targetIdx}`);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
  }

  /* ========= Tab Switching & Global Events ========= */
  function switchTab(tab) {
    activeTab = tab;
    $$('.nav-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    $$('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + tab));
    if (BUNDLE) {
      if (tab === 'overview' && !$('#tab-overview').innerHTML) renderOverview();
      if (tab === 'sections' && !$('#tab-sections').innerHTML) renderSections();
      if (tab === 'lab' && !$('#tab-lab').innerHTML) renderLab();
      if (tab === 'cases' && !$('#tab-cases').innerHTML) renderCases();
      if (tab === 'insights' && !$('#tab-insights').innerHTML) renderInsights();
      if (tab === 'playbook' && !$('#tab-playbook').innerHTML) renderPlaybook();
      if (tab === 'quiz' && !$('#tab-quiz').innerHTML) renderQuiz();
      if (tab === 'models' && !$('#tab-models').innerHTML) renderModels();
    }
  }

  function initEvents() {
    $$('.nav-tab').forEach(b => b.onclick = () => {
      switchTab(b.dataset.tab);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    document.addEventListener('click', (e) => {
      const jump = e.target.closest('[data-jump]');
      if (jump) {
        switchTab(jump.dataset.jump);
        window.scrollTo({ top: 0, behavior: 'smooth' });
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

    $('#brandHome').onclick = () => { switchTab('overview'); window.scrollTo({ top: 0, behavior: 'smooth' }); };

    // Theme toggle
    const savedTheme = localStorage.getItem('zm2027_theme') || 'light';
    document.documentElement.setAttribute('data-theme', savedTheme);
    $('#themeToggleBtn').textContent = savedTheme === 'dark' ? '☀️ 浅色' : '🌙 深色';
    $('#themeToggleBtn').onclick = () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('zm2027_theme', next);
      $('#themeToggleBtn').textContent = next === 'dark' ? '☀️ 浅色' : '🌙 深色';
    };

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) {
        e.preventDefault();
        openTranscript();
        setTimeout(() => $('#transcriptSearchInput').focus(), 50);
      } else if (e.key === 'Escape') {
        closeTranscript();
      }
    });
  }

  async function boot() {
    initEvents();
    try {
      const res = await fetch('./data/bundle.json');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      BUNDLE = await res.json();
      $('#loadingState').style.display = 'none';
      renderOverview();
    } catch (err) {
      $('#loadingState').innerHTML = `<div class="callout callout-rose">加载研究数据失败：${esc(err.message)}。请通过 HTTP 服务器或 GitHub Pages 访问本页面。</div>`;
    }
  }

  boot();
})();
