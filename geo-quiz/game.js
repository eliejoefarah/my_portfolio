/* ===================================================================
   /game — Lebanon geography quiz. All UI text is Arabic.
   Map data is pre-projected SVG path data built by
   tools/build_lebanon_geo.py (geo-quiz/data/*.json).
   No dependencies.
   =================================================================== */
(function () {
  'use strict';

  const DATA_URL = 'geo-quiz/data/';
  const FILES = { lebanon: 'lebanon.json', munis: 'baladiyat.json', beirut: 'beirut.json', towns: 'towns.json' };
  const NS = 'http://www.w3.org/2000/svg';
  const PAPER = '#f0ede1';
  // region tints are mixed toward the earlier, beiger paper: they keep their strength on the whiter one
  const TINT_BASE = '#e1dcc3';
  const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Arabic-Indic digits, grouped with the Arabic comma «،» instead of U+066C
  const numFmt = (opts) => {
    const f = new Intl.NumberFormat('ar-LB-u-nu-arab', opts);
    return { format: (n) => f.format(n).replace(/\u066C/g, '،') };
  };
  const nf = numFmt();
  const nf1 = numFmt({ maximumFractionDigits: 1 });
  const nf2 = numFmt({ maximumFractionDigits: 2 });

  // Hues from city_maps/quarter_colors.json, used as faint tints over the paper.
  const GOV_COLORS = {
    beirut: '#C14500', jabal: '#0d8b8f', kj: '#632381', north: '#323f9a', akkar: '#053f0d',
    beqaa: '#b5096b', bh: '#56260b', south: '#FFA203', nabatieh: '#889807',
  };
  const QUARTER_COLORS = {
    'Marfaa': '#0d8b8f', 'Zuqaq El-Blat': '#632381', 'Achrafieh': '#889807', 'Dar El-Mreisseh': '#323f9a',
    'Mousaitbeh': '#FFA203', 'Rmeil': '#323f9a', 'Mina El-Hosn': '#053f0d', 'Bachoura': '#56260b',
    'Saifi': '#b5096b', 'Ras Beirut': '#8A0000', 'Mazraa': '#053f0d', 'Medawar': '#C14500',
  };
  const TIERS = [
    { key: 'easy', label: 'سهل', base: 50 },
    { key: 'medium', label: 'متوسط', base: 100 },
    { key: 'hard', label: 'صعب', base: 500 },
    { key: 'all', label: 'الكل', base: Infinity },
  ];
  const HINTS = {
    area: 'اضغط على المكان في الخريطة، ثم «تأكيد» أو اضغط عليه مرة ثانية.',
    isle: 'اضغط على الجزيرة، ثم «تأكيد» أو اضغط عليها مرة ثانية.',
    dot: 'اضغط على النقطة التي تمثّل البلدة، ثم «تأكيد» أو اضغط عليها مرة ثانية.',
    line: 'اضغط على النهر في الخريطة، ثم «تأكيد» أو اضغط عليه مرة ثانية.',
    marks: 'اضغط على سلسلة إشارات ^ الخاصة بالجبل، ثم «تأكيد» أو اضغط عليها مرة ثانية.',
  };
  const SOURCE = 'الحدود من «أوبن ستريت ماب»، وتقديرات السكان من «وورلد بوب» لعام ٢٠٢٠.';
  const TOWN_SOURCE = 'المصدر: الكتيّبات السياحية للأقضية اللبنانية. الموقع من «أوبن ستريت ماب».';
  // municipalities missing from OSM are filled from OCHA's cadastral areas (ids starting with "c")
  const CODAB_SOURCE = 'الحدود من المناطق العقارية لدى «أوتشا» (مجلس الإنماء والإعمار، رخصة CC BY‑IGO)، وتقديرات السكان من «وورلد بوب» لعام ٢٠٢٠.';

  // ── small helpers ─────────────────────────────────────────────────────────
  const $ = (id) => document.getElementById(id);

  function setAttrs(e, a) {
    for (const k in a || {}) {
      const v = a[k];
      if (v == null || v === false) continue;
      if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
  }
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    setAttrs(e, attrs);
    kids.flat().forEach((k) => { if (k != null && k !== false) e.append(k); });
    return e;
  }
  function s(tag, attrs, ...kids) {
    const e = document.createElementNS(NS, tag);
    setAttrs(e, attrs);
    kids.flat().forEach((k) => { if (k != null && k !== false) e.append(k); });
    return e;
  }
  function rgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  // Tints of the palette over the paper, mixed in OKLCH: lightness moves toward the paper, chroma
  // keeps more of the colour (sqrt t) and the hue stays the colour's, so light tints stay coloured
  // instead of turning grey as they do when mixed in RGB.
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const gam = (v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  function oklch(hex) {
    const [r, g, b] = rgb(hex).map(lin);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const q = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * q;
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * q;
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * q, Math.hypot(A, B), Math.atan2(B, A)];
  }
  function fromOklch(L, C, H) {
    const A = C * Math.cos(H), B = C * Math.sin(H);
    const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
    const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
    const q = (L - 0.0894841775 * A - 1.2914855480 * B) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * q,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * q,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * q];
  }
  const MIXED = new Map();
  function mix(hex, t, base) {
    const key = hex + t + (base || '');
    if (MIXED.has(key)) return MIXED.get(key);
    const [La, Ca, H] = oklch(hex), [Lb, Cb] = oklch(base || TINT_BASE);
    const L = Lb + (La - Lb) * t;
    let C = Cb + (Ca - Cb) * Math.sqrt(t), c;
    for (let k = 0; k < 30; k++) {   // pull chroma in until the colour fits sRGB
      c = fromOklch(L, C, H);
      if (c.every((v) => v >= -1e-4 && v <= 1 + 1e-4)) break;
      C *= 0.95;
    }
    const out = '#' + c.map((v) => Math.round(gam(Math.min(1, Math.max(0, v)))).toString(16).padStart(2, '0')).join('');
    MIXED.set(key, out);
    return out;
  }
  function shuffle(a) {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function fmtPop(p) {
    if (p == null) return '—';
    if (p < 100) return 'أقل من ' + nf.format(100);
    const r = p < 1000 ? 10 : 100;
    return 'نحو ' + nf.format(Math.round(p / r) * r);
  }
  function fmtArea(a) {
    const v = a < 10 ? nf2.format(a) : a < 100 ? nf1.format(a) : nf.format(Math.round(a));
    return v + ' كم²';
  }
  // Arabic counted noun: plural(5, ['بلدية واحدة', 'بلديتان', 'بلديات', 'بلدية'])
  function plural(n, forms) {
    if (n === 1) return forms[0];
    if (n === 2) return forms[1];
    const m = n % 100;
    if (m >= 3 && m <= 10) return nf.format(n) + ' ' + forms[2];
    return nf.format(n) + ' ' + forms[3];
  }
  const MUNI_FORMS = ['بلدية واحدة', 'بلديتان', 'بلديات', 'بلدية'];
  const Q_FORMS = ['سؤال واحد', 'سؤالين', 'أسئلة', 'سؤالاً'];

  // ── data ──────────────────────────────────────────────────────────────────
  const store = {};
  function load(name) {
    if (!store[name]) {
      store[name] = fetch(DATA_URL + FILES[name]).then((r) => {
        if (!r.ok) throw new Error(FILES[name] + ': ' + r.status);
        return r.json();
      });
      store[name].catch(() => { delete store[name]; });
    }
    return store[name];
  }
  const REF = {};   // resolved lebanon + beirut data, for name lookups
  const govName = (id) => (REF.L.govs.find((g) => g.id === id) || {}).name || '';
  const cazaName = (id) => (REF.L.cazas.find((c) => c.id === id) || {}).name || '';
  const quarterName = (id) => (REF.B.quarters.find((q) => q.id === id) || {}).name || '';
  const sectorName = (n) => (REF.B.sectors.find((x) => x.num === n) || {}).name || '';
  const govColor = (id) => GOV_COLORS[id] || '#8a7060';

  // ── screens ───────────────────────────────────────────────────────────────
  const SCREENS = ['gq-gate', 'gq-menu', 'gq-setup', 'gq-play'];
  function show(id) {
    SCREENS.forEach((k) => { $(k).hidden = k !== id; });
    $('gq-top').hidden = id === 'gq-gate';
    const inner = id === 'gq-setup' || id === 'gq-play';
    $('gq-menu-link').hidden = !inner;
    $('gq-menu-spacer').hidden = inner;
    window.scrollTo(0, 0);
  }

  // ── start screen ──────────────────────────────────────────────────────────
  function initStart() {
    $('gq-start').addEventListener('click', openMenu);
    show('gq-gate');
    $('gq-start').focus();
    // Lebanon's outline behind the seal (the same file the game needs anyway)
    load('lebanon').then((L) => {
      const map = $('gq-gate-map');
      map.setAttribute('viewBox', L.view.join(' '));
      map.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      map.replaceChildren(s('path', { d: L.outline }));
    }).catch(() => {});
  }

  // ── menu ──────────────────────────────────────────────────────────────────
  async function ensureRefs() {
    if (!REF.L) [REF.L, REF.B] = await Promise.all([load('lebanon'), load('beirut')]);
  }

  async function openMenu() {
    show('gq-menu');
    const cards = $('gq-cards');
    if (cards.dataset.ready) return;
    cards.replaceChildren(h('p', { text: 'جارٍ تحميل الخريطة…' }));
    try { await ensureRefs(); } catch (e) {
      cards.replaceChildren(h('p', { text: 'تعذّر تحميل بيانات الخريطة. حاول مجدداً لاحقاً.' }));
      return;
    }
    load('munis').catch(() => {});   // warm the cache in the background
    const L = REF.L, B = REF.B;
    initExploreButton(L);
    const defs = [
      { title: 'المحافظات', count: plural(L.govs.length, ['', '', 'محافظات', 'محافظة']),
        desc: 'من بيروت إلى عكار، ومن الهرمل إلى النبطية.', glyph: glyphGovs(L),
        go: () => startRound({ mode: 'govs', queue: shuffle(L.govs), label: 'لبنان — المحافظات' }) },
      { title: 'الأقضية', count: plural(L.cazas.length, ['', '', 'أقضية', 'قضاءً']),
        desc: 'الأقضية الخمسة والعشرون، ومعها بيروت.', glyph: glyphCazas(L),
        go: () => startRound({ mode: 'cazas', queue: shuffle(L.cazas), label: 'لبنان — الأقضية' }) },
      { title: 'البلديات', count: 'نحو ١٥٠٠ بلدية',
        desc: 'على مستوى لبنان أو محافظة أو قضاء، من الأكبر حسب عدد السكان.', glyph: glyphMunis(L),
        go: openMuniSetup },
      { title: 'بيروت', count: `${plural(B.quarters.length, ['', '', 'أحياء', 'حيّاً'])} و${plural(B.sectors.length, ['', '', 'مناطق', 'منطقة'])}`,
        desc: 'أحياء العاصمة الإدارية ومناطقها.', glyph: glyphBeirut(B), go: openBeirutSetup },
      { title: 'الأنهار', count: plural(L.rivers.length, ['', '', 'أنهار', 'نهراً']),
        desc: 'من النهر الكبير الجنوبي إلى الليطاني والعاصي.', glyph: glyphRivers(L),
        go: () => startRound({ mode: 'rivers', queue: shuffle(L.rivers), label: 'لبنان — الأنهار' }) },
      { title: 'الجبال', count: plural(L.mountains.length, ['', '', 'جبال وسلاسل', 'جبلاً']),
        desc: 'من القرنة السوداء إلى جبل الشيخ.', glyph: glyphMountains(L),
        go: () => startRound({ mode: 'mountains', queue: shuffle(L.mountains), label: 'لبنان — الجبال' }) },
    ];
    if (L.townsCount) {
      defs.splice(4, 0, { title: 'المدن والبلدات', count: plural(L.townsCount, ['بلدة واحدة', 'بلدتان', 'بلدات', 'بلدة']),
        desc: 'دليل سياحي من كتيّبات الأقضية: المعالم والطبيعة وما تشتهر به كل بلدة.', glyph: glyphTowns(L),
        go: openTownsSetup });
    }
    if (L.islands && L.islands.length) {
      defs.push({ title: 'الجزر', count: plural(L.islands.length, ['جزيرة واحدة', 'جزيرتان', 'جزر', 'جزيرة']),
        desc: 'الجزر الصغيرة قبالة الساحل اللبناني.', glyph: glyphIslands(L),
        go: () => startRound({ mode: 'islands', queue: shuffle(L.islands), label: 'لبنان — الجزر' }) });
    }
    cards.replaceChildren(...defs.map((d) => h('button', { type: 'button', class: 'gq-card gq-paper', onclick: d.go },
      d.glyph, h('h3', { text: d.title }), h('span', { class: 'count', text: d.count }), h('p', { text: d.desc }))));
    cards.dataset.ready = '1';
  }

  // mini maps for the menu cards
  function glyph(view, ...kids) {
    return s('svg', { class: 'glyph', viewBox: view.join(' '), preserveAspectRatio: 'xMidYMid meet', 'aria-hidden': 'true' }, ...kids);
  }
  const ns = { 'vector-effect': 'non-scaling-stroke' };
  function base(L, fill) {
    return s('path', { d: L.outline, fill: fill || '#e3dfcd', stroke: '#1a1712', 'stroke-width': 1.2, ...ns });
  }
  // Segments of a mini map, each carrying the offset it moves by when its card is hovered:
  // away from the middle of all the segments, in proportion to its distance (an exploded view).
  function segs(items, fill, width, k = 0.14) {
    const cx = items.reduce((a, it) => a + it.l[0], 0) / items.length;
    const cy = items.reduce((a, it) => a + it.l[1], 0) / items.length;
    return items.map((it) => s('path', { class: 'seg', d: it.d, fill: fill(it), stroke: '#1a1712', 'stroke-width': width,
      style: `--dx:${((it.l[0] - cx) * k).toFixed(1)}px;--dy:${((it.l[1] - cy) * k).toFixed(1)}px`, ...ns }));
  }
  function glyphGovs(L) {
    return glyph(L.view, ...segs(L.govs, (g) => mix(govColor(g.id), 0.45), 0.9));
  }
  function glyphCazas(L) {
    return glyph(L.view, ...segs(L.cazas, (c) => mix(govColor(c.gov), 0.3), 0.6, 0.24));
  }
  // on hover each district's dot splits into its municipalities' dots, which spread to their real places
  function glyphMunis(L) {
    const dots = [];
    for (const c of L.cazas) {
      const p = (L.mpts && L.mpts[c.id]) || [];
      for (let i = 0; i < p.length; i += 2) {
        dots.push(s('circle', { class: 'pop', cx: p[i], cy: p[i + 1], r: 3.2, fill: '#5a3a18',
          style: `--dx:${(c.l[0] - p[i]).toFixed(0)}px;--dy:${(c.l[1] - p[i + 1]).toFixed(0)}px` }));
      }
    }
    return glyph(L.view, base(L, '#e8e4d5'),
      ...L.cazas.map((c) => s('path', { class: 'fade', d: c.d, fill: 'none', stroke: '#8a7060', 'stroke-width': 0.6, 'stroke-dasharray': '2 1.5', ...ns })),
      ...dots,
      ...L.cazas.map((c) => s('circle', { class: 'hub', cx: c.l[0], cy: c.l[1], r: 6, fill: '#5a3a18' })));
  }
  function glyphBeirut(B) {
    return glyph(B.view, ...segs(B.quarters, (q) => mix(QUARTER_COLORS[q.id] || '#8a7060', 0.45), 0.8, 0.18));
  }
  // on hover each river runs on past the border (r.beyond: drawn from the border outward)
  function glyphRivers(L) {
    const line = (d, stroke, w, cls) => s('path', { d, class: cls, fill: 'none', stroke, 'stroke-width': w,
      'stroke-linecap': 'round', ...(cls ? { pathLength: 1 } : {}), ...ns });
    return glyph(L.view, base(L),
      ...L.rivers.filter((r) => r.beyond).map((r) => line(r.beyond, '#000', 2.6, 'flow')),
      ...L.rivers.filter((r) => r.beyond).map((r) => line(r.beyond, '#7094b8', 1.3, 'flow')),
      ...L.rivers.map((r) => line(r.d, '#000', 2.6)),
      ...L.rivers.map((r) => line(r.d, '#7094b8', 1.3)));
  }
  // on hover the towns drop in like pins, in a wave from north to south
  function glyphTowns(L) {
    const p = L.tpts || [], pins = [];
    const y0 = L.view[1], y1 = L.view[1] + L.view[3];
    for (let i = 0; i < p.length; i += 2) {
      pins.push(s('circle', { class: 'pin', cx: p[i], cy: p[i + 1], r: 5.5, fill: '#9c102a', stroke: '#f0ede1', 'stroke-width': 0.5,
        style: `--d:${((p[i + 1] - y0) / (y1 - y0) * 0.6).toFixed(2)}s`, ...ns }));
    }
    return glyph(L.view, base(L), ...pins,
      ...L.govs.map((g) => s('circle', { cx: g.cp[0], cy: g.cp[1], r: 8, fill: '#9c102a', stroke: '#f0ede1', 'stroke-width': 1.2, ...ns })));
  }
  // Palm Island's outline (OSM), alone on the card; on hover rings spread out from it like ripples
  function glyphIslands(L) {
    const [x, y, w, h] = L.palm.view;
    const cx = x + w / 2, cy = y + h / 2;
    const rings = [0, 1, 2].map((i) => s('circle', { class: 'ripple', cx, cy, r: 54, fill: 'none', stroke: '#7094b8', 'stroke-width': 1.4,
      style: `animation-delay:${i * 0.8}s`, ...ns }));
    return glyph(L.palm.view, ...rings,
      s('path', { d: L.palm.d, fill: '#e3dfcd', stroke: '#1a1712', 'stroke-width': 1.4, 'stroke-linejoin': 'round', ...ns }));
  }
  function glyphMountains(L) {
    const d = L.mountains.map((m) => m.marks.filter((_, i) => i % 2 === 0).map(([x, y]) => `M${x - 9} ${y + 6}l9 -12 9 12`).join('')).join('');
    return glyph(L.view, base(L), s('path', { d, class: 'rise', fill: 'none', stroke: '#5a3a18', 'stroke-width': 1.3, ...ns }));
  }

  // ── municipalities setup ──────────────────────────────────────────────────
  function tierCount(n, N, base, whole) {
    if (base === Infinity) return n;
    if (whole) return Math.min(base, n);
    return Math.min(n, Math.max(Math.min(5, n), Math.round(base * n / N)));
  }

  async function openMuniSetup() {
    show('gq-setup');
    $('gq-setup-title').textContent = 'البلديات';
    $('gq-setup-desc').textContent = 'اختر النطاق ومستوى الصعوبة. تُختار البلديات الأكبر من حيث عدد السكان أولاً.';
    const body = $('gq-setup-body');
    body.replaceChildren(h('p', { text: 'جارٍ تحميل البلديات…' }));
    let Mu;
    try { [Mu] = await Promise.all([load('munis'), ensureRefs()]); } catch (e) {
      body.replaceChildren(h('p', { text: 'تعذّر تحميل البلديات.' }));
      return;
    }
    const L = REF.L;
    const govs = L.govs.filter((g) => Mu.items.some((m) => m.gov === g.id && m.quiz !== false));
    const cazas = L.cazas.filter((c) => Mu.items.some((m) => m.caza === c.id && m.quiz !== false));
    const st = { scope: 'all', gov: govs[0].id, caza: cazas[0].id, tier: 'easy' };
    // Beirut (quiz: false) is on the map but never asked: it has its own mode
    const pool = () => Mu.items.filter((m) => m.quiz !== false &&
      (st.scope === 'all' || (st.scope === 'gov' ? m.gov === st.gov : m.caza === st.caza)));
    const opt = (label, pressed, onclick, small) =>
      h('button', { type: 'button', class: 'gq-opt', 'aria-pressed': String(pressed), onclick }, label, small ? h('small', { text: small }) : null);

    function render() {
      const items = pool();
      const n = items.length;
      const scopeSel = st.scope === 'gov'
        ? h('select', { 'aria-label': 'المحافظة', onchange: (e) => { st.gov = e.target.value; render(); } },
          ...govs.map((g) => h('option', { value: g.id, selected: g.id === st.gov ? '' : null, text: g.name })))
        : st.scope === 'caza'
          ? h('select', { 'aria-label': 'القضاء', onchange: (e) => { st.caza = e.target.value; render(); } },
            ...govs.map((g) => h('optgroup', { label: 'محافظة ' + g.name },
              ...cazas.filter((c) => c.gov === g.id).map((c) => h('option', { value: c.id, selected: c.id === st.caza ? '' : null, text: c.name })))))
          : null;
      const tiers = TIERS.map((t) => {
        const c = tierCount(n, Mu.total, t.base, st.scope === 'all');
        return opt(t.label, st.tier === t.key, () => { st.tier = t.key; render(); }, plural(c, MUNI_FORMS));
      });
      body.replaceChildren(
        h('fieldset', null, h('legend', { text: 'النطاق' }),
          h('div', { class: 'gq-opts' },
            opt('لبنان كله', st.scope === 'all', () => { st.scope = 'all'; render(); }),
            opt('محافظة', st.scope === 'gov', () => { st.scope = 'gov'; render(); }),
            opt('قضاء', st.scope === 'caza', () => { st.scope = 'caza'; render(); })),
          scopeSel),
        h('fieldset', null, h('legend', { text: 'مستوى الصعوبة' }),
          h('div', { class: 'gq-opts' }, ...tiers),
          h('p', { class: 'gq-hint', style: 'margin-top:10px', text: `في هذا النطاق ${plural(n, MUNI_FORMS)}.` })),
        h('div', { class: 'gq-row' },
          h('button', { type: 'button', class: 'gq-btn primary', text: 'ابدأ', onclick: start }),
          h('button', { type: 'button', class: 'gq-btn', text: 'ارجع', onclick: openMenu })));
    }

    function start() {
      const items = pool();
      const tier = TIERS.find((t) => t.key === st.tier);
      const c = tierCount(items.length, Mu.total, tier.base, st.scope === 'all');
      const where = st.scope === 'all' ? 'لبنان' : st.scope === 'gov' ? 'محافظة ' + govName(st.gov) : 'قضاء ' + cazaName(st.caza);
      startRound({
        mode: 'munis', queue: shuffle(items.slice(0, c)),
        scope: st.scope === 'all' ? null : { kind: st.scope, id: st.scope === 'gov' ? st.gov : st.caza },
        label: `البلديات — ${where} — ${tier.label}`, replay: start,
      });
    }
    render();
  }

  // ── cities & towns setup ─────────────────────────────────────────────────
  async function openTownsSetup() {
    show('gq-setup');
    $('gq-setup-title').textContent = 'المدن والبلدات';
    $('gq-setup-desc').textContent = 'بلدات من الكتيّبات السياحية للأقضية. بعد كل إجابة تظهر بطاقة عن البلدة: معالمها وطبيعتها وما تشتهر به.';
    const body = $('gq-setup-body');
    body.replaceChildren(h('p', { text: 'جارٍ التحميل…' }));
    let T;
    try { [T] = await Promise.all([load('towns'), ensureRefs()]); } catch (e) {
      body.replaceChildren(h('p', { text: 'تعذّر تحميل البلدات.' }));
      return;
    }
    const govs = REF.L.govs.filter((g) => T.items.some((t) => t.gov === g.id));
    const st = { scope: 'all', gov: govs[0].id };
    const opt = (label, pressed, onclick, small) =>
      h('button', { type: 'button', class: 'gq-opt', 'aria-pressed': String(pressed), onclick }, label, small ? h('small', { text: small }) : null);
    const pool = () => T.items.filter((t) => st.scope === 'all' || t.gov === st.gov);
    function render() {
      const n = pool().length;
      body.replaceChildren(
        h('fieldset', null, h('legend', { text: 'النطاق' }),
          h('div', { class: 'gq-opts' },
            opt('لبنان كله', st.scope === 'all', () => { st.scope = 'all'; render(); }, plural(T.items.length, ['بلدة واحدة', 'بلدتان', 'بلدات', 'بلدة'])),
            opt('محافظة', st.scope === 'gov', () => { st.scope = 'gov'; render(); })),
          st.scope === 'gov'
            ? h('select', { 'aria-label': 'المحافظة', onchange: (e) => { st.gov = e.target.value; render(); } },
              ...govs.map((g) => h('option', { value: g.id, selected: g.id === st.gov ? '' : null,
                text: `${g.name} (${nf.format(T.items.filter((t) => t.gov === g.id).length)})` })))
            : null,
          h('p', { class: 'gq-hint', style: 'margin-top:10px', text: `في هذا النطاق ${plural(n, ['بلدة واحدة', 'بلدتان', 'بلدات', 'بلدة'])}.` })),
        h('div', { class: 'gq-row' },
          h('button', { type: 'button', class: 'gq-btn primary', text: 'ابدأ', onclick: start }),
          h('button', { type: 'button', class: 'gq-btn', text: 'ارجع', onclick: openMenu })));
    }
    function start() {
      const where = st.scope === 'all' ? 'لبنان' : 'محافظة ' + govName(st.gov);
      startRound({ mode: 'towns', queue: shuffle(pool()), scope: st.scope === 'all' ? null : { kind: 'gov', id: st.gov },
        label: `المدن والبلدات — ${where}`, replay: start });
    }
    render();
  }

  // ── Beirut setup ──────────────────────────────────────────────────────────
  async function openBeirutSetup() {
    show('gq-setup');
    $('gq-setup-title').textContent = 'بيروت';
    $('gq-setup-desc').textContent = 'تنقسم بيروت الإدارية إلى ١٢ حيّاً، وتنقسم الأحياء إلى ٦٠ منطقة.';
    await ensureRefs();
    const B = REF.B;
    $('gq-setup-body').replaceChildren(
      h('fieldset', null, h('legend', { text: 'ماذا تريد أن تلعب؟' }),
        h('div', { class: 'gq-opts' },
          h('button', { type: 'button', class: 'gq-opt', onclick: () => startRound({ mode: 'quarters', queue: shuffle(B.quarters), label: 'بيروت — الأحياء' }) },
            'الأحياء', h('small', { text: plural(B.quarters.length, ['', '', 'أحياء', 'حيّاً']) })),
          h('button', { type: 'button', class: 'gq-opt', onclick: () => startRound({ mode: 'sectors', queue: shuffle(B.sectors), label: 'بيروت — المناطق' }) },
            'المناطق', h('small', { text: plural(B.sectors.length, ['', '', 'مناطق', 'منطقة']) })))),
      h('p', { class: 'gq-hint', text: 'أسماء الأحياء والمناطق وفق التقسيم الإداري لمدينة بيروت.' }),
      h('div', { class: 'gq-row' }, h('button', { type: 'button', class: 'gq-btn', text: 'ارجع', onclick: openMenu })));
  }

  // ── modes ─────────────────────────────────────────────────────────────────
  const MODES = {
    govs: {
      title: 'المحافظات', map: 'lebanon', kind: 'area', items: () => REF.L.govs,
      prompt: (it) => `أين تقع محافظة ${it.name}؟`,
      tint: (it) => govColor(it.id),
      info: (it) => [['المركز', it.cap], ['المساحة', fmtArea(it.area)], ['عدد السكان (تقدير)', fmtPop(it.pop)],
        ['الأقضية', it.cazas.map(cazaName).join('، ')]],
    },
    cazas: {
      title: 'الأقضية', map: 'lebanon', kind: 'area', items: () => REF.L.cazas,
      prompt: (it) => `أين يقع قضاء ${it.name}؟`,
      tint: (it) => govColor(it.gov),
      info: (it) => [['المركز', it.seat], ['المحافظة', govName(it.gov)], ['المساحة', fmtArea(it.area)],
        ['عدد السكان (تقدير)', fmtPop(it.pop)], ['عدد البلديات', nf.format(it.munis)]],
    },
    munis: {
      title: 'البلديات', map: 'lebanon', kind: 'area', items: () => REF.Mu.items,
      prompt: (it) => `أين تقع بلدية ${it.name}${it.dup ? ` (قضاء ${cazaName(it.caza)})` : ''}؟`,
      tint: (it) => govColor(it.gov),
      info: (it) => [['القضاء', cazaName(it.caza)], ['المحافظة', govName(it.gov)], ['المساحة', fmtArea(it.area)],
        ['عدد السكان (تقدير)', fmtPop(it.pop)], ['الترتيب حسب السكان', `${nf.format(it.rank)} من ${nf.format(REF.Mu.total)}`]],
      source: (it) => it.id[0] === 'c' ? CODAB_SOURCE : SOURCE,
    },
    rivers: {
      title: 'الأنهار', map: 'lebanon', kind: 'line', items: () => REF.L.rivers,
      prompt: (it) => `أين يجري ${it.name}؟`,
      info: (it) => [['الطول داخل لبنان', `نحو ${nf.format(it.len)} كم`], ['المصبّ', it.mouth],
        ['يمرّ في محافظات', it.govs.map(govName).join('، ')], ['ملاحظة', it.note]],
    },
    mountains: {
      title: 'الجبال', map: 'lebanon', kind: 'marks', items: () => REF.L.mountains,
      prompt: (it) => `أين ${it.name.startsWith('سلسلة') ? 'تقع' : 'يقع'} ${it.name}؟`,
      info: (it) => [['أعلى قمة', it.peak ? `${it.peak} (${nf.format(it.ele)} م)` : it.ele ? `${nf.format(it.ele)} م` : null],
        ['المحافظات', it.govs.map(govName).join('، ')], ['ملاحظة', it.note]],
    },
    towns: {
      title: 'المدن والبلدات', map: 'lebanon', kind: 'dot', items: () => REF.T.items,
      prompt: (it) => `أين تقع ${it.name}؟`,
      info: (it) => [['القضاء', cazaName(it.caza)], ['المحافظة', govName(it.gov)],
        ['الارتفاع عن سطح البحر', it.altr ? `${nf.format(it.altr[0])}–${nf.format(it.altr[1])} م` : it.alt != null ? `${nf.format(it.alt)} م` : null],
        ['البعد عن بيروت', it.dist ? `${nf.format(it.dist)} كم` : null]],
      extra: (it) => [
        it.about ? h('p', { class: 'gq-about', text: it.about }) : null,
        ...it.sections.map((sec) => h('div', { class: 'gq-sec' }, h('h4', { text: sec.h }),
          h('ul', null, ...sec.items.map((x) => h('li', { text: x }))))),
      ],
      source: TOWN_SOURCE,
    },
    islands: {
      title: 'الجزر', map: 'lebanon', kind: 'isle', items: () => REF.L.islands,
      prompt: (it) => `أين تقع ${it.name}؟`,
      info: (it) => [['قبالة', it.near], ['المحافظة', govName(it.gov)], ['المساحة', fmtArea(it.area)], ['ملاحظة', it.note]],
    },
    quarters: {
      title: 'أحياء بيروت', map: 'beirut', kind: 'area', items: () => REF.B.quarters,
      prompt: (it) => `أين يقع حيّ ${it.name}؟`,
      tint: (it) => QUARTER_COLORS[it.id],
      info: (it) => [['المساحة', fmtArea(it.area)], ['عدد السكان (تقدير)', fmtPop(it.pop)],
        ['عدد المناطق', nf.format(it.sectors.length)], ['المناطق', it.sectors.map(sectorName).join('، ')]],
    },
    sectors: {
      title: 'مناطق بيروت', map: 'beirut', kind: 'area', items: () => REF.B.sectors,
      prompt: (it) => `أين تقع منطقة ${it.name}؟`,
      tint: (it) => QUARTER_COLORS[it.quarter],
      // no population here: a 100 m raster is too coarse for half-km² sectors
      info: (it) => [['الحيّ', quarterName(it.quarter)], ['رقم المنطقة', nf.format(it.num)],
        ['المساحة', fmtArea(it.area)]],
    },
  };

  // ── round state ───────────────────────────────────────────────────────────
  let G = null;

  async function startRound(rc) {
    show('gq-play');
    const wrap = $('gq-mapwrap');
    wrap.replaceChildren(h('div', { class: 'gq-loading', text: 'جارٍ رسم الخريطة…' }));
    $('gq-q').replaceChildren();
    $('gq-side').replaceChildren();
    const M = MODES[rc.mode];
    try {
      await ensureRefs();
      if (rc.mode === 'munis') REF.Mu = await load('munis');
      if (rc.mode === 'towns') REF.T = await load('towns');
    } catch (e) {
      wrap.replaceChildren(h('div', { class: 'gq-loading', text: 'تعذّر تحميل الخريطة.' }));
      return;
    }
    const items = M.items();
    G = {
      rc, M, D: M.map === 'beirut' ? REF.B : REF.L, items,
      byId: new Map(items.map((it) => [it.id, it])),
      i: 0, score: 0, results: [], sel: null, phase: 'ask',
      els: new Map(), labels: new Map(), marks: new Map(), off: new Set(), markers: [], scaled: [], u: 1,
    };
    buildMap();
    ask();
  }

  // ── map construction ──────────────────────────────────────────────────────
  function pattern(id, w, hgt, rotate, kids) {
    return s('pattern', { id, width: w, height: hgt, patternUnits: 'userSpaceOnUse', 'data-base': rotate ? `rotate(${rotate})` : '' }, ...kids);
  }

  function riverEl(r, interactive) {
    const g = s('g', { class: 'river ' + (interactive ? 'pick' : 'deco'), 'data-id': interactive ? r.id : null });
    if (interactive) g.append(s('path', { class: 'hit', d: r.d }));
    g.append(s('path', { class: 'r-out', d: r.d }), s('path', { class: 'r-mid', d: r.d }), s('path', { class: 'r-core', d: r.d }));
    return g;
  }
  function mountainEl(m) {
    const d = m.marks.map(([x, y]) => `M${(x - 3.2).toFixed(1)} ${(y + 2.3).toFixed(1)}l3.2 -4.6 3.2 4.6`).join('');
    return s('g', { class: 'mtn pick', 'data-id': m.id }, s('path', { class: 'hit', d: m.hit }), s('path', { class: 'marks', d }));
  }
  // island: its real outline plus a ring kept at a constant on-screen size, so
  // islets a few hundred metres across can still be seen and clicked
  function islandEl(it) {
    const ring = s('g', { class: 'ring' }, s('circle', { class: 'hit', r: 13 }), s('circle', { class: 'mark', r: 6.5 }));
    G.scaled.push({ el: ring, x: it.c[0], y: it.c[1] });
    return s('g', { class: 'isle pick', 'data-id': it.id }, s('path', { class: 'shape', d: it.d }), ring);
  }
  function townEl(it) {
    const ring = s('g', { class: 'ring' }, s('circle', { class: 'hit', r: 9 }), s('circle', { class: 'mark', r: 4.2 }));
    G.scaled.push({ el: ring, x: it.c[0], y: it.c[1] });
    return s('g', { class: 'isle town pick', 'data-id': it.id }, ring);
  }
  function areaEl(it, tint) {
    const c = tint || '#8a7060';
    return s('path', { class: 'it', d: it.d, 'data-id': it.id, style: `--f:${mix(c, 0.2)};--fh:${mix(c, 0.42)}` });
  }

  // sea, coast and land shared by the quiz and the explorer; returns the patterns to rescale
  function mapBase(svg, D) {
    const [W, H] = D.size;
    const patterns = [
      pattern('gq-sea', 8, 3.4, 0, [s('rect', { width: 8, height: 3.4, fill: PAPER }),
        s('line', { x1: 0, y1: 1.7, x2: 8, y2: 1.7, stroke: '#7094b8', 'stroke-width': 0.8 })]),
      pattern('gq-hatch', 5, 5, 45, [s('rect', { width: 5, height: 5, fill: PAPER }),
        s('line', { x1: 0, y1: 0, x2: 0, y2: 5, stroke: '#000', 'stroke-width': 1.3 })]),
    ];
    svg.append(s('defs', null, ...patterns));
    svg.append(s('rect', { x: -W, y: -H, width: 3 * W, height: 3 * H, fill: 'url(#gq-sea)' }));
    svg.append(s('path', { class: 'coast-blue', d: D.coast }), s('path', { class: 'coast-black', d: D.coast }),
      s('path', { class: 'land neigh-land', d: D.land }));
    if (D.neigh) svg.append(s('path', { class: 'neigh-line', d: D.neigh }));
    return patterns;
  }
  function mapOverlays(label) {
    const scale = h('div', { class: 'gq-scale' }, h('i'), h('span'));
    const zoom = h('div', { class: 'gq-zoom' },
      h('button', { type: 'button', 'aria-label': 'تكبير', text: '+', onclick: () => G.view.zoomBy(1.7) }),
      h('button', { type: 'button', 'aria-label': 'تصغير', text: '−', onclick: () => G.view.zoomBy(1 / 1.7) }),
      h('button', { type: 'button', 'aria-label': 'إعادة الضبط', text: '⟲', onclick: () => G.view.fit(G.home, true) }));
    const compass = h('div', { class: 'gq-compass', 'aria-hidden': 'true' });
    compass.innerHTML = '<svg width="34" height="46" viewBox="-17 -26 34 46"><path d="M0-17 6 6 0 1-6 6Z" fill="#1a1712"/><path d="M0-17 0 1-6 6Z" fill="#f0ede1" stroke="#1a1712" stroke-width="1"/><text y="17" text-anchor="middle" font-family="Amiri,serif" font-weight="700" font-size="13" fill="#1a1712">ش</text></svg>';
    return { scale, nodes: [h('div', { class: 'gq-cartouche', text: label }), zoom, compass, scale] };
  }

  function buildMap() {
    const { M, D, rc } = G;
    const wrap = $('gq-mapwrap');
    const svg = s('svg', { class: 'gq-svg m-' + rc.mode, viewBox: D.view.join(' '), preserveAspectRatio: 'xMidYMid meet', role: 'img', 'aria-label': 'خريطة ' + M.title });
    const patterns = mapBase(svg, D);

    const items = s('g', { class: 'items ' + rc.mode });
    svg.append(items);
    G.itemLayer = items;
    if (M.kind === 'area') {
      G.items.forEach((it) => {
        const el = areaEl(it, M.tint(it));
        G.els.set(it.id, el);
        items.append(el);
      });
    } else {
      // rivers / mountains: Lebanon tinted by mohafaza underneath
      REF.L.govs.forEach((g) => {
        const c = govColor(g.id);
        items.append(s('path', { d: g.d, style: `fill:${mix(c, 0.16)}`, stroke: 'none', 'pointer-events': 'none' }));
      });
    }

    if (M.map === 'lebanon') {
      if (rc.mode === 'munis') {
        const cz = s('g');
        REF.L.cazas.forEach((c) => cz.append(s('path', { class: 'caza-line', d: c.d, 'data-caza': c.id })));
        svg.append(cz);
      }
      const gv = s('g');
      REF.L.govs.forEach((g) => gv.append(s('path', { class: 'gov-line', d: g.d, 'data-gov': g.id })));
      svg.append(gv);
      svg.append(s('path', { class: 'outline', d: D.outline }));
      const rivers = s('g', { class: 'rivers' });
      REF.L.rivers.forEach((r) => {
        const el = riverEl(r, rc.mode === 'rivers');
        if (rc.mode === 'rivers') G.els.set(r.id, el);
        rivers.append(el);
      });
      svg.append(rivers);
      if (rc.mode === 'towns') {
        const tl = s('g', { class: 'towns' });
        REF.T.items.forEach((it) => {
          if (rc.scope && it.gov !== rc.scope.id) return;
          const el = townEl(it);
          G.els.set(it.id, el);
          tl.append(el);
        });
        svg.append(tl);
      }
      if (rc.mode === 'islands') {
        const il = s('g', { class: 'islands' });
        REF.L.islands.forEach((it) => {
          const el = islandEl(it);
          G.els.set(it.id, el);
          il.append(el);
        });
        svg.append(il);
      }
      if (rc.mode === 'mountains') {
        const mt = s('g', { class: 'mountains' });
        REF.L.mountains.forEach((m) => {
          const el = mountainEl(m);
          G.els.set(m.id, el);
          mt.append(el);
        });
        svg.append(mt);
      }
    } else {
      if (D.river) svg.append(s('g', { class: 'river deco' }, s('path', { class: 'r-out', d: D.river }),
        s('path', { class: 'r-mid', d: D.river }), s('path', { class: 'r-core', d: D.river })));
      if (rc.mode === 'sectors') {
        const ql = s('g');
        REF.B.quarters.forEach((q) => ql.append(s('path', { class: 'gov-line', d: q.d })));
        svg.append(ql);
      }
      svg.append(s('path', { class: 'outline', d: D.outline }));
    }
    svg.append(s('text', { class: 'lbl sea', x: D.sea[0], y: D.sea[1], text: 'البحر الأبيض المتوسط',
      transform: M.map === 'lebanon' ? `rotate(-62 ${D.sea[0]} ${D.sea[1]})` : null }));
    G.labelLayer = s('g', { class: 'labels' });
    svg.append(G.labelLayer);

    // overlays
    const { scale, nodes } = mapOverlays(rc.label || M.title);
    wrap.replaceChildren(svg, ...nodes);

    // off-scope municipalities + initial view
    let home = { x: D.view[0], y: D.view[1], w: D.view[2], h: D.view[3] };
    if (rc.mode === 'islands' && G.items.length) {
      const xs = G.items.map((i) => i.c[0]), ys = G.items.map((i) => i.c[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const pad = Math.max(x1 - x0, y1 - y0) * 0.2 + 18;
      home = { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
    }
    if (rc.scope) {
      const sel = rc.scope.kind === 'gov' ? `[data-gov="${rc.scope.id}"]` : `[data-caza="${rc.scope.id}"]`;
      const el = svg.querySelector(sel);
      G.items.forEach((it) => {
        if ((rc.scope.kind === 'gov' ? it.gov : it.caza) !== rc.scope.id) {
          G.off.add(it.id);
          const el = G.els.get(it.id);
          if (el) el.classList.add('off');
        }
      });
      if (el) {
        const b = el.getBBox();
        const pad = Math.max(b.width, b.height) * 0.08;
        home = { x: b.x - pad, y: b.y - pad, w: b.width + 2 * pad, h: b.height + 2 * pad };
      }
    }
    G.home = home;
    G.svg = svg;
    G.view = makeView(svg, D, patterns, (u) => { G.u = u; updateScale(scale, D, u); placeMarkers(u); }, onTap);
    G.view.fit(home, false);
  }

  function updateScale(el, D, u) {
    const pxPerKm = D.upk / u;
    const nice = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20, 25, 50, 100];
    let km = nice[0];
    for (const k of nice) { if (k * pxPerKm <= 120) km = k; }
    el.firstChild.style.width = Math.round(km * pxPerKm) + 'px';
    el.lastChild.textContent = km >= 1 ? `${nf.format(km)} كم` : `${nf.format(Math.round(km * 1000))} م`;
  }

  // ── pan / zoom ────────────────────────────────────────────────────────────
  function makeView(svg, D, patterns, onChange, onTapCb) {
    const [W, H] = D.size;
    let vb = { x: D.view[0], y: D.view[1], w: D.view[2], h: D.view[3] };
    const minW = D.view[2] / 45;
    let anim = 0, lastU = 1;

    const rect = () => svg.getBoundingClientRect();
    const aspect = () => { const r = rect(); return (r.width || 1) / (r.height || 1); };
    // never zoom out past the drawn data, so the map never shows its own edge
    const maxW = () => Math.min(W, H * aspect());
    function upp() {
      const r = rect();
      if (!r.width || !r.height) return lastU;
      return Math.max(vb.w / r.width, vb.h / r.height);
    }
    function apply() {
      const mw = maxW();
      if (vb.w > mw * 1.0001) {
        const cx = vb.x + vb.w / 2, cy = vb.y + vb.h / 2, k = mw / vb.w;
        vb = { x: cx - mw / 2, y: cy - (vb.h * k) / 2, w: mw, h: vb.h * k };
      }
      vb.x = vb.w <= W ? Math.min(Math.max(vb.x, 0), W - vb.w) : (W - vb.w) / 2;
      vb.y = vb.h <= H ? Math.min(Math.max(vb.y, 0), H - vb.h) : (H - vb.h) / 2;
      svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
      const u = upp();
      lastU = u;
      svg.style.setProperty('--u', u);
      // names grow gently when zoomed in past the full-map view (x1.2 at 2x, x1.5 at 4x, max x1.9)
      const r = rect();
      const refU = r.width && r.height ? Math.max(D.view[2] / r.width, D.view[3] / r.height) : u;
      svg.style.setProperty('--lz', Math.min(1.9, Math.max(1, Math.pow(refU / u, 0.3))).toFixed(3));
      patterns.forEach((p) => p.setAttribute('patternTransform', `${p.dataset.base} scale(${u})`.trim()));
      onChange(u);
    }
    function toUser(cx, cy) {
      const m = svg.getScreenCTM();
      if (!m) return { x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 };
      const p = new DOMPoint(cx, cy).matrixTransform(m.inverse());
      return { x: p.x, y: p.y };
    }
    function zoomAt(f, cx, cy) {
      cancelAnimationFrame(anim);
      const p = toUser(cx, cy);
      const nw = Math.min(maxW(), Math.max(minW, vb.w / f));
      const k = vb.w / nw;
      vb = { x: p.x - (p.x - vb.x) / k, y: p.y - (p.y - vb.y) / k, w: nw, h: vb.h / k };
      apply();
    }
    function panPx(dx, dy) {
      cancelAnimationFrame(anim);
      const u = upp();
      vb.x -= dx * u;
      vb.y -= dy * u;
      apply();
    }
    // fit a user-space box, expanded to the element's aspect ratio
    function fit(b, animate) {
      const ar = aspect();
      let w = Math.max(b.w, minW), hh = b.h;
      if (w / hh < ar) w = hh * ar; else hh = w / ar;
      if (w > maxW()) { w = maxW(); hh = w / ar; }
      const t = { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - hh / 2, w, h: hh };
      cancelAnimationFrame(anim);
      if (!animate || REDUCED) { vb = t; apply(); return; }
      const s0 = { ...vb }, t0 = performance.now(), dur = 450;
      const step = (now) => {
        const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
        vb = { x: s0.x + (t.x - s0.x) * e, y: s0.y + (t.y - s0.y) * e, w: s0.w + (t.w - s0.w) * e, h: s0.h + (t.h - s0.h) * e };
        apply();
        if (k < 1) anim = requestAnimationFrame(step);
      };
      anim = requestAnimationFrame(step);
    }
    function zoomBy(f) {
      const r = rect();
      zoomAt(f, r.left + r.width / 2, r.top + r.height / 2);
    }

    const ptrs = new Map();
    let moved = 0, multi = false, downEl = null;
    svg.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { svg.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
      if (ptrs.size === 1) { moved = 0; multi = false; downEl = e.target; } else multi = true;
    });
    svg.addEventListener('pointermove', (e) => {
      const p = ptrs.get(e.pointerId);
      if (!p) return;
      if (ptrs.size === 1) {
        const dx = e.clientX - p.x, dy = e.clientY - p.y;
        moved += Math.abs(dx) + Math.abs(dy);
        if (moved > 3) { svg.classList.add('dragging'); panPx(dx, dy); }
        p.x = e.clientX; p.y = e.clientY;
      } else if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        const d0 = Math.hypot(a.x - b.x, a.y - b.y), m0 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        p.x = e.clientX; p.y = e.clientY;
        const d1 = Math.hypot(a.x - b.x, a.y - b.y), m1 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (d0 > 0) zoomAt(d1 / d0, m1.x, m1.y);
        panPx(m1.x - m0.x, m1.y - m0.y);
      }
    });
    const end = (e) => {
      if (!ptrs.has(e.pointerId)) return;
      ptrs.delete(e.pointerId);
      if (ptrs.size === 0) {
        svg.classList.remove('dragging');
        if (!multi && moved < 8 && e.type === 'pointerup') onTapCb(downEl);
        multi = false;
      }
    };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const k = e.deltaMode === 1 ? 0.05 : e.deltaMode === 2 ? 1 : 0.0018;
      zoomAt(Math.exp(-e.deltaY * k), e.clientX, e.clientY);
    }, { passive: false });

    // keep scale and centre when the map box changes size
    if (window.ResizeObserver) {
      new ResizeObserver(() => {
        const r = rect();
        if (!r.width || !r.height) return;
        const cx = vb.x + vb.w / 2, cy = vb.y + vb.h / 2;
        vb = { x: cx - (lastU * r.width) / 2, y: cy - (lastU * r.height) / 2, w: lastU * r.width, h: lastU * r.height };
        apply();
      }).observe(svg);
    }
    return { fit, zoomBy, current: () => ({ ...vb }) };
  }

  // ── quiz flow ─────────────────────────────────────────────────────────────
  const cur = () => G.rc.queue[G.i];

  function onTap(target) {
    if (G && G.phase === 'reveal') { advance(); return; }   // third click = next
    if (!G || G.phase !== 'ask') return;
    const el = target && target.closest ? target.closest('[data-id]') : null;
    const id = el ? el.getAttribute('data-id') : null;
    if (!id || G.off.has(id) || !G.els.has(id)) { select(null); return; }
    if (G.sel === id) { confirm(); return; }
    select(id);
  }

  function setMark(id, cls) {
    const el = G.els.get(id);
    if (!el) return;
    el.classList.remove('sel', 'ok', 'bad');
    if (cls) {
      el.classList.add(cls);
      el.parentNode.append(el);   // bring to front so its outline is not hidden
    }
    if (cls) G.marks.set(id, cls); else G.marks.delete(id);
  }
  function clearMarks() {
    [...G.marks.keys()].forEach((id) => setMark(id, null));
  }

  function select(id) {
    if (G.sel) setMark(G.sel, null);
    G.sel = id;
    if (id) setMark(id, 'sel');
    if (G.ui && G.ui.confirm) G.ui.confirm.disabled = !id;
  }

  function showLabel(id, cls) {
    const it = G.byId.get(id);
    if (!it) return;
    let t = G.labels.get(id);
    if (!t) {
      t = s('text', { x: it.l[0], y: it.l[1] });
      t.textContent = it.name;
      G.labels.set(id, t);
    }
    const extra = G.M.kind === 'line' ? ' water' : '';
    t.setAttribute('class', `lbl ${cls || ''}${extra}${G.rc.mode === 'munis' || G.rc.mode === 'sectors' ? ' small' : ''}`);
    if (G.M.kind === 'marks') t.setAttribute('dy', '-1.1em');
    if (G.M.kind === 'isle' || G.M.kind === 'dot') t.setAttribute('dy', G.phase === 'done' ? '-1.2em' : '-2.2em');
    G.labelLayer.append(t);
  }
  function hideLabels() {
    G.labels.forEach((t) => t.remove());
    G.markers.forEach((m) => m.el.remove());
    G.markers = [];
  }

  // star on a capital (markaz); kept at a constant on-screen size
  function starPath(R, r) {
    let d = '';
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5, rad = i % 2 ? r : R;
      d += (i ? 'L' : 'M') + (rad * Math.cos(a)).toFixed(2) + ' ' + (rad * Math.sin(a)).toFixed(2);
    }
    return d + 'Z';
  }
  function addStar([x, y], name) {
    const el = s('g', { class: 'cap-star' }, s('path', { d: starPath(11, 4.6) }),
      name ? s('text', { y: 24, text: name }) : null);
    G.labelLayer.append(el);
    G.markers.push({ el, x, y });
    placeMarkers(G.u || 1);
  }
  // soft halo highlighting an answer (islands, towns), constant on-screen size
  function addReticle([x, y], cls) {
    const el = s('g', { class: 'reticle ' + cls }, s('g', { class: 'ret-in' },
      s('circle', { class: 'glow', r: 21 }), s('circle', { class: 'disc', r: 16 })));
    G.labelLayer.insertBefore(el, G.labelLayer.firstChild);   // under the labels
    G.markers.push({ el, x, y });
    placeMarkers(G.u || 1);
  }
  function placeMarkers(u) {
    if (!G) return;
    G.markers.concat(G.scaled).forEach((m) => m.el.setAttribute('transform', `translate(${m.x} ${m.y}) scale(${u})`));
  }

  function meta() {
    const total = G.rc.queue.length;
    return [
      h('div', { class: 'gq-meta' },
        h('span', { class: 'mode', text: G.M.title }),
        h('span', { class: 'tally', text: `السؤال ${nf.format(Math.min(G.i + 1, total))} من ${nf.format(total)}` })),
      h('div', { class: 'gq-progress' }, h('i', { style: `width:${(100 * G.i) / total}%` })),
    ];
  }

  function ask() {
    G.phase = 'ask';
    G.sel = null;
    G.svg.classList.remove('locked');
    const item = cur();
    const confirmBtn = h('button', { type: 'button', class: 'gq-btn primary', text: 'تأكيد', disabled: '', onclick: confirm });
    G.ui = { confirm: confirmBtn };
    $('gq-q').replaceChildren(...meta(),
      h('p', { class: 'gq-prompt', text: G.M.prompt(item) }),
      h('p', { class: 'gq-hint', text: HINTS[G.M.kind] }),
      h('div', { class: 'gq-actions' }, confirmBtn));
    $('gq-side').replaceChildren(sideLinks());
  }

  function sideLinks() {
    return h('div', { class: 'gq-side-links' },
      h('button', { type: 'button', class: 'gq-link', text: 'إنهاء الجولة', onclick: endEarly }),
      h('button', { type: 'button', class: 'gq-link', text: 'القائمة', onclick: openMenu }));
  }

  // opts.mode (default: the round's mode), opts.kicker (small line above the name),
  // opts.cell(item, header, text) → custom <td> content (explorer links)
  function infoTable(item, opts) {
    const o = opts || {};
    const mode = o.mode || G.rc.mode, M = MODES[mode];
    const rows = M.info(item).filter(([, v]) => v != null && v !== '');
    return h('div', { class: 'gq-info' },
      o.kicker ? h('p', { class: 'kicker', text: o.kicker }) : null,
      h('h3', { text: item.name }),
      h('table', null, h('tbody', null, ...rows.map(([k, v]) => h('tr', null, h('th', { scope: 'row', text: k }),
        h('td', null, (o.cell && o.cell(item, k, v)) || v))))),
      M.extra ? M.extra(item) : null,
      M.source ? h('p', { class: 'src', text: typeof M.source === 'function' ? M.source(item) : M.source })
        : /munis|govs|cazas|quarters/.test(mode) ? h('p', { class: 'src', text: SOURCE }) : null);
  }

  function confirm() {
    if (!G || G.phase !== 'ask' || !G.sel) return;
    const item = cur();
    const pick = G.sel;
    const ok = pick === item.id;
    G.results.push({ item, pick, ok });
    if (ok) G.score++;
    G.phase = 'reveal';
    G.svg.classList.add('locked');
    setMark(pick, ok ? 'ok' : 'bad');
    if (!ok) setMark(item.id, 'ok');
    showLabel(item.id, 'ok');
    if (!ok) showLabel(pick, 'bad');
    if (G.rc.mode === 'govs' && item.cp) addStar(item.cp, item.cap === item.name ? '' : item.cap);
    if (G.M.kind === 'isle' || G.M.kind === 'dot') {
      if (!ok && G.byId.get(pick)) addReticle(G.byId.get(pick).c, 'bad');
      addReticle(item.c, 'ok');
    }
    reveal([item.id, pick], !ok);

    const last = G.i + 1 >= G.rc.queue.length;
    const next = h('button', { type: 'button', class: 'gq-btn primary', text: last ? 'عرض النتيجة' : 'التالي', onclick: advance });
    const pickName = (G.byId.get(pick) || {}).name;
    $('gq-q').replaceChildren(...meta(),
      h('p', { class: 'gq-prompt', text: G.M.prompt(item) }),
      h('p', { class: 'gq-feedback ' + (ok ? 'ok' : 'bad'), text: ok ? 'إجابة صحيحة!' : `خطأ، اخترتَ ${pickName}.` }),
      h('p', { class: 'gq-hint', text: 'اضغط على الخريطة مرة أخرى أو «التالي» للمتابعة.' }),
      h('div', { class: 'gq-actions' }, next));
    $('gq-side').replaceChildren(infoTable(item), sideLinks());
    next.focus({ preventScroll: true });
  }

  // make sure the asked item (and a wrong pick) are on screen
  function reveal(ids, zoomIn) {
    const boxes = ids.map((id) => G.els.get(id)).filter(Boolean).map((el) => el.getBBox());
    if (!boxes.length) return;
    const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y));
    const x1 = Math.max(...boxes.map((b) => b.x + b.width)), y1 = Math.max(...boxes.map((b) => b.y + b.height));
    const v = G.view.current();
    const inside = x0 >= v.x && y0 >= v.y && x1 <= v.x + v.w && y1 <= v.y + v.h;
    // dot-like targets (islands, towns) carry a click ring, so "tiny" is judged more loosely
    const frac = /islands|towns/.test(G.rc.mode) ? 8 : 25;
    const tiny = (x1 - x0) < v.w / frac && (y1 - y0) < v.h / frac;
    if (inside && !(zoomIn && tiny && /munis|islands|towns/.test(G.rc.mode))) return;
    const w = x1 - x0, hh = y1 - y0;
    const pad = Math.max(w, hh) * 0.35 + G.D.view[2] / 60;
    let box = { x: x0 - pad, y: y0 - pad, w: w + 2 * pad, h: hh + 2 * pad };
    if (inside) {
      // zooming in to a tiny municipality: never further than ~1/12 of the country
      const minW = G.D.view[2] / 12;
      if (box.w < minW) { box = { x: box.x + box.w / 2 - minW / 2, y: box.y + box.h / 2 - minW / 2, w: minW, h: minW }; }
    } else if (box.w < v.w && box.h < v.h) {
      // keep the current zoom, just recentre
      box = { x: (x0 + x1) / 2 - v.w / 2, y: (y0 + y1) / 2 - v.h / 2, w: v.w, h: v.h };
    }
    G.view.fit(box, true);
  }

  function advance() {
    if (!G || G.phase !== 'reveal') return;
    clearMarks();
    hideLabels();
    G.sel = null;
    G.i++;
    if (G.i >= G.rc.queue.length) finish();
    else ask();
  }

  function endEarly() {
    if (!G) return;
    if (!G.results.length) { openMenu(); return; }
    if (G.phase === 'reveal') { clearMarks(); hideLabels(); }
    finish();
  }


  function finish() {
    G.phase = 'done';
    G.svg.classList.add('locked');
    clearMarks();
    hideLabels();
    if (G.sel) setMark(G.sel, null);
    G.results.forEach((r) => {
      setMark(r.item.id, r.ok ? 'ok' : 'bad');
      showLabel(r.item.id, r.ok ? 'ok' : 'bad');
    });
    G.view.fit(G.home, true);

    const n = G.results.length;
    const pct = n ? G.score / n : 0;
    const missed = G.results.filter((r) => !r.ok);
    const replay = () => {
      if (G.rc.replay) G.rc.replay();
      else startRound({ ...G.rc, queue: shuffle(G.rc.queue) });
    };
    $('gq-q').replaceChildren(
      h('div', { class: 'gq-meta' }, h('span', { class: 'mode', text: G.M.title }),
        h('span', { class: 'tally', text: n < G.rc.queue.length ? `أجبت عن ${plural(n, Q_FORMS)} من ${nf.format(G.rc.queue.length)}` : 'انتهت الجولة' })),
      h('div', { class: 'gq-progress' }, h('i', { style: 'width:100%' })),
      h('p', { class: 'gq-score' }, `${nf.format(G.score)} من ${nf.format(n)} `, h('small', { text: `(${nf.format(Math.round(pct * 100))}٪)` })),
      h('p', { class: 'gq-hint', text: 'الخريطة تُظهر الإجابات: الأخضر صحيح، والأحمر ما أخطأت فيه.' }),
      h('div', { class: 'gq-actions' },
        h('button', { type: 'button', class: 'gq-btn primary', text: 'العب مجدداً', onclick: replay }),
        h('button', { type: 'button', class: 'gq-btn', text: 'القائمة', onclick: openMenu })));
    const list = missed.length
      ? h('div', { class: 'gq-info' }, h('h3', { text: 'الأخطاء' }),
        h('ul', { class: 'gq-missed' }, ...missed.map((r) => h('li', null,
          h('button', { type: 'button', class: 'gq-link', text: r.item.name, onclick: () => reveal([r.item.id], true) }),
          h('span', { text: ` — اخترتَ ${(G.byId.get(r.pick) || {}).name || '—'}` })))))
      : h('div', { class: 'gq-info' }, h('h3', { text: 'لا أخطاء' }));
    $('gq-side').replaceChildren(list);
  }

  // ── explore ("view") mode: study the map, toggle layers and names ─────────
  const EX_LAYERS = {
    lebanon: [
      { key: 'govs', name: 'المحافظات', noun: 'محافظة', area: true, show: true, labels: true, lbl: 'big', sw: '#0d8b8f' },
      { key: 'cazas', name: 'الأقضية', noun: 'قضاء', area: true, lbl: '', sw: '#632381' },
      { key: 'munis', name: 'البلديات', noun: 'بلدية', area: true, lbl: 'small', sw: '#b5096b', load: 'munis' },
      { key: 'rivers', name: 'الأنهار', noun: 'نهر', show: true, lbl: 'water' },
      { key: 'mountains', name: 'الجبال', noun: 'جبل', show: true, lbl: '', dy: -1.1 },
      { key: 'islands', name: 'الجزر', noun: 'جزيرة', lbl: 'small', dy: -1.5 },
      { key: 'towns', name: 'المدن والبلدات', noun: 'بلدة', lbl: 'small', dy: -1.2, load: 'towns' },
    ],
    beirut: [
      { key: 'quarters', name: 'الأحياء', noun: 'حيّ', area: true, show: true, labels: true, lbl: '', sw: '#C14500' },
      { key: 'sectors', name: 'المناطق', noun: 'منطقة', area: true, lbl: 'small', sw: '#323f9a' },
    ],
  };
  // names fight for room in this order (the focused item's name always wins)
  const EX_LABEL_ORDER = ['govs', 'quarters', 'cazas', 'rivers', 'mountains', 'islands', 'towns', 'sectors', 'munis'];
  const EX_FS = { big: 17, '': 15, small: 12.5, water: 14 };
  // per-map toggle state, kept while the page is open
  const EX = { map: 'lebanon', st: {} };
  Object.keys(EX_LAYERS).forEach((m) => {
    EX.st[m] = {};
    EX_LAYERS[m].forEach((l) => { EX.st[m][l.key] = { show: !!l.show, labels: !!l.labels }; });
  });
  const exData = (key) => ({
    govs: REF.L.govs, cazas: REF.L.cazas, rivers: REF.L.rivers, mountains: REF.L.mountains,
    islands: REF.L.islands || [], quarters: REF.B.quarters, sectors: REF.B.sectors,
    munis: REF.Mu && REF.Mu.items, towns: REF.T && REF.T.items,
  })[key];
  const exIndex = {};
  function exById(key) {
    if (!exIndex[key]) {
      const items = exData(key);
      if (!items) return new Map();
      exIndex[key] = new Map(items.map((it) => [it.id, it]));
    }
    return exIndex[key];
  }

  // the Lebanon-shaped button next to the menu heading
  function initExploreButton(L) {
    const btn = $('gq-explore-btn');
    if (btn.dataset.ready) return;
    btn.dataset.ready = '1';
    const svg = $('gq-explore-svg');
    const path = s('path', { d: L.outline });
    svg.replaceChildren(path);
    btn.hidden = false;
    const b = path.getBBox();
    const pad = Math.max(b.width, b.height) * 0.03;
    svg.setAttribute('viewBox', `${b.x - pad} ${b.y - pad} ${b.width + 2 * pad} ${b.height + 2 * pad}`);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    btn.style.setProperty('--ar', ((b.width + 2 * pad) / (b.height + 2 * pad)).toFixed(3));
    btn.addEventListener('click', () => openExplore());
  }

  async function openExplore(map) {
    show('gq-play');
    if (map) EX.map = map;
    const wrap = $('gq-mapwrap');
    wrap.replaceChildren(h('div', { class: 'gq-loading', text: 'جارٍ رسم الخريطة…' }));
    $('gq-q').replaceChildren();
    $('gq-side').replaceChildren();
    try { await ensureRefs(); } catch (e) {
      wrap.replaceChildren(h('div', { class: 'gq-loading', text: 'تعذّر تحميل الخريطة.' }));
      return;
    }
    const D = EX.map === 'beirut' ? REF.B : REF.L;
    G = {
      phase: 'view', D, rc: { mode: 'explore' }, M: { title: 'استكشاف' },
      layers: {}, focus: null, markers: [], scaled: [], u: 1, token: {},
    };
    buildExplore();
    renderExPanel();
    renderExSide();
    // lazily loaded layers that were left on last time
    EX_LAYERS[EX.map].forEach((l) => { if (l.load && EX.st[EX.map][l.key].show) exEnsure(l); });
  }

  function buildExplore() {
    const D = G.D, lebanon = D === REF.L;
    const title = lebanon ? 'خريطة لبنان' : 'بيروت الإدارية';
    const svg = s('svg', { class: 'gq-svg m-explore', viewBox: D.view.join(' '), preserveAspectRatio: 'xMidYMid meet', role: 'img', 'aria-label': title });
    const patterns = mapBase(svg, D);
    const defs = EX_LAYERS[EX.map];

    // faint tint under everything, shown when no area layer is on
    G.baseTint = s('g', { class: 'base-tint' }, ...(lebanon
      ? REF.L.govs.map((g) => s('path', { d: g.d, style: `fill:${mix(govColor(g.id), 0.16)}` }))
      : REF.B.quarters.map((q) => s('path', { d: q.d, style: `fill:${mix(QUARTER_COLORS[q.id] || '#8a7060', 0.16)}` }))));
    svg.append(G.baseTint);
    defs.forEach((l) => { G.layers[l.key] = { def: l, g: s('g', { class: `xl xl-${l.key}`, 'data-layer': l.key }), built: false, lbls: null }; });
    // areas: finest first, so coarser borders are drawn over it
    defs.filter((l) => l.area).reverse().forEach((l) => svg.append(G.layers[l.key].g));
    if (!lebanon && D.river) svg.append(s('g', { class: 'river deco' }, s('path', { class: 'r-out', d: D.river }),
      s('path', { class: 'r-mid', d: D.river }), s('path', { class: 'r-core', d: D.river })));
    svg.append(s('path', { class: 'outline', d: D.outline }));
    defs.filter((l) => !l.area).forEach((l) => svg.append(G.layers[l.key].g));
    svg.append(s('text', { class: 'lbl sea', x: D.sea[0], y: D.sea[1], text: 'البحر الأبيض المتوسط',
      transform: lebanon ? `rotate(-62 ${D.sea[0]} ${D.sea[1]})` : null }));
    G.focusLayer = s('g', { class: 'ex-focus' });
    G.labelLayer = s('g', { class: 'labels' });
    G.focusLbl = s('g', { class: 'labels' });
    svg.append(G.focusLayer, G.labelLayer, G.focusLbl);

    const { scale, nodes } = mapOverlays(title);
    $('gq-mapwrap').replaceChildren(svg, ...nodes);
    G.svg = svg;
    G.home = { x: D.view[0], y: D.view[1], w: D.view[2], h: D.view[3] };
    defs.forEach((l) => { if (exData(l.key)) exBuildLayer(l.key); });
    G.view = makeView(svg, D, patterns, (u) => {
      G.u = u; updateScale(scale, D, u); placeMarkers(u); exDeclutterSoon();
    }, exTap);
    G.view.fit(G.home, false);
    exApply();
  }

  function exBuildLayer(key) {
    const L = G.layers[key];
    if (!L || L.built) return;
    const items = exData(key), M = MODES[key];
    items.forEach((it) => {
      L.g.append(M.kind === 'area' ? areaEl(it, M.tint(it))
        : M.kind === 'line' ? riverEl(it, true)
          : M.kind === 'marks' ? mountainEl(it)
            : M.kind === 'isle' ? islandEl(it) : townEl(it));
    });
    L.built = true;
    placeMarkers(G.u);
  }

  // label <text>s for a layer, created the first time its names are shown
  function exBuildLabels(key) {
    const L = G.layers[key];
    if (L.lbls) return;
    const d = L.def;
    const rank = (it) => it.pop != null ? -it.pop : it.len != null ? -it.len : it.ele != null ? -it.ele : 0;
    const items = exData(key).slice().sort((a, b) => rank(a) - rank(b));
    L.lblGroup = s('g', { class: 'lbl-' + key });
    L.lbls = items.map((it) => {
      const t = s('text', { class: `lbl ${d.lbl}`, x: it.l[0], y: it.l[1], dy: d.dy ? d.dy + 'em' : null, text: it.name });
      L.lblGroup.append(t);
      return { t, it, x: it.l[0], y: it.l[1], n: it.name.length, fs: EX_FS[d.lbl], dy: d.dy || 0 };
    });
    // keep groups in priority order so higher-priority names paint on top
    const above = EX_LABEL_ORDER.slice(0, EX_LABEL_ORDER.indexOf(key)).reverse()
      .map((k) => G.layers[k] && G.layers[k].lblGroup).find((g) => g && g.parentNode);
    G.labelLayer.insertBefore(L.lblGroup, above || null);
  }

  // which layers are drawn, which area layer takes clicks, which names are on
  function exApply() {
    const st = EX.st[EX.map];
    const areas = EX_LAYERS[EX.map].filter((l) => l.area && st[l.key].show && G.layers[l.key].built);
    const finest = areas.length ? areas[areas.length - 1].key : null;
    G.baseTint.style.display = finest ? 'none' : '';
    Object.values(G.layers).forEach((L) => {
      const k = L.def.key, on = st[k].show && L.built;
      L.g.style.display = on ? '' : 'none';
      if (L.def.area) {
        L.g.classList.toggle('fill', k === finest);
        L.g.classList.toggle('edge', on && k !== finest);
      }
      const names = on && st[k].labels;
      if (names) exBuildLabels(k);
      if (L.lblGroup) L.lblGroup.style.display = names ? '' : 'none';
    });
    exDeclutterSoon();
  }

  // load munis / towns the first time they are switched on
  async function exEnsure(l) {
    const L = G.layers[l.key], st = EX.st[EX.map][l.key];
    if (L.built || L.loading) return;
    const token = G.token;
    L.loading = true;
    renderExPanel();
    try {
      const data = await load(l.load);
      if (l.load === 'munis') REF.Mu = data; else REF.T = data;
    } catch (e) {
      L.loading = false;
      L.failed = true;
      st.show = false;
      if (G.token === token) renderExPanel();
      return;
    }
    if (G.token !== token) return;   // left the explorer or switched map meanwhile
    L.loading = false;
    L.failed = false;
    exBuildLayer(l.key);
    exApply();
    renderExPanel();
  }

  function exSwatch(l) {
    const box = (...kids) => s('svg', { class: 'sw', viewBox: '0 0 24 16', 'aria-hidden': 'true' }, ...kids);
    if (l.area) {
      return box(s('rect', { x: 2, y: 2, width: 20, height: 12, fill: mix(l.sw, 0.35), stroke: '#1a1712',
        'stroke-width': l.key === 'govs' || l.key === 'quarters' ? 1.8 : 1, 'stroke-dasharray': l.key === 'cazas' ? '3 2' : null }));
    }
    if (l.key === 'rivers') {
      const d = 'M1 11C6 3 10 14 15 7s6-3 8-4';
      return box(s('path', { d, fill: 'none', stroke: '#000', 'stroke-width': 4, 'stroke-linecap': 'round' }),
        s('path', { d, fill: 'none', stroke: '#7094b8', 'stroke-width': 2.4, 'stroke-linecap': 'round' }));
    }
    if (l.key === 'mountains') return box(s('path', { d: 'M2 13l4-6 4 6M9 10l4-6 4 6M15 13l4-6 4 6', fill: 'none', stroke: '#5a3a18', 'stroke-width': 1.6, 'stroke-linejoin': 'round' }));
    if (l.key === 'islands') return box(s('circle', { cx: 12, cy: 8, r: 5, fill: 'none', stroke: '#1a1712', 'stroke-width': 1.6 }), s('circle', { cx: 12, cy: 8, r: 1.8, fill: '#5a3a18' }));
    return box(s('circle', { cx: 12, cy: 8, r: 4, fill: '#f0ede1', stroke: '#1a1712', 'stroke-width': 1.5 }));
  }

  function renderExPanel() {
    const st = EX.st[EX.map];
    const seg = (m, label) => h('button', { type: 'button', class: 'gq-seg-btn', 'aria-pressed': String(EX.map === m),
      onclick: () => { if (EX.map !== m) openExplore(m); } }, label);
    const rows = EX_LAYERS[EX.map].map((l) => {
      const L = G.layers[l.key], on = st[l.key].show;
      const note = L.loading ? 'جارٍ التحميل…' : L.failed ? 'تعذّر التحميل' : null;
      return h('li', { class: 'gq-layer' + (on ? ' on' : '') },
        h('label', { class: 'gq-layer-main' },
          h('input', { type: 'checkbox', checked: on, 'data-k': l.key + ':show', onchange: (e) => {
            st[l.key].show = e.target.checked;
            if (e.target.checked && l.load && !L.built) exEnsure(l);
            exApply();
            renderExPanel();
          } }),
          exSwatch(l), h('span', { text: l.name }), note ? h('small', { text: note }) : null),
        h('button', { type: 'button', class: 'gq-lbl-tog', 'aria-pressed': String(st[l.key].labels), disabled: !on,
          'aria-label': 'أسماء ' + l.name, title: st[l.key].labels ? 'إخفاء الأسماء' : 'إظهار الأسماء', 'data-k': l.key + ':labels',
          onclick: () => { st[l.key].labels = !st[l.key].labels; exApply(); renderExPanel(); } }, 'الأسماء'));
    });
    const focusKey = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.k : null;
    $('gq-q').replaceChildren(
      h('div', { class: 'gq-meta' }, h('span', { class: 'mode', text: 'استكشاف الخريطة' })),
      h('div', { class: 'gq-progress' }),
      h('div', { class: 'gq-seg', role: 'group', 'aria-label': 'الخريطة' }, seg('lebanon', 'لبنان'), seg('beirut', 'بيروت')),
      h('ul', { class: 'gq-layers', 'aria-label': 'الطبقات' }, ...rows),
      h('p', { class: 'gq-hint', text: 'اضغط على أي عنصر في الخريطة لتظهر معلوماته.' }));
    if (focusKey) {
      const el = $('gq-q').querySelector(`[data-k="${focusKey}"]`);
      if (el) el.focus({ preventScroll: true });
    }
  }

  // cell values in the info card that name another place become links to it
  const EX_LINKS = {
    'المحافظة': (it) => ['govs', [it.gov]],
    'القضاء': (it) => ['cazas', [it.caza]],
    'الحيّ': (it) => ['quarters', [it.quarter]],
    'الأقضية': (it) => ['cazas', it.cazas],
    'المناطق': (it) => ['sectors', it.sectors.map((n) => 's' + n)],
    'المحافظات': (it) => ['govs', it.govs],
    'يمرّ في محافظات': (it) => ['govs', it.govs],
  };
  function exCell(item, k) {
    const f = EX_LINKS[k];
    if (!f) return null;
    const [key, ids] = f(item);
    if (!G.layers[key] || !ids || !ids.length) return null;
    const idx = exById(key);
    const out = [];
    ids.forEach((id, i) => {
      const it = idx.get(id);
      if (!it) return;
      if (out.length) out.push('، ');
      out.push(h('button', { type: 'button', class: 'gq-link', text: it.name, onclick: () => exFocus(key, id, true) }));
    });
    return out.length ? out : null;
  }

  function renderExSide() {
    const f = G.focus;
    const links = h('div', { class: 'gq-side-links' }, h('button', { type: 'button', class: 'gq-link', text: 'القائمة', onclick: openMenu }));
    if (!f) {
      $('gq-side').replaceChildren(h('div', { class: 'gq-info gq-ex-empty' },
        h('p', { text: 'لم تختر شيئاً بعد. اضغط على محافظة أو قضاء أو نهر أو جبل… لتظهر هنا معلوماته.' })), links);
      return;
    }
    const l = G.layers[f.key].def;
    $('gq-side').replaceChildren(infoTable(f.it, { mode: f.key, kicker: l.noun, cell: exCell }), links);
    $('gq-side').scrollTop = 0;
  }

  function exTap(target) {
    if (!G || G.phase !== 'view') return;
    const el = target && target.closest ? target.closest('[data-id]') : null;
    const g = el && el.closest('[data-layer]');
    if (!el || !g) { exFocus(null); return; }
    exFocus(g.getAttribute('data-layer'), el.getAttribute('data-id'), false);
  }

  // highlight one item (drawn on its own layer, so it shows even if its layer is off)
  function exFocus(key, id, zoom) {
    G.focusLayer.replaceChildren();
    G.focusLbl.replaceChildren();
    G.markers.forEach((m) => m.el.remove());
    G.markers = [];
    const it = key ? exById(key).get(id) : null;
    G.focus = it ? { key, id, it } : null;
    if (it) {
      const M = MODES[key], d = G.layers[key].def;
      let shape = null;
      if (M.kind === 'area') shape = s('path', { class: 'hl-area', d: it.d });
      else if (M.kind === 'line') shape = s('g', { class: 'hl-line' }, s('path', { class: 'o', d: it.d }), s('path', { class: 'i', d: it.d }));
      else if (M.kind === 'marks') {
        shape = s('g', { class: 'hl-mtn' }, s('path', { class: 'zone', d: it.hit }),
          s('path', { class: 'marks', d: it.marks.map(([x, y]) => `M${(x - 3.2).toFixed(1)} ${(y + 2.3).toFixed(1)}l3.2 -4.6 3.2 4.6`).join('') }));
      } else if (M.kind === 'isle' && it.d) shape = s('path', { class: 'hl-area', d: it.d });
      if (shape) G.focusLayer.append(shape);
      if (it.c) {
        const el = s('g', { class: 'hl-dot' }, s('circle', { class: 'glow', r: 17 }), s('circle', { class: 'ring', r: M.kind === 'isle' ? 8 : 6 }));
        G.focusLayer.append(el);
        G.markers.push({ el, x: it.c[0], y: it.c[1] });
      }
      if (key === 'govs' && it.cp) {
        const el = s('g', { class: 'cap-star' }, s('path', { d: starPath(11, 4.6) }), it.cap !== it.name ? s('text', { y: 24, text: it.cap }) : null);
        G.focusLbl.append(el);
        G.markers.push({ el, x: it.cp[0], y: it.cp[1] });
      }
      const t = s('text', { class: `lbl focus ${d.lbl}`, x: it.l[0], y: it.l[1], dy: d.dy ? d.dy + 'em' : null, text: it.name });
      G.focusLbl.append(t);
      G.focusLabel = { t, x: it.l[0], y: it.l[1], n: it.name.length, fs: EX_FS[d.lbl] + 1, dy: d.dy || 0 };
      placeMarkers(G.u);
      if (zoom) {
        let b;
        if (shape) { const r = shape.getBBox(); b = { x: r.x, y: r.y, w: r.width, h: r.height }; }
        else b = { x: it.c[0] - 2, y: it.c[1] - 2, w: 4, h: 4 };
        exReveal(b);
      }
    } else G.focusLabel = null;
    renderExSide();
    exDeclutterSoon();
  }

  function exReveal(b) {
    const v = G.view.current();
    if (b.x >= v.x && b.y >= v.y && b.x + b.w <= v.x + v.w && b.y + b.h <= v.y + v.h) return;
    const pad = Math.max(b.w, b.h) * 0.35 + G.D.view[2] / 60;
    let box = { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad };
    if (box.w < v.w && box.h < v.h) box = { x: b.x + b.w / 2 - v.w / 2, y: b.y + b.h / 2 - v.h / 2, w: v.w, h: v.h };
    G.view.fit(box, true);
  }

  // hide names that would overlap a more important one, and names off screen
  let exRaf = 0;
  function exDeclutterSoon() {
    if (exRaf) return;
    exRaf = requestAnimationFrame(() => { exRaf = 0; exDeclutter(); });
  }
  function exDeclutter() {
    if (!G || G.phase !== 'view' || !G.svg || !G.svg.isConnected) return;
    const r = G.svg.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const v = G.view.current(), u = G.u;
    const lz = parseFloat(G.svg.style.getPropertyValue('--lz')) || 1;
    const ox = (r.width - v.w / u) / 2, oy = (r.height - v.h / u) / 2;
    const CELL = 64, grid = new Map(), placed = [];
    const boxOf = (e) => {
      const fs = e.fs * lz, w = e.n * fs * 0.5 + 8, hh = fs * 1.3;
      const cx = (e.x - v.x) / u + ox, cy = (e.y - v.y) / u + oy + e.dy * fs;
      return { x0: cx - w / 2, x1: cx + w / 2, y0: cy - hh / 2, y1: cy + hh / 2 };
    };
    const cells = (b, fn) => {
      for (let gx = Math.floor(b.x0 / CELL); gx <= Math.floor(b.x1 / CELL); gx++) {
        for (let gy = Math.floor(b.y0 / CELL); gy <= Math.floor(b.y1 / CELL); gy++) {
          if (fn(gx + ',' + gy) === false) return false;
        }
      }
      return true;
    };
    const add = (b) => {
      const i = placed.push(b) - 1;
      cells(b, (k) => { (grid.get(k) || grid.set(k, []).get(k)).push(i); });
    };
    const free = (b) => cells(b, (k) => !(grid.get(k) || []).some((i) => {
      const o = placed[i];
      return o.x0 < b.x1 && b.x0 < o.x1 && o.y0 < b.y1 && b.y0 < o.y1;
    }));
    if (G.focusLabel) add(boxOf(G.focusLabel));
    const fid = G.focus ? G.focus.key + '/' + G.focus.id : '';
    EX_LABEL_ORDER.forEach((k) => {
      const L = G.layers[k];
      if (!L || !L.lbls || L.lblGroup.style.display === 'none') return;
      L.lbls.forEach((e) => {
        const b = boxOf(e);
        let ok = k + '/' + e.it.id !== fid && b.x1 > 0 && b.x0 < r.width && b.y1 > 0 && b.y0 < r.height;
        if (ok) ok = free(b);
        if (ok) add(b);
        e.t.style.display = ok ? '' : 'none';
      });
    });
  }

  // keyboard: Enter confirms / advances, Escape clears the selection
  document.addEventListener('keydown', (e) => {
    if (!G || $('gq-play').hidden) return;
    const tag = (e.target && e.target.tagName) || '';
    if (/INPUT|SELECT|TEXTAREA/.test(tag)) return;
    if (G.phase === 'view') {
      if (e.key === 'Escape' && G.focus) exFocus(null);
      return;
    }
    if (e.key === 'Escape' && G.phase === 'ask') select(null);
    if (e.key === 'Enter' && tag !== 'BUTTON') {
      if (G.phase === 'ask' && G.sel) confirm();
      else if (G.phase === 'reveal') advance();
    }
  });

  $('gq-menu-link').addEventListener('click', openMenu);
  initStart();
})();
