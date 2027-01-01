/*
 * Visitor counter on the home page.
 *
 * The counting happens on our own small Cloudflare Worker (see counter/): one visit per
 * visitor per day, no cookies, and no IP addresses kept. This script asks it to count the
 * visit and draws what it sends back: today's and total visitors, the last 30 days, and
 * the countries visitors come from.
 *
 * Visiting the site once with ?count=off stops this browser from being counted (for the
 * site owner); ?count=on undoes it.
 */
(function () {
  'use strict';

  var root = document.getElementById('visitors');
  if (!root || !window.fetch || !window.Intl) { return; }
  var api = (root.getAttribute('data-api') || '').replace(/\/+$/, '');
  if (!api) { return; }

  var ROWS = +(root.getAttribute('data-rows') || 5);   // countries on one page
  var flagBase = root.getAttribute('data-flags') || '/assets/flags/4x3/';
  var nf = new Intl.NumberFormat('en-US');
  var regionNames = null;
  try { regionNames = new Intl.DisplayNames(['en'], { type: 'region' }); } catch (e) { /* older browsers */ }

  function $(sel) { return root.querySelector(sel); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined && text !== null) { n.textContent = text; }
    return n;
  }
  function countryName(code) {
    try { return (regionNames && regionNames.of(code)) || code; } catch (e) { return code; }
  }
  function day(s, opts) {
    var p = String(s).split('-');
    var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    return d.toLocaleDateString('en-US', Object.assign({ timeZone: 'UTC' }, opts));
  }
  function visitors(n) { return nf.format(n) + (n === 1 ? ' visitor' : ' visitors'); }

  // Should this visit be counted?
  var skip = navigator.webdriver === true;
  try {
    var flag = new URLSearchParams(location.search).get('count');
    if (flag === 'off') { localStorage.setItem('vc-ignore', '1'); }
    if (flag === 'on') { localStorage.removeItem('vc-ignore'); }
    if (localStorage.getItem('vc-ignore') === '1') { skip = true; }
  } catch (e) { /* storage blocked: count as usual */ }

  var request = skip
    ? fetch(api + '/stats', { mode: 'cors', credentials: 'omit' })
    // text/plain keeps this a simple request (no preflight)
    : fetch(api + '/hit', { method: 'POST', mode: 'cors', credentials: 'omit', headers: { 'Content-Type': 'text/plain' }, body: '{}' });

  request
    .then(function (r) { if (!r.ok) { throw new Error('HTTP ' + r.status); } return r.json(); })
    .then(render)
    .catch(function () { root.hidden = true; });

  function render(data) {
    var days = Array.isArray(data.days) ? data.days : [];
    if (!days.length) { root.hidden = true; return; }
    var last = days.length - 1;

    // Today and total
    $('[data-vc="today"]').textContent = nf.format(data.today || 0);
    $('[data-vc="total"]').textContent = nf.format(data.total || 0);

    // Daily columns: days before counting began draw nothing, empty days a 2px stub
    var bars = $('.vc-bars');
    var peak = 1;
    var peakDay = null;
    days.forEach(function (x) { if (x.v !== null && x.v >= peak) { peak = x.v; peakDay = x; } });
    bars.textContent = '';
    days.forEach(function (x, i) {
      var col = el('span', 'vc-day');
      var bar = el('i');
      if (x.v === null) { col.classList.add('is-before'); }
      else if (x.v === 0) { col.classList.add('is-zero'); }
      else { bar.style.height = Math.max(6, (x.v / peak) * 100) + '%'; }
      if (i === last) { col.classList.add('is-today'); }
      col.appendChild(bar);
      bars.appendChild(col);
    });
    // While most of the window is from before counting began, say so in the empty part
    var before = days.filter(function (x) { return x.v === null; }).length;
    var empty = $('.vc-empty');
    if (empty) { empty.remove(); }
    if (before >= 7 && data.since) {
      empty = el('span', 'vc-empty', 'Counting since ' + day(data.since, { month: 'short', day: 'numeric' }));
      empty.style.maxWidth = 'calc(' + ((before / days.length) * 100).toFixed(1) + '% - 8px)';
      empty.setAttribute('aria-hidden', 'true');
      bars.parentNode.insertBefore(empty, bars);
    }
    var label = 'Daily visitors over the last ' + days.length + ' days. Today ' + nf.format(data.today || 0) + '.';
    if (peakDay && peakDay.v > 0) { label += ' Highest: ' + visitors(peakDay.v) + ' on ' + day(peakDay.d, { month: 'long', day: 'numeric' }) + '.'; }
    bars.setAttribute('aria-label', label);

    // Hover and keyboard read-out, in the axis row under the columns
    var axisLeft = $('[data-vc="axis-left"]');
    var axisRight = $('[data-vc="axis-right"]');
    var startLabel = day(days[0].d, { month: 'short', day: 'numeric' });
    var active = -1;
    function axis(left, right, reading) {
      axisLeft.textContent = left;
      axisRight.textContent = right;
      axisRight.classList.toggle('is-value', reading);
    }
    function show(i) {
      if (active >= 0 && bars.children[active]) { bars.children[active].classList.remove('is-active'); }
      active = i;
      bars.children[i].classList.add('is-active');
      var x = days[i];
      axis(i === last ? 'Today' : day(x.d, { weekday: 'short', month: 'short', day: 'numeric' }),
           x.v === null ? 'Not counted yet' : visitors(x.v), x.v !== null);
    }
    function hide() {
      if (active >= 0 && bars.children[active]) { bars.children[active].classList.remove('is-active'); }
      active = -1;
      axis(startLabel, 'Today', false);
    }
    hide();
    bars.addEventListener('pointermove', function (e) {
      var box = bars.getBoundingClientRect();
      var i = Math.floor(((e.clientX - box.left) / box.width) * days.length);
      i = Math.min(Math.max(i, 0), last);
      if (i !== active) { show(i); }
    });
    bars.addEventListener('pointerleave', hide);
    bars.addEventListener('focus', function () { show(last); });
    bars.addEventListener('blur', hide);
    bars.addEventListener('keydown', function (e) {
      var to = null;
      if (e.key === 'ArrowLeft') { to = Math.max(0, active - 1); }
      else if (e.key === 'ArrowRight') { to = Math.min(last, active + 1); }
      else if (e.key === 'Home') { to = 0; }
      else if (e.key === 'End') { to = last; }
      else if (e.key === 'Escape') { hide(); return; }
      if (to !== null) { e.preventDefault(); show(to); }
    });

    // Countries: ranked bars, largest first, ROWS to a page
    var list = $('.vc-countries');
    list.textContent = '';
    var countries = Array.isArray(data.countries) ? data.countries : [];
    var top = countries.length ? countries[0].v : 1;
    var counted = data.total || 0;
    countries.forEach(function (c) {
      var name = countryName(c.c);
      var li = el('li', 'vc-country');
      li.style.setProperty('--w', ((c.v / top) * 100).toFixed(1) + '%');
      var flag = el('img', 'vc-flag');
      flag.src = flagBase + String(c.c).toLowerCase() + '.svg';
      flag.alt = '';
      flag.width = 18;
      flag.height = 14;
      flag.decoding = 'async';
      flag.addEventListener('error', function () { flag.style.visibility = 'hidden'; });
      li.appendChild(flag);
      li.appendChild(el('span', 'vc-cname', name));
      li.appendChild(el('span', 'vc-ccount', nf.format(c.v)));
      if (counted) { li.title = name + ': ' + visitors(c.v) + ' (' + Math.round((c.v / counted) * 100) + '%)'; }
      list.appendChild(li);
    });
    list.style.setProperty('--rows', Math.min(ROWS, countries.length) || 1);
    list.hidden = !countries.length;
    pages(list, countries.length, data.countryCount || countries.length);

    // Start date in the header
    if (data.since) { $('[data-vc="since"]').textContent = 'Since ' + day(data.since, { month: 'short', year: 'numeric' }); }

    // The same days as a table, for screen readers
    var body = $('[data-vc="table"] tbody');
    body.textContent = '';
    days.forEach(function (x) {
      if (x.v === null) { return; }
      var tr = el('tr');
      tr.appendChild(el('th', null, day(x.d, { month: 'long', day: 'numeric', year: 'numeric' })));
      tr.lastChild.setAttribute('scope', 'row');
      tr.appendChild(el('td', null, nf.format(x.v)));
      body.appendChild(tr);
    });

    root.hidden = false;
  }

  // Turn the pages of the country list with the arrow buttons. A swipe on the list works as
  // well: once it comes to rest, the line under the list catches up.
  function pages(list, listed, count) {
    var last = Math.ceil(listed / ROWS) - 1;
    var prev = $('[data-vc="prev"]');
    var next = $('[data-vc="next"]');
    var range = $('[data-vc="range"]');
    var page = 0;
    var rest;
    $('.vc-pager').hidden = last < 1;
    if (last < 1) { return; }

    function width() { return list.clientWidth + (parseFloat(getComputedStyle(list).columnGap) || 0); }
    function at(p) {
      page = Math.min(Math.max(p, 0), last);
      var from = page * ROWS + 1;
      var to = Math.min(from + ROWS - 1, listed);
      range.textContent = nf.format(from) + (to > from ? '\u2013' + nf.format(to) : '') + ' of ' + nf.format(count) + ' countries';
      prev.setAttribute('aria-disabled', String(page === 0));
      next.setAttribute('aria-disabled', String(page === last));
    }
    function turn(p) {
      at(p);
      var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      list.scrollTo({ left: page * width(), behavior: still ? 'auto' : 'smooth' });
    }
    prev.addEventListener('click', function () { turn(page - 1); });
    next.addEventListener('click', function () { turn(page + 1); });
    list.addEventListener('scroll', function () {
      clearTimeout(rest);
      rest = setTimeout(function () { at(Math.round(list.scrollLeft / width())); }, 120);
    }, { passive: true });
    at(0);
  }
})();
