// /lebanon/ — photo map. No map library: the base map is an inline SVG of Lebanon's
// OpenStreetMap outline (built by tools/build_trips.py), and this file does the
// zooming, panning, marker grouping and the flights between photos.
(function () {
  'use strict';

  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  var mobile = window.matchMedia('(max-width: 719px)');

  var mapEl = document.getElementById('map');
  var svg = document.getElementById('map-svg');
  var world = svg.querySelector('.world');
  var markerLayer = document.getElementById('map-markers');
  var popLayer = document.getElementById('map-pop');

  var el = {
    prev: document.getElementById('photo-prev'),
    next: document.getElementById('photo-next'),
    count: document.getElementById('photo-count'),
    list: document.getElementById('photo-list'),
    sheet: document.getElementById('photo-sheet'),
    sheetBody: document.getElementById('photo-sheet-body'),
    sheetCount: document.getElementById('photo-sheet-count'),
    sheetClose: document.getElementById('photo-sheet-close'),
    zoomIn: document.getElementById('zoom-in'),
    zoomOut: document.getElementById('zoom-out'),
    zoomFit: document.getElementById('zoom-fit')
  };

  // ── Projection: the same equirectangular projection as the base map ──────────
  var BBOX = JSON.parse(svg.getAttribute('data-bbox'));   // s, w, n, e
  var VIEW = JSON.parse(svg.getAttribute('data-view'));   // x, y, w, h: Lebanon, padded
  var COS = Math.cos((BBOX[0] + BBOX[2]) / 2 * Math.PI / 180);
  var UNIT = 1000 / ((BBOX[3] - BBOX[1]) * COS);
  function project(lng, lat) { return [(lng - BBOX[1]) * COS * UNIT, (BBOX[2] - lat) * UNIT]; }

  var MARKER = 44;          // marker size, px
  var GROUP_R = 48;         // markers closer than this on screen are grouped
  var FAN_R = 34;           // radius of the ring for markers that never separate
  var PHOTO_ZOOM = 8;       // zoom for a single photo, relative to the whole-country view
  var MAX_ZOOM = 16;
  var MIN_ZOOM = 1;        // the whole-country view is as far out as it goes

  // ── Camera: centre (world units) and scale (px per world unit) ───────────────
  var W = 0, H = 0;
  var cam = { x: VIEW[0] + VIEW[2] / 2, y: VIEW[1] + VIEW[3] / 2, k: 1 };
  var fitK = 1;
  var touched = false;      // has the visitor moved the map?
  var anim = null;          // running animation frame

  function insets() {
    return mobile.matches ? { l: 10, t: 116, r: 10, b: 10 } : { l: 352, t: 24, r: 72, b: 24 };
  }
  function fitCam() {
    var i = insets();
    var aw = Math.max(W - i.l - i.r, 50), ah = Math.max(H - i.t - i.b, 50);
    var k = Math.min(aw / VIEW[2], ah / VIEW[3]);
    return {
      x: VIEW[0] + VIEW[2] / 2 - (i.l - i.r) / 2 / k,
      y: VIEW[1] + VIEW[3] / 2 - (i.t - i.b) / 2 / k,
      k: k
    };
  }
  function clampK(k) { return Math.max(fitK * MIN_ZOOM, Math.min(fitK * MAX_ZOOM, k)); }
  function clampCam() {
    cam.k = clampK(cam.k);
    cam.x = Math.max(VIEW[0], Math.min(VIEW[0] + VIEW[2], cam.x));
    cam.y = Math.max(VIEW[1], Math.min(VIEW[1] + VIEW[3], cam.y));
  }
  function toScreen(x, y) { return [W / 2 + (x - cam.x) * cam.k, H / 2 + (y - cam.y) * cam.k]; }
  function toWorld(sx, sy) { return [cam.x + (sx - W / 2) / cam.k, cam.y + (sy - H / 2) / cam.k]; }

  function measure() {
    var r = mapEl.getBoundingClientRect();
    W = r.width; H = r.height;
    fitK = fitCam().k;
  }

  // ── Animation ────────────────────────────────────────────────────────────────
  function stop() { if (anim) { cancelAnimationFrame(anim); anim = null; } }
  function ease(t) { return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

  // Smooth zoom and pan (van Wijk & Nuij, 2003): for a long move the view zooms
  // out, travels, and zooms back in, as one continuous motion.
  function flight(a, b) {
    var rho = Math.SQRT2, rho2 = 2, rho4 = 4;
    var ux0 = a[0], uy0 = a[1], w0 = a[2], ux1 = b[0], uy1 = b[1], w1 = b[2];
    var dx = ux1 - ux0, dy = uy1 - uy0, d2 = dx * dx + dy * dy, S, f;
    if (d2 < 1e-12) {
      S = Math.log(w1 / w0) / rho;
      f = function (t) { return [ux0 + t * dx, uy0 + t * dy, w0 * Math.exp(rho * t * S)]; };
    } else {
      var d1 = Math.sqrt(d2);
      var b0 = (w1 * w1 - w0 * w0 + rho4 * d2) / (2 * w0 * rho2 * d1);
      var b1 = (w1 * w1 - w0 * w0 - rho4 * d2) / (2 * w1 * rho2 * d1);
      var r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
      var r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
      S = (r1 - r0) / rho;
      f = function (t) {
        var s = t * S, c0 = Math.cosh(r0);
        var u = w0 / (rho2 * d1) * (c0 * Math.tanh(rho * s + r0) - Math.sinh(r0));
        return [ux0 + u * dx, uy0 + u * dy, w0 * c0 / Math.cosh(rho * s + r0)];
      };
    }
    f.duration = Math.abs(S) * 1000;
    return f;
  }

  // Move the camera to target {x, y, k}; done() runs on arrival.
  function flyTo(target, done, opts) {
    stop();
    opts = opts || {};
    if (reduceMotion.matches) {
      cam.x = target.x; cam.y = target.y; cam.k = target.k;
      render();
      if (done) done();
      return;
    }
    var f = flight([cam.x, cam.y, W / cam.k], [target.x, target.y, W / target.k]);
    var dur = opts.duration || Math.max(350, Math.min(2400, f.duration * (opts.speed || 1.1)));
    var t0 = performance.now();
    (function frame(now) {
      var t = Math.min(1, (now - t0) / dur);
      var v = f(ease(t));
      cam.x = v[0]; cam.y = v[1]; cam.k = W / v[2];
      render();
      if (t < 1) anim = requestAnimationFrame(frame);
      else { anim = null; cam.x = target.x; cam.y = target.y; cam.k = target.k; render(); if (done) done(); }
    })(t0);
  }

  // Zoom by a factor about a screen point, animated.
  function zoomBy(factor, sx, sy) {
    if (sx == null) { sx = W / 2; sy = H / 2; }
    touched = true;
    var p = toWorld(sx, sy);
    var k = clampK(cam.k * factor);
    var target = { x: p[0] - (sx - W / 2) / k, y: p[1] - (sy - H / 2) / k, k: k };
    target.x = Math.max(VIEW[0], Math.min(VIEW[0] + VIEW[2], target.x));
    target.y = Math.max(VIEW[1], Math.min(VIEW[1] + VIEW[3], target.y));
    flyTo(target, null, { duration: 320 });
  }

  // ── Photos and markers ───────────────────────────────────────────────────────
  var photos = [];
  var current = -1;
  var groups = [];              // current grouping: arrays of photo indexes
  var groupKey = '';
  var clusterEls = {};          // group key → cluster button
  var fanned = {};              // photo index → [dx, dy] offset on a ring
  var cardEl = null;            // desktop photo card

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(iso + 'T00:00:00Z');
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  }
  function fmtCoord(lat, lng) {
    return Math.abs(lat).toFixed(4) + '° ' + (lat >= 0 ? 'N' : 'S') + ', ' +
      Math.abs(lng).toFixed(4) + '° ' + (lng >= 0 ? 'E' : 'W');
  }
  function placeName(p) { return p.place || 'Unnamed place'; }
  function label(p) { return placeName(p) + (p.date ? ', ' + fmtDate(p.date) : ''); }

  // Markers grow in when they appear (a group splits or forms).
  function pop(node) {
    var inner = node.firstElementChild;
    if (reduceMotion.matches || !inner || !inner.animate) return;
    inner.animate([{ transform: 'scale(.5)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }],
      { duration: 240, easing: 'cubic-bezier(.2,.7,.3,1)' });
  }

  // Group markers that would overlap at the current scale. Markers that still
  // overlap at the closest zoom are spread on a small ring instead.
  function regroup() {
    var atMax = cam.k >= fitK * MAX_ZOOM * 0.98;
    var taken = [], out = [];
    for (var i = 0; i < photos.length; i++) {
      if (taken[i]) continue;
      var g = [i]; taken[i] = true;
      for (var j = i + 1; j < photos.length; j++) {
        if (taken[j]) continue;
        var dx = (photos[j].wx - photos[i].wx) * cam.k, dy = (photos[j].wy - photos[i].wy) * cam.k;
        if (dx * dx + dy * dy < GROUP_R * GROUP_R) { g.push(j); taken[j] = true; }
      }
      out.push(g);
    }
    fanned = {};
    var visible = [];
    out.forEach(function (g) {
      if (g.length > 1 && atMax) {
        g.forEach(function (idx, n) {
          var a = -Math.PI / 2 + n * 2 * Math.PI / g.length;
          fanned[idx] = [Math.cos(a) * FAN_R, Math.sin(a) * FAN_R];
          visible.push([idx]);
        });
      } else visible.push(g);
    });
    var key = visible.map(function (g) { return g.join('.'); }).join('|');
    if (key === groupKey) return;
    groups = visible; groupKey = key;

    var keep = {};
    groups.forEach(function (g) {
      if (g.length === 1) {
        var m = photos[g[0]].el;
        if (m.hidden) { m.hidden = false; m._pop = true; }
        return;
      }
      g.forEach(function (idx) { photos[idx].el.hidden = true; });
      var k = g.join('.');
      keep[k] = true;
      if (!clusterEls[k]) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'pcluster';
        b.innerHTML = '<span aria-hidden="true">' + g.length + '</span>';
        b.setAttribute('aria-label', g.length + ' photos: ' +
          g.map(function (idx) { return placeName(photos[idx]); }).join(', ') + '. Zoom in');
        b.addEventListener('click', function () { openGroup(g); });
        markerLayer.appendChild(b);
        clusterEls[k] = b;
        b._pop = true;
      }
    });
    Object.keys(clusterEls).forEach(function (k) {
      if (keep[k]) return;
      var hadFocus = document.activeElement === clusterEls[k];
      clusterEls[k].remove();
      delete clusterEls[k];
      if (hadFocus) focusPhotoOrGroup(Number(k.split('.')[0]));
    });
  }

  function focusPhotoOrGroup(idx) {
    var m = photos[idx].el;
    if (!m.hidden) { m.focus({ preventScroll: true }); return; }
    Object.keys(clusterEls).forEach(function (k) {
      if (k.split('.').map(Number).indexOf(idx) >= 0) clusterEls[k].focus({ preventScroll: true });
    });
  }

  function place(node, sx, sy) {
    node.style.transform = 'translate(' + (sx - MARKER / 2).toFixed(1) + 'px,' + (sy - MARKER / 2).toFixed(1) + 'px)';
    if (node._pop) { node._pop = false; pop(node); }
  }

  function render() {
    world.setAttribute('transform',
      'translate(' + (W / 2 - cam.x * cam.k).toFixed(2) + ' ' + (H / 2 - cam.y * cam.k).toFixed(2) +
      ') scale(' + cam.k.toFixed(5) + ')');
    hatch.setAttribute('patternTransform', 'rotate(45) scale(' + (1 / cam.k).toFixed(5) + ')');
    seaLines.setAttribute('patternTransform', 'scale(' + (1 / cam.k).toFixed(5) + ')');
    if (!photos.length) return;
    regroup();
    groups.forEach(function (g) {
      if (g.length === 1) {
        var p = photos[g[0]], s = toScreen(p.wx, p.wy), o = fanned[g[0]];
        if (o) { s[0] += o[0]; s[1] += o[1]; }
        p.sx = s[0]; p.sy = s[1];
        place(p.el, s[0], s[1]);
      } else {
        var x = 0, y = 0;
        g.forEach(function (idx) { x += photos[idx].wx; y += photos[idx].wy; });
        var c = toScreen(x / g.length, y / g.length);
        place(clusterEls[g.join('.')], c[0], c[1]);
      }
    });
    placeCard();
  }

  // ── Photo card: above its marker on desktop, a bottom sheet on phones ─────────
  function cardHTML(p, i) {
    var name = p.place ? esc(p.place) : '<span class="todo">TODO: place name</span>';
    return '<article class="pcard" aria-labelledby="pc-' + i + '">' +
      '<img src="' + esc(p.file) + '" width="' + p.width + '" height="' + p.height + '" alt="" />' +
      '<div class="pcard-body">' +
      '<h2 id="pc-' + i + '" tabindex="-1">' + name + '</h2>' +
      (p.date ? '<p class="pcard-date"><time datetime="' + esc(p.date) + '">' + fmtDate(p.date) + '</time></p>' : '') +
      '<p class="coord">' + (p.approx ? '<span title="Approximate: the landmark, not where the photo was taken">≈ </span>' : '') +
        fmtCoord(p.lat, p.lng) + (p.approx ? '<span class="visually-hidden"> (approximate)</span>' : '') + '</p>' +
      (p.caption ? '<p class="pcard-cap">' + esc(p.caption) + '</p>' : '') +
      '</div></article>';
  }

  function placeCard() {
    if (!cardEl || current < 0) return;
    var hide = !cardEl._ready || photos[current].el.hidden;
    cardEl.style.visibility = hide ? 'hidden' : '';
    if (hide) return;
    var x = photos[current].sx, y = photos[current].sy;
    cardEl.style.transform = 'translate(' + Math.round(x - cardEl.offsetWidth / 2) + 'px,' +
      Math.round(y - MARKER / 2 - 14 - cardEl.offsetHeight) + 'px)';
  }

  // The open photo's district (qada) is hatched, as a clicked district is in the game.
  var cazaPaths = [].slice.call(svg.querySelectorAll('.lb-cazas path'));
  var selPath = svg.querySelector('.lb-sel');
  var hatch = svg.querySelector('#lb-hatch');
  var seaLines = svg.querySelector('#lb-sea-lines');
  function cazaOf(p) {
    if (!svg.createSVGPoint) return null;
    var pt = svg.createSVGPoint();
    pt.x = p.wx; pt.y = p.wy;
    for (var n = 0; n < cazaPaths.length; n++) {
      try { if (cazaPaths[n].isPointInFill(pt)) return cazaPaths[n]; } catch (e) { return null; }
    }
    return null;
  }
  function markCaza(i) {
    var c = i != null && i >= 0 && photos[i] ? photos[i].caza : null;
    if (c) {
      selPath.setAttribute('d', c.getAttribute('d'));
      svg.style.setProperty('--sel-gov', getComputedStyle(c).getPropertyValue('--gov').trim());
    }
    selPath.toggleAttribute('hidden', !c);
  }

  function setCount() {
    var text = (current < 0 ? '–' : current + 1) + ' / ' + photos.length;
    el.count.textContent = text;
    el.sheetCount.textContent = text;
    photos.forEach(function (p, i) { p.el.classList.toggle('is-current', i === current); });
  }

  function closeCard(restoreFocus) {
    if (cardEl) { cardEl.remove(); cardEl = null; }
    el.sheet.hidden = true;
    markCaza(null);
    if (restoreFocus && current >= 0) focusPhotoOrGroup(current);
  }

  // Build the card for photo i, still hidden, so its size is known before moving.
  function prepareCard(i) {
    closeCard(false);
    markCaza(i);
    var html = cardHTML(photos[i], i);
    if (mobile.matches) {
      el.sheetBody.innerHTML = html;
      el.sheet.hidden = false;
      return { h: el.sheet.offsetHeight };
    }
    cardEl = document.createElement('div');
    cardEl.className = 'photo-pop';
    cardEl.innerHTML = '<button type="button" class="pop-close" aria-label="Close photo">×</button>' + html;
    cardEl.style.visibility = 'hidden';
    cardEl.querySelector('.pop-close').addEventListener('click', function () { closeCard(true); });
    popLayer.appendChild(cardEl);
    return { h: cardEl.offsetHeight };
  }

  function showCard(i, focus) {
    if (cardEl) {
      cardEl._ready = true;
      placeCard();
      if (!reduceMotion.matches && cardEl.animate) {
        cardEl.firstElementChild.nextElementSibling.animate(
          [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
          { duration: 200, easing: 'ease-out' });
      }
    }
    if (focus) {
      var h = document.getElementById('pc-' + i);
      if (h) h.focus({ preventScroll: true });
    }
  }

  // The camera that shows photo i at scale k, clear of the panel and the card.
  function photoCam(i, k, size) {
    var p = photos[i], ins = insets(), sx, sy;
    if (mobile.matches) {
      sx = W / 2;
      sy = ins.t + (H - size.h - ins.t) / 2 + MARKER / 2;
    } else {
      sx = ins.l + (W - ins.l - ins.r) / 2;
      sy = Math.min(H - MARKER, Math.max(H / 2, ins.t + size.h + MARKER / 2 + 24));
    }
    var o = fannedOffset(i, k);
    return { x: p.wx - (sx - o[0] - W / 2) / k, y: p.wy - (sy - o[1] - H / 2) / k, k: k };
  }

  // Where photo i will sit on its ring at scale k, if it shares a spot with others.
  function fannedOffset(i, k) {
    if (k < fitK * MAX_ZOOM * 0.98) return [0, 0];
    var same = [];
    photos.forEach(function (q, j) {
      if (Math.hypot(q.wx - photos[i].wx, q.wy - photos[i].wy) * k < GROUP_R) same.push(j);
    });
    if (same.length < 2) return [0, 0];
    var a = -Math.PI / 2 + same.indexOf(i) * 2 * Math.PI / same.length;
    return [Math.cos(a) * FAN_R, Math.sin(a) * FAN_R];
  }

  // Scale at which the photos in `idxs` no longer group with `others`.
  function separateK(idxs, others) {
    var need = 0;
    idxs.forEach(function (i) {
      others.forEach(function (j) {
        if (i === j) return;
        var d = Math.hypot(photos[j].wx - photos[i].wx, photos[j].wy - photos[i].wy);
        need = Math.max(need, d > 0 ? GROUP_R * 1.15 / d : Infinity);
      });
    });
    return Math.min(need, fitK * MAX_ZOOM);
  }
  function allIdx() { return photos.map(function (p, i) { return i; }); }

  function go(i, focus) {
    if (!photos.length) return;
    i = (i + photos.length) % photos.length;
    current = i;
    setCount();
    var size = prepareCard(i);
    touched = true;
    var k = clampK(Math.max(cam.k, fitK * PHOTO_ZOOM, separateK([i], allIdx())));
    flyTo(photoCam(i, k, size), function () { showCard(i, focus); }, { speed: 1.25 });
  }

  function openPhoto(i) {
    current = i;
    setCount();
    var size = prepareCard(i);
    // Move the view only if the card would not fit where the marker is.
    var p = photos[i], ins = insets();
    var cardTop = p.sy - MARKER / 2 - 14 - size.h;
    var off = mobile.matches ? (p.sy > H - size.h - 20 || p.sy < ins.t)
                             : (cardTop < 8 || p.sx < ins.l + 160 || p.sx > W - 160);
    if (off) flyTo(photoCam(i, cam.k, size), function () { showCard(i, true); }, { duration: 450 });
    else showCard(i, true);
  }

  // Zoom in on a group until its markers separate (or fan out at the closest zoom).
  function openGroup(g) {
    touched = true;
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    g.forEach(function (idx) {
      var p = photos[idx];
      x0 = Math.min(x0, p.wx); x1 = Math.max(x1, p.wx); y0 = Math.min(y0, p.wy); y1 = Math.max(y1, p.wy);
    });
    var ins = insets(), aw = W - ins.l - ins.r - 2 * MARKER, ah = H - ins.t - ins.b - 2 * MARKER;
    var fit = Math.min(aw / Math.max(x1 - x0, 1e-6), ah / Math.max(y1 - y0, 1e-6));
    var k = clampK(Math.min(fit, Math.max(separateK(g, g) * 1.3, cam.k * 2)));
    var sx = ins.l + (W - ins.l - ins.r) / 2, sy = ins.t + (H - ins.t - ins.b) / 2;
    var cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    flyTo({ x: cx - (sx - W / 2) / k, y: cy - (sy - H / 2) / k, k: k }, null, { speed: 1 });
  }

  function fitAll() {
    touched = false;
    flyTo(fitCam(), null, { speed: 1 });
  }

  // ── Pointer: drag to pan (with a little glide), pinch and wheel to zoom ───────
  var pointers = {};
  var drag = null;
  function onControl(t) { return t.closest && t.closest('button, a, .photo-pop'); }

  mapEl.addEventListener('pointerdown', function (e) {
    if (onControl(e.target) || e.button > 0) return;
    stop();
    mapEl.setPointerCapture(e.pointerId);
    pointers[e.pointerId] = [e.clientX, e.clientY];
    var ids = Object.keys(pointers);
    var r = mapEl.getBoundingClientRect();
    if (ids.length === 1) {
      drag = { x: e.clientX, y: e.clientY, moved: 0, vx: 0, vy: 0, t: performance.now() };
    } else if (ids.length === 2) {
      var a = pointers[ids[0]], b = pointers[ids[1]];
      var mx = (a[0] + b[0]) / 2 - r.left, my = (a[1] + b[1]) / 2 - r.top;
      drag = { pinch: true, d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, k: cam.k, w: toWorld(mx, my), moved: 99 };
    }
    mapEl.classList.add('is-dragging');
  });

  mapEl.addEventListener('pointermove', function (e) {
    if (!pointers[e.pointerId] || !drag) return;
    pointers[e.pointerId] = [e.clientX, e.clientY];
    var r = mapEl.getBoundingClientRect();
    if (drag.pinch) {
      var ids = Object.keys(pointers);
      if (ids.length < 2) return;
      var a = pointers[ids[0]], b = pointers[ids[1]];
      var mx = (a[0] + b[0]) / 2 - r.left, my = (a[1] + b[1]) / 2 - r.top;
      cam.k = clampK(drag.k * Math.hypot(a[0] - b[0], a[1] - b[1]) / drag.d);
      cam.x = drag.w[0] - (mx - W / 2) / cam.k;
      cam.y = drag.w[1] - (my - H / 2) / cam.k;
    } else {
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y, now = performance.now(), dt = Math.max(now - drag.t, 1);
      drag.moved += Math.abs(dx) + Math.abs(dy);
      drag.vx = .8 * (dx / dt) + .2 * drag.vx; drag.vy = .8 * (dy / dt) + .2 * drag.vy;
      drag.x = e.clientX; drag.y = e.clientY; drag.t = now;
      cam.x -= dx / cam.k; cam.y -= dy / cam.k;
    }
    if (drag.moved > 3) touched = true;
    clampCam();
    render();
  });

  function endPointer(e) {
    if (!pointers[e.pointerId]) return;
    delete pointers[e.pointerId];
    if (Object.keys(pointers).length) return;
    mapEl.classList.remove('is-dragging');
    var d = drag; drag = null;
    if (!d) return;
    if (d.moved < 4) { if (e.type === 'pointerup') closeCard(false); return; }   // a tap on the map
    if (d.pinch || reduceMotion.matches || performance.now() - d.t > 80) return;
    var vx = d.vx, vy = d.vy, last = performance.now();
    anim = requestAnimationFrame(function glide(now) {
      var dt = now - last; last = now;
      var f = Math.pow(.94, dt / 16);
      vx *= f; vy *= f;
      if (Math.hypot(vx, vy) < .02) { anim = null; return; }
      cam.x -= vx * dt / cam.k; cam.y -= vy * dt / cam.k;
      clampCam(); render();
      anim = requestAnimationFrame(glide);
    });
  }
  mapEl.addEventListener('pointerup', endPointer);
  mapEl.addEventListener('pointercancel', endPointer);

  mapEl.addEventListener('wheel', function (e) {
    if (e.target.closest && e.target.closest('.photo-pop')) return;
    e.preventDefault();
    stop();
    touched = true;
    var r = mapEl.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    var p = toWorld(sx, sy);
    var unit = e.deltaMode === 1 ? .05 : e.deltaMode ? 1 : .002;
    cam.k = clampK(cam.k * Math.pow(2, -e.deltaY * unit * (e.ctrlKey ? 5 : 1)));
    cam.x = p[0] - (sx - W / 2) / cam.k;
    cam.y = p[1] - (sy - H / 2) / cam.k;
    clampCam();
    render();
  }, { passive: false });

  mapEl.addEventListener('dblclick', function (e) {
    if (onControl(e.target)) return;
    var r = mapEl.getBoundingClientRect();
    zoomBy(e.shiftKey ? .5 : 2, e.clientX - r.left, e.clientY - r.top);
  });

  // Keyboard, when the map itself has focus.
  mapEl.addEventListener('keydown', function (e) {
    if (e.target !== mapEl) return;
    var step = 80 / cam.k;
    switch (e.key) {
      case 'ArrowLeft': cam.x -= step; break;
      case 'ArrowRight': cam.x += step; break;
      case 'ArrowUp': cam.y -= step; break;
      case 'ArrowDown': cam.y += step; break;
      case '+': case '=': e.preventDefault(); zoomBy(2); return;
      case '-': case '_': e.preventDefault(); zoomBy(.5); return;
      case '0': e.preventDefault(); fitAll(); return;
      default: return;
    }
    e.preventDefault(); stop(); touched = true; clampCam(); render();
  });

  el.zoomIn.addEventListener('click', function () { zoomBy(2); });
  el.zoomOut.addEventListener('click', function () { zoomBy(.5); });
  el.zoomFit.addEventListener('click', fitAll);
  el.prev.addEventListener('click', function () { go(current < 0 ? photos.length - 1 : current - 1, true); });
  el.next.addEventListener('click', function () { go(current + 1, true); });
  el.sheetClose.addEventListener('click', function () { closeCard(true); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && (cardEl || !el.sheet.hidden)) closeCard(true);
  });

  window.addEventListener('resize', function () {
    measure();
    if (!touched) { var f = fitCam(); cam.x = f.x; cam.y = f.y; cam.k = f.k; }
    else clampCam();
    render();
  });
  mobile.addEventListener('change', function () {
    if (current >= 0 && (cardEl || !el.sheet.hidden)) { var i = current; prepareCard(i); render(); showCard(i, false); }
  });

  // ── Start: the whole country, then the photos ─────────────────────────────────
  measure();
  (function () { var f = fitCam(); cam.x = f.x; cam.y = f.y; cam.k = f.k; })();
  render();

  fetch('/lebanon/trips.json')
    .then(function (r) { return r.json(); })
    .then(function (data) {
      photos = data.filter(function (p) { return p.lat != null && p.lng != null; })
        .sort(function (a, b) { return (a.date || '9999').localeCompare(b.date || '9999') || a.id.localeCompare(b.id); });

      photos.forEach(function (p, i) {
        var w = project(p.lng, p.lat);
        p.wx = w[0]; p.wy = w[1];
        p.caza = cazaOf(p);
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'pm';
        b.title = label(p);
        b.setAttribute('aria-label', 'Photo: ' + label(p));
        b.innerHTML = '<img src="' + esc(p.thumb) + '" width="' + MARKER + '" height="' + MARKER + '" alt="" />';
        b._pop = true;
        b.addEventListener('click', function () { openPhoto(i); });
        markerLayer.appendChild(b);
        p.el = b;

        var li = document.createElement('li');
        var lb = document.createElement('button');
        lb.type = 'button';
        lb.innerHTML = esc(placeName(p)) + (p.date ? ' <span class="d">· ' + fmtDate(p.date) + '</span>' : '');
        lb.addEventListener('click', function () { go(i, true); });
        li.appendChild(lb);
        el.list.appendChild(li);
      });

      setCount();
      el.prev.disabled = el.next.disabled = photos.length === 0;
      render();
    })
    .catch(function () {
      el.count.textContent = 'Photos could not be loaded.';
    });
})();
