// /lebanon/ — photo map. Needs Leaflet and Leaflet.markercluster (loaded before this file).
(function () {
  'use strict';

  var LEBANON = [[33.05, 35.10], [34.70, 36.63]];
  var BRUSSELS = [50.85, 4.35];
  var PHOTO_ZOOM = 16;
  // Base map: standard OpenStreetMap tiles, muted to greys by CSS (lebanon.css) and
  // inverted for the dark theme. To use a provider with its own light/dark styles,
  // put its two URLs here and drop the CSS filters.
  var TILES = {
    light: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    dark: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
  };
  var ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

  var root = document.documentElement;
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  var mobile = window.matchMedia('(max-width: 719px)');

  var el = {
    prev: document.getElementById('photo-prev'),
    next: document.getElementById('photo-next'),
    count: document.getElementById('photo-count'),
    list: document.getElementById('photo-list'),
    sheet: document.getElementById('photo-sheet'),
    sheetBody: document.getElementById('photo-sheet-body'),
    sheetCount: document.getElementById('photo-sheet-count'),
    sheetClose: document.getElementById('photo-sheet-close')
  };

  var map = L.map('map', { zoomControl: false, minZoom: 3, maxZoom: 18, zoomSnap: 0.5 });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  L.control.zoom({ position: 'bottomright' }).addTo(map);

  // Base map follows the site theme (and the theme toggle).
  var tiles = null;
  function setTiles() {
    var theme = root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    var next = L.tileLayer(TILES[theme], { attribution: ATTRIBUTION, maxZoom: 19 });
    next.addTo(map);
    if (tiles) map.removeLayer(tiles);
    tiles = next;
  }
  if (TILES.light === TILES.dark) document.removeEventListener('themechange', setTiles);
  setTiles();
  document.addEventListener('themechange', setTiles);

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

  var photos = [];
  var markers = [];
  var current = -1;
  var popup = null;

  var cluster = L.markerClusterGroup({
    showCoverageOnHover: false,
    maxClusterRadius: 44,
    disableClusteringAtZoom: PHOTO_ZOOM,
    spiderfyOnMaxZoom: true,
    iconCreateFunction: function (c) {
      var n = c.getChildCount();
      return L.divIcon({
        className: 'pcluster',
        html: '<span>' + n + '</span><span class="visually-hidden"> photos here, zoom in</span>',
        iconSize: [44, 44]
      });
    }
  });

  function cardHTML(p, i) {
    var place = p.place ? esc(p.place) : '<span class="todo">TODO: place name</span>';
    return '<article class="pcard" aria-labelledby="pc-' + i + '">' +
      '<img src="' + esc(p.file) + '" width="' + p.width + '" height="' + p.height + '" alt="' + esc(p.alt || ('Photo taken at ' + placeName(p))) + '" />' +
      '<div class="pcard-body">' +
      '<h2 id="pc-' + i + '" tabindex="-1">' + place + '</h2>' +
      (p.date ? '<p class="pcard-date"><time datetime="' + esc(p.date) + '">' + fmtDate(p.date) + '</time></p>' : '') +
      '<p class="coord">' + (p.approx ? '<span title="Approximate: the landmark, not where the photo was taken">≈ </span>' : '') +
        fmtCoord(p.lat, p.lng) + (p.approx ? '<span class="visually-hidden"> (approximate)</span>' : '') + '</p>' +
      (p.caption ? '<p class="pcard-cap">' + esc(p.caption) + '</p>' : '') +
      '</div></article>';
  }

  function setCount() {
    var text = (current < 0 ? '–' : current + 1) + ' / ' + photos.length;
    el.count.textContent = text;
    el.sheetCount.textContent = text;
    markers.forEach(function (m, i) {
      var node = m.getElement();
      if (node) node.classList.toggle('is-current', i === current);
    });
  }

  function closeCard(restoreFocus) {
    if (popup) { map.closePopup(popup); popup = null; }
    if (!el.sheet.hidden) el.sheet.hidden = true;
    if (restoreFocus && current >= 0) {
      var node = markers[current].getElement();
      if (node) node.focus();
    }
  }

  function showCard(i, focus) {
    var p = photos[i];
    current = i;
    setCount();
    var html = cardHTML(p, i);
    if (mobile.matches) {
      if (popup) { map.closePopup(popup); popup = null; }
      el.sheetBody.innerHTML = html;
      el.sheet.hidden = false;
      // Keep the marker visible above the sheet.
      var pt = map.latLngToContainerPoint([p.lat, p.lng]);
      var visibleMid = (map.getSize().y - el.sheet.offsetHeight) / 2 + 50;
      map.panBy([0, pt.y - visibleMid], { animate: !reduceMotion.matches });
    } else {
      el.sheet.hidden = true;
      popup = L.popup({
        className: 'photo-popup', maxWidth: 300, minWidth: 300, offset: [0, -20],
        autoPanPaddingTopLeft: [360, 40], autoPanPaddingBottomRight: [40, 40]
      }).setLatLng([p.lat, p.lng]).setContent(html).openOn(map);
      popup.on('remove', function () { if (popup && !popup.isOpen()) popup = null; });
    }
    if (focus) {
      var h = document.getElementById('pc-' + i);
      if (h) h.focus({ preventScroll: true });
    }
  }

  // Fly to photo i, make sure its marker is out of a cluster, then open its card.
  function go(i, focus) {
    if (!photos.length) return;
    i = (i + photos.length) % photos.length;
    var p = photos[i];
    var m = markers[i];
    closeCard(false);
    current = i;
    setCount();
    var done = function () { cluster.zoomToShowLayer(m, function () { showCard(i, focus); }); };
    var target = L.latLng(p.lat, p.lng);
    var zoom = Math.max(map.getZoom(), PHOTO_ZOOM);
    if (reduceMotion.matches) {
      map.setView(target, zoom, { animate: false });
      done();
    } else {
      map.once('moveend', done);
      map.flyTo(target, zoom, { duration: 1.4 });
    }
  }

  el.prev.addEventListener('click', function () { go(current < 0 ? photos.length - 1 : current - 1, true); });
  el.next.addEventListener('click', function () { go(current + 1, true); });
  el.sheetClose.addEventListener('click', function () { closeCard(true); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && (popup || !el.sheet.hidden)) closeCard(true);
  });
  mobile.addEventListener('change', function () { if (current >= 0 && (popup || !el.sheet.hidden)) showCard(current, false); });

  function fitPad() {
    return mobile.matches ? { paddingTopLeft: [10, 110], paddingBottomRight: [10, 10] }
                          : { paddingTopLeft: [350, 20], paddingBottomRight: [20, 20] };
  }

  function intro() {
    var seen = false;
    try { seen = sessionStorage.getItem('lebanon-intro') === '1'; } catch (e) {}
    if (reduceMotion.matches || seen) {
      map.fitBounds(LEBANON, fitPad());
      return;
    }
    try { sessionStorage.setItem('lebanon-intro', '1'); } catch (e) {}
    map.setView(BRUSSELS, 5);
    setTimeout(function () { map.flyToBounds(LEBANON, L.extend({ duration: 3.2 }, fitPad())); }, 700);
  }

  fetch('/lebanon/trips.json')
    .then(function (r) { return r.json(); })
    .then(function (data) {
      photos = data.filter(function (p) { return p.lat != null && p.lng != null; })
        .sort(function (a, b) { return (a.date || '9999').localeCompare(b.date || '9999') || a.id.localeCompare(b.id); });

      photos.forEach(function (p, i) {
        var label = placeName(p) + (p.date ? ', ' + fmtDate(p.date) : '');
        var m = L.marker([p.lat, p.lng], {
          keyboard: true,
          title: label,
          icon: L.divIcon({
            className: 'pm',
            html: '<img src="' + esc(p.thumb) + '" width="44" height="44" alt="" />',
            iconSize: [44, 44], iconAnchor: [22, 22]
          })
        });
        m.on('add', function () {
          var node = m.getElement();
          node.setAttribute('role', 'button');
          node.setAttribute('aria-label', 'Photo: ' + label);
          node.classList.toggle('is-current', i === current);
        });
        m.on('click', function () { showCard(i, true); });
        markers.push(m);
        cluster.addLayer(m);

        var li = document.createElement('li');
        var b = document.createElement('button');
        b.type = 'button';
        b.innerHTML = esc(placeName(p)) + (p.date ? ' <span class="d">· ' + fmtDate(p.date) + '</span>' : '');
        b.addEventListener('click', function () { go(i, true); });
        li.appendChild(b);
        el.list.appendChild(li);
      });

      map.addLayer(cluster);
      setCount();
      el.prev.disabled = el.next.disabled = photos.length === 0;
      intro();
    })
    .catch(function () {
      el.count.textContent = 'Photos could not be loaded.';
      map.fitBounds(LEBANON, fitPad());
    });
})();
