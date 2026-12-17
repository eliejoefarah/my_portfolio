// Theme toggle. The initial theme is set by an inline script in <head> to avoid a flash.
(function () {
  var root = document.documentElement;
  var btn = document.getElementById('theme-toggle');
  if (!btn) return;

  function sync() {
    var current = root.getAttribute('data-theme') || 'light';
    var other = current === 'dark' ? 'light' : 'dark';
    btn.querySelector('.glyph').textContent = current === 'dark' ? '◑' : '◐';
    btn.querySelector('.txt').textContent = current;
    btn.setAttribute('aria-label', 'Theme: ' + current + '. Switch to ' + other);
  }

  sync();

  btn.addEventListener('click', function () {
    var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('theme', next); } catch (e) {}
    sync();
    document.dispatchEvent(new CustomEvent('themechange', { detail: next }));
  });
})();

// Nav state. Links to other pages get aria-current; links to sections of this page
// are highlighted as the section scrolls into view.
(function () {
  var here = location.pathname.replace(/index\.html$/, '');
  var all = Array.prototype.slice.call(document.querySelectorAll('nav.top a'));
  var sectionLinks = [];
  // Pages that belong to a home-page section: its menu item stays lit on them.
  var owner = { '#work': '/projects/', '#research': '/research/', '#lebanon': '/lebanon/' };

  all.forEach(function (a) {
    var path = a.pathname.replace(/index\.html$/, '');
    if (a.hash && path === '/' && owner[a.hash] && here.indexOf(owner[a.hash]) === 0) a.classList.add('active');
    else if (a.hash && path === here) sectionLinks.push(a);
    else if (!a.hash && path === here) a.setAttribute('aria-current', 'page');
    else if (!a.hash && path !== '/' && here.indexOf(path) === 0) a.classList.add('active');
  });

  if (!sectionLinks.length || !('IntersectionObserver' in window)) return;

  var linkFor = new Map();
  var sections = sectionLinks.map(function (a) {
    var s = document.getElementById(a.hash.slice(1));
    if (s) linkFor.set(s, a);
    return s;
  }).filter(Boolean);
  if (!sections.length) return;

  var visible = new Set();

  function setActive(section) {
    sectionLinks.forEach(function (l) { l.classList.remove('active'); });
    var link = section && linkFor.get(section);
    if (link) link.classList.add('active');
  }

  var observer = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (entry.isIntersecting) visible.add(entry.target);
      else visible.delete(entry.target);
    });
    var current = null;
    visible.forEach(function (s) {
      if (!current || s.getBoundingClientRect().top < current.getBoundingClientRect().top) current = s;
    });
    setActive(current);
  }, { rootMargin: '-45% 0px -50% 0px', threshold: 0 });

  sections.forEach(function (s) { observer.observe(s); });

  // The last section is often too short to cross the observer's centre band.
  var lastSection = sections[sections.length - 1];
  var ticking = false;
  function checkBottom() {
    ticking = false;
    var atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    if (atBottom) setActive(lastSection);
  }
  window.addEventListener('scroll', function () {
    if (!ticking) { ticking = true; requestAnimationFrame(checkBottom); }
  }, { passive: true });
})();

// Mobile nav: the burger slides the nav out as a side drawer.
(function () {
  var burger = document.getElementById('nav-burger');
  var nav = document.getElementById('site-nav');
  var header = document.querySelector('header.site');
  if (!burger || !nav || !header) return;

  var scrim = document.createElement('div');
  scrim.className = 'nav-scrim';
  header.appendChild(scrim);

  var root = document.documentElement;
  var mobile = window.matchMedia('(max-width: 979px)');

  function setOpen(open) {
    root.classList.toggle('nav-open', open);
    burger.setAttribute('aria-expanded', open ? 'true' : 'false');
    burger.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    document.body.style.overflow = open ? 'hidden' : '';
    if (open) { var first = nav.querySelector('a'); if (first) first.focus(); }
  }

  burger.addEventListener('click', function () {
    setOpen(!root.classList.contains('nav-open'));
  });
  scrim.addEventListener('click', function () { setOpen(false); });
  nav.addEventListener('click', function (e) {
    if (e.target.closest('a')) setOpen(false);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && root.classList.contains('nav-open')) {
      setOpen(false);
      burger.focus();
    }
  });
  mobile.addEventListener('change', function (e) { if (!e.matches) setOpen(false); });
})();

// "Cite" buttons: copy the plain-text citation and reveal the panel with the .bib link.
(function () {
  var buttons = document.querySelectorAll('[data-cite]');
  Array.prototype.forEach.call(buttons, function (btn) {
    var panel = document.getElementById(btn.getAttribute('aria-controls'));
    if (!panel) return;
    var text = panel.querySelector('[data-cite-text]');
    var status = panel.querySelector('[data-cite-status]');
    var copyBtn = panel.querySelector('[data-cite-copy]');

    function copy() {
      var value = text ? text.textContent.replace(/\s+/g, ' ').trim() : '';
      function done(ok) {
        if (status) status.textContent = ok ? 'Citation copied.' : 'Select the text above to copy it.';
      }
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(value).then(function () { done(true); }, function () { done(false); });
      } else {
        done(false);
      }
    }

    btn.addEventListener('click', function () {
      var open = btn.getAttribute('aria-expanded') === 'true';
      btn.setAttribute('aria-expanded', open ? 'false' : 'true');
      panel.hidden = open;
      if (!open) copy();
    });
    if (copyBtn) copyBtn.addEventListener('click', copy);
  });
})();
