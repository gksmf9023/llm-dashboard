/* LLM 모델 대시보드 — 순수 JavaScript (빌드 없음) */
(function () {
  'use strict';

  var PROVIDER_ORDER = ['OpenAI', 'Anthropic', 'Google', 'Meta', 'xAI', 'DeepSeek', 'Mistral', 'Qwen (Alibaba)'];
  var LATEST_COUNT = 8;
  var PAGE_SIZE = window.matchMedia && matchMedia('(max-width: 720px)').matches ? 20 : 60;
  var NEW_DAYS = 30;
  var EXCLUDED_VARIANT_RE = /:(batch|tee)$/;

  function isExcludedVariant(model) {
    return Boolean(model && typeof model.id === 'string' && EXCLUDED_VARIANT_RE.test(model.id));
  }

  var state = {
    models: [],
    meta: null,
    bench: null,
    sortKey: 'created',
    sortDir: 'desc',
    search: '',
    provider: '',
    limit: PAGE_SIZE,
    chart: null,
  };

  var $ = function (id) { return document.getElementById(id); };

  /* ---------- 포맷 ---------- */
  var intFmt = new Intl.NumberFormat('ko-KR');
  function fmtPrice(n) {
    if (n === null || n === undefined || !isFinite(n)) return '–';
    if (n === 0) return '무료';
    var digits = n < 0.01 ? 4 : n < 0.1 ? 3 : 2;
    return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: digits });
  }
  function fmtInt(n) { return n === null || n === undefined || !isFinite(n) ? '–' : intFmt.format(n); }
  function fmtCtx(n) { return n ? fmtInt(n) : '–'; }
  function fmtCtxShort(n) {
    if (!n) return '–';
    if (n >= 1e6) return Math.round(n / 1e5) / 10 + 'M';
    if (n >= 1000) return Math.round(n / 1000) + 'K';
    return fmtInt(n);
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function safeUrl(u) { return /^https?:\/\//i.test(String(u || '')) ? String(u) : null; }
  function daysSince(dateStr) {
    if (!dateStr) return Infinity;
    return (Date.now() - new Date(dateStr + 'T00:00:00+09:00').getTime()) / 86400000;
  }
  function providerHtml(p) { return '<span class="provider" data-p="' + esc(p) + '">' + esc(p) + '</span>'; }

  /* ---------- 데이터 로드 ---------- */
  function loadJson(path) {
    return fetch(path, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error(path + ' (HTTP ' + r.status + ')');
      return r.json();
    });
  }

  function init() {
    setupTheme();
    Promise.allSettled([loadJson('data/models.json'), loadJson('data/meta.json'), loadJson('data/benchmarks.json')])
      .then(function (res) {
        var errors = [];
        if (res[0].status === 'fulfilled' && Array.isArray(res[0].value.models)) {
          state.models = res[0].value.models.filter(function (m) { return !isExcludedVariant(m); });
        } else errors.push('모델 데이터');
        if (res[1].status === 'fulfilled') state.meta = res[1].value; else errors.push('메타 정보');
        if (res[2].status === 'fulfilled') state.bench = res[2].value; else errors.push('벤치마크 데이터');

        if (errors.length) {
          var el = $('load-error');
          el.textContent = errors.join(', ') + '를 불러오지 못했습니다. ' +
            (location.protocol === 'file:' ? '파일을 직접 열면 브라우저가 JSON 로드를 막습니다. README의 로컬 실행 방법(간단한 웹 서버)을 참고하세요.' : '잠시 후 다시 시도해 주세요.');
          el.hidden = false;
        }
        renderMeta();
        renderLatest();
        setupTable();
        renderTable();
        setupChart();
        renderBench();
      });
  }

  /* ---------- 테마 ---------- */
  function effectiveTheme() {
    var t = document.documentElement.getAttribute('data-theme');
    if (t) return t;
    return window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function updateThemeButton() {
    var dark = effectiveTheme() === 'dark';
    $('theme-toggle').setAttribute('aria-label', dark ? '라이트 모드로 전환' : '다크 모드로 전환');
    $('theme-toggle').title = dark ? '라이트 모드로 전환' : '다크 모드로 전환';
  }
  function setupTheme() {
    updateThemeButton();
    $('theme-toggle').addEventListener('click', function () {
      var next = effectiveTheme() === 'dark' ? 'light' : 'dark';
      var systemDark = window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
      // 시스템 설정과 같아지면 강제값을 지우고 다시 시스템을 따름
      if ((next === 'dark') === systemDark) {
        document.documentElement.removeAttribute('data-theme');
        try { localStorage.removeItem('theme'); } catch (e) {}
      } else {
        document.documentElement.setAttribute('data-theme', next);
        try { localStorage.setItem('theme', next); } catch (e) {}
      }
      updateThemeButton();
      renderChart();
    });
    if (window.matchMedia) {
      var mq = matchMedia('(prefers-color-scheme: dark)');
      var onChange = function () { updateThemeButton(); renderChart(); };
      if (mq.addEventListener) mq.addEventListener('change', onChange); else if (mq.addListener) mq.addListener(onChange);
    }
  }

  /* ---------- (1) 메타 ---------- */
  function renderMeta() {
    var m = state.meta;
    $('meta-updated').textContent = m && m.lastUpdatedKST ? m.lastUpdatedKST : '–';
    if (m && m.lastUpdated) $('meta-updated').setAttribute('title', m.lastUpdated);
    $('meta-count').textContent = state.models.length ? fmtInt(state.models.length) + '개' : '–';
    var sources = (m && m.sources) || [];
    if (sources.length) {
      var html = sources.map(function (s) {
        var u = safeUrl(s.docs || s.url);
        return u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(s.name) + '</a>' : esc(s.name);
      }).join(', ');
      $('meta-source').innerHTML = html;
      $('footer-sources').innerHTML = html;
    }
    $('sample-banner').hidden = !(m && m.isSample);
  }

  /* ---------- (2) 최신 모델 ---------- */
  function renderLatest() {
    var list = state.models.slice().sort(function (a, b) {
      return String(b.created || '').localeCompare(String(a.created || ''));
    }).slice(0, LATEST_COUNT);
    if (!list.length) { $('latest-cards').innerHTML = '<p class="muted">표시할 모델이 없습니다.</p>'; return; }
    $('latest-cards').innerHTML = list.map(function (m) {
      var isNew = daysSince(m.created) <= NEW_DAYS;
      return '<article class="model-card">' +
        '<div class="card-top">' + providerHtml(m.provider) +
          (isNew ? '<span class="badge-new">NEW</span>' : '<span class="num">' + esc(m.created || '') + '</span>') +
        '</div>' +
        '<div><h3>' + esc(m.name) + (m.hasFreeVariant ? '<span class="badge-free">무료 버전 있음</span>' : '') + '</h3>' +
          '<div class="model-id">' + esc(m.id) + '</div></div>' +
        (m.description ? '<p class="desc" lang="en">' + esc(m.description) + '</p>' : '') +
        '<dl class="stats">' +
          '<div><dt>입력 /1M</dt><dd>' + fmtPrice(m.inputPrice) + '</dd></div>' +
          '<div><dt>출력 /1M</dt><dd>' + fmtPrice(m.outputPrice) + '</dd></div>' +
          '<div><dt>컨텍스트</dt><dd title="' + esc(fmtCtx(m.contextLength)) + ' 토큰">' + fmtCtxShort(m.contextLength) + '</dd></div>' +
        '</dl>' +
        (isNew ? '<div class="muted num" style="font-size:.78rem">등록일 ' + esc(m.created) + '</div>' : '') +
      '</article>';
    }).join('');
  }

  /* ---------- (3) 가격 비교표 ---------- */
  function setupTable() {
    var providers = PROVIDER_ORDER.filter(function (p) {
      return state.models.some(function (m) { return m.provider === p; });
    });
    state.models.forEach(function (m) { if (providers.indexOf(m.provider) < 0) providers.push(m.provider); });
    var sel = $('provider-filter');
    providers.forEach(function (p) {
      var n = state.models.filter(function (m) { return m.provider === p; }).length;
      var o = document.createElement('option');
      o.value = p; o.textContent = p + ' (' + n + ')';
      sel.appendChild(o);
    });

    var timer;
    $('search').addEventListener('input', function (e) {
      clearTimeout(timer);
      timer = setTimeout(function () { state.search = e.target.value.trim().toLowerCase(); state.limit = PAGE_SIZE; renderTable(); }, 120);
    });
    sel.addEventListener('change', function (e) { state.provider = e.target.value; state.limit = PAGE_SIZE; renderTable(); });

    document.querySelectorAll('#price-table th[data-key] button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.parentElement.getAttribute('data-key');
        if (state.sortKey === key) state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        else { state.sortKey = key; state.sortDir = (key === 'created' || key === 'contextLength') ? 'desc' : 'asc'; }
        syncMobileSort();
        renderTable();
      });
    });
    $('mobile-sort').addEventListener('change', function (e) {
      var parts = e.target.value.split(':');
      state.sortKey = parts[0]; state.sortDir = parts[1];
      renderTable();
    });
    $('show-more').addEventListener('click', function () { state.limit += PAGE_SIZE; renderTable(); });
  }

  function syncMobileSort() {
    var v = state.sortKey + ':' + state.sortDir;
    var sel = $('mobile-sort');
    var has = Array.prototype.some.call(sel.options, function (o) { return o.value === v; });
    if (!has) {
      var o = document.createElement('option');
      o.value = v; o.textContent = '사용자 지정';
      sel.appendChild(o);
    }
    sel.value = v;
  }

  function compare(a, b, key, dir) {
    var va = a[key], vb = b[key];
    var na = va === null || va === undefined || va === '';
    var nb = vb === null || vb === undefined || vb === '';
    if (na && nb) return 0;
    if (na) return 1; // 빈 값은 항상 뒤로
    if (nb) return -1;
    var r = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'ko');
    return dir === 'asc' ? r : -r;
  }

  function filteredModels() {
    var q = state.search;
    return state.models.filter(function (m) {
      if (state.provider && m.provider !== state.provider) return false;
      if (q && (m.name + ' ' + m.id).toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).sort(function (a, b) {
      return compare(a, b, state.sortKey, state.sortDir) || compare(a, b, 'name', 'asc');
    });
  }

  function renderTable() {
    var rows = filteredModels();
    document.querySelectorAll('#price-table th[data-key]').forEach(function (th) {
      if (th.getAttribute('data-key') === state.sortKey) th.setAttribute('aria-sort', state.sortDir === 'asc' ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    });
    $('result-count').textContent = '총 ' + fmtInt(rows.length) + '개 모델' + (rows.length > state.limit ? ' 중 ' + fmtInt(state.limit) + '개 표시' : '');
    var shown = rows.slice(0, state.limit);
    $('price-tbody').innerHTML = shown.length ? shown.map(function (m) {
      return '<tr>' +
        '<td class="cell-provider span-2" data-label="제공사">' + providerHtml(m.provider) + '</td>' +
        '<td class="cell-model span-2" data-label="모델명"><span class="name">' + esc(m.name) + '</span>' +
          (m.hasFreeVariant ? '<span class="badge-free">무료 버전</span>' : '') +
          '<span class="model-id">' + esc(m.id) + '</span></td>' +
        '<td class="num" data-label="입력가 (/1M)">' + fmtPrice(m.inputPrice) + '</td>' +
        '<td class="num" data-label="출력가 (/1M)">' + fmtPrice(m.outputPrice) + '</td>' +
        '<td class="num" data-label="컨텍스트 (토큰)">' + fmtCtx(m.contextLength) + '</td>' +
        '<td class="num" data-label="등록일">' + esc(m.created || '–') + '</td>' +
      '</tr>';
    }).join('') : '<tr class="empty-row"><td colspan="6">조건에 맞는 모델이 없습니다.</td></tr>';
    $('show-more').hidden = rows.length <= state.limit;
  }

  /* ---------- (4) 차트 ---------- */
  function setupChart() {
    ['chart-per-provider', 'chart-sort', 'chart-log'].forEach(function (id) {
      $(id).addEventListener('change', renderChart);
    });
    var resizeTimer;
    window.addEventListener('resize', function () { clearTimeout(resizeTimer); resizeTimer = setTimeout(renderChart, 200); });
    renderChart();
  }

  function chartModels() {
    var per = Number($('chart-per-provider').value) || 2;
    var picked = [];
    PROVIDER_ORDER.forEach(function (p) {
      state.models.filter(function (m) { return m.provider === p && m.inputPrice > 0 && m.outputPrice > 0; })
        .sort(function (a, b) { return String(b.created || '').localeCompare(String(a.created || '')); })
        .slice(0, per)
        .forEach(function (m) { picked.push(m); });
    });
    var sort = $('chart-sort').value;
    if (sort === 'output') picked.sort(function (a, b) { return b.outputPrice - a.outputPrice; });
    if (sort === 'input') picked.sort(function (a, b) { return b.inputPrice - a.inputPrice; });
    return picked;
  }

  function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  var lastChartKey = '';
  function renderChart() {
    var legend = $('chart-legend');
    if (!window.Chart) {
      if (document.readyState === 'complete') {
        $('chart-fallback').hidden = false;
        $('chart-box').hidden = true;
        if (legend) legend.hidden = true;
      }
      return;
    }
    $('chart-fallback').hidden = true;
    $('chart-box').hidden = false;
    if (legend) legend.hidden = false;
    var models = chartModels();
    var mobile = window.innerWidth <= 720;
    var key = [models.length, $('chart-per-provider').value, $('chart-sort').value, $('chart-log').checked, effectiveTheme(), mobile].join('|');
    if (key === lastChartKey && state.chart) return;
    lastChartKey = key;

    var box = $('chart-box');
    box.style.height = Math.max(240, models.length * (mobile ? 40 : 36) + 60) + 'px';
    var log = $('chart-log').checked;
    var text2 = cssVar('--text-2'), grid = cssVar('--grid'), surface = cssVar('--surface');

    var data = {
      labels: models.map(function (m) { return mobile && m.name.length > 22 ? m.name.slice(0, 21) + '…' : m.name; }),
      datasets: [
        { label: '입력가', data: models.map(function (m) { return m.inputPrice; }), backgroundColor: cssVar('--series-input') },
        { label: '출력가', data: models.map(function (m) { return m.outputPrice; }), backgroundColor: cssVar('--series-output') },
      ],
    };
    data.datasets.forEach(function (d) {
      d.borderRadius = 4; d.borderSkipped = 'start'; d.borderWidth = 0;
      d.barPercentage = 0.82; d.categoryPercentage = 0.72; d.maxBarThickness = 14;
    });

    if (state.chart) state.chart.destroy();
    state.chart = new Chart($('price-chart'), {
      type: 'bar',
      data: data,
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 250 },
        interaction: { mode: 'index', intersect: false, axis: 'y' },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: surface, titleColor: cssVar('--text'), bodyColor: text2,
            borderColor: cssVar('--border-strong'), borderWidth: 1, padding: 10, boxPadding: 4,
            callbacks: {
              title: function (items) { var m = models[items[0].dataIndex]; return m.name + ' · ' + m.provider; },
              label: function (c) { return ' ' + c.dataset.label + ': ' + fmtPrice(c.raw) + ' / 1M 토큰'; },
            },
          },
        },
        scales: {
          x: {
            type: log ? 'logarithmic' : 'linear',
            beginAtZero: !log,
            grid: { color: grid, drawTicks: false },
            border: { display: false },
            ticks: {
              color: text2, padding: 6, maxTicksLimit: mobile ? 5 : 8,
              callback: function (v) {
                if (log) { var e = Math.log10(v); if (Math.abs(e - Math.round(e)) > 1e-9) return ''; }
                return '$' + Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
              },
            },
            title: { display: !mobile, text: 'USD / 1M 토큰', color: text2 },
          },
          y: {
            grid: { display: false },
            border: { color: cssVar('--border-strong') },
            ticks: { color: text2, autoSkip: false, font: { size: mobile ? 11 : 12 } },
          },
        },
      },
    });
  }
  window.addEventListener('load', function () { if (!state.chart) renderChart(); });

  /* ---------- (5) 벤치마크 ---------- */
  function renderBench() {
    var b = state.bench;
    var defs = (b && Array.isArray(b.benchmarks)) ? b.benchmarks : [];
    var entries = (b && Array.isArray(b.entries)) ? b.entries : [];

    $('bench-thead').innerHTML = '<tr><th scope="col">모델</th><th scope="col">설명</th>' +
      defs.map(function (d) { return '<th scope="col" class="num" title="' + esc(d.description || '') + '">' + esc(d.name) + '</th>'; }).join('') +
      '<th scope="col" class="num">기준일</th><th scope="col">출처</th></tr>';

    if (!entries.length) {
      $('bench-tbody').innerHTML = '<tr class="empty-row"><td colspan="' + (defs.length + 4) + '">등록된 벤치마크가 없습니다.</td></tr>';
    } else {
      $('bench-tbody').innerHTML = entries.map(function (e) {
        var scores = e.scores || {};
        var url = safeUrl(e.sourceUrl);
        var price = state.models.find(function (m) { return m.id === e.modelId; });
        var oddScores = defs.length % 2 === 1;
        return '<tr>' +
          '<td class="cell-model span-2" data-label="모델"><span class="name">' + esc(e.modelName || e.modelId) + '</span>' +
            '<span class="model-id">' + (e.provider ? esc(e.provider) + ' · ' : '') + esc(e.modelId || '') + '</span>' +
            (price ? '<span class="model-id">입력 ' + fmtPrice(price.inputPrice) + ' · 출력 ' + fmtPrice(price.outputPrice) + ' /1M</span>' : '') +
          '</td>' +
          '<td class="bench-summary span-2" data-label="설명">' + esc(e.summary || '') +
            (e.note ? '<div class="muted" style="font-size:.78rem">' + esc(e.note) + '</div>' : '') + '</td>' +
          defs.map(function (d, idx) {
            var v = scores[d.key];
            var has = typeof v === 'number' && isFinite(v);
            var spanCls = (oddScores && idx === defs.length - 1) ? ' span-2' : '';
            return '<td class="num' + spanCls + '" data-label="' + esc(d.name) + '">' +
              (has ? esc(v.toLocaleString('en-US', { maximumFractionDigits: 1 })) + (d.unit ? esc(d.unit) : '') : '<span class="score-empty" title="미입력">–</span>') +
              '</td>';
          }).join('') +
          '<td class="num" data-label="기준일">' + esc(e.asOf || '–') + '</td>' +
          '<td data-label="출처">' + (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener">출처 보기</a>' : '–') + '</td>' +
        '</tr>';
      }).join('');
    }

    $('bench-defs').innerHTML = defs.map(function (d) {
      var u = safeUrl(d.url);
      return '<li><strong>' + (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(d.name) + '</a>' : esc(d.name)) + '</strong> — ' + esc(d.description || '') + '</li>';
    }).join('');
    if (b && b.updatedAt) $('bench-desc').insertAdjacentHTML('beforeend', ' (파일 수정일: ' + esc(b.updatedAt) + ')');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
