// A click on the title of a page shows or hides the dates: of its sections, or of the lines when it is one long list.
// They come from dates/<page>.json (scripts/update-dates.py). Pages with "dates: true" have them already, from page.php.
(function () {
  var page = document.currentScript.dataset.page, root = document.querySelector('.card-body'), title = root.querySelector('h1.card-title');
  var shown = !!root.querySelector('.sec-when, .dated'), loaded = false;
  var months = 'January February March April May June July August September October November December'.split(' ');
  function key(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, ''); } // like key() in update-dates.py
  function text(at, short) { var d = at.slice(0, 10).split('-'), m = months[d[1] - 1]; return +d[2] + ' ' + (short ? m.slice(0, 3) : m) + ' ' + d[0]; }
  function json(name) { return fetch('/dates/' + encodeURIComponent(name) + '.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : []; }).catch(function () { return []; }); }

  // As attributes, css/sections.css shows them: the text of the page stays as it is, for cmd+E and place.js
  function fill(dates, pages) {
    var me = pages.filter(function (p) { return p.page === page; })[0];
    title.dataset.when = me ? 'Created ' + (me.created === '2014-11-23' ? 'on or before ' : '') + text(me.created) + (me.edited > me.created ? ', edited ' + text(me.edited) : '') : 'No dates yet';
    if (root.querySelector('.sec-when, .dated')) return;
    var by = {}, last = null;
    dates.forEach(function (d) { (by[d.key] = by[d.key] || []).push(d); });
    var list = dates.length && !('title' in dates[0]);
    root.querySelectorAll(list ? 'li' : 'h2, h3, h4, h5, h6').forEach(function (el) {
      var copy = el;
      if (list && el.querySelector('ul, ol')) { copy = el.cloneNode(true); copy.querySelectorAll('ul, ol').forEach(function (x) { x.remove(); }); }
      var d = (by[key(copy.textContent)] || []).shift();
      if (!d) { last = null; return; }
      if (!list) { el.dataset.when = text(d.at) + (d.edited ? '\nedited ' + text(d.edited) : ''); return; }
      el.classList.add('dated'); el.classList.toggle('same', d.at === last); last = d.at; // only the first of a day shows it
      el.dataset.date = (d.older ? '≤ ' : '') + text(d.at, true);
    });
  }
  function toggle() {
    shown = !shown; mark();
    if (loaded || !shown) return;
    loaded = true;
    Promise.all([json(page), json('_pages')]).then(function (r) { fill(r[0], r[1]); });
  }
  function mark() { root.classList.toggle('no-dates', !shown); button.title = shown ? 'Hide the dates' : 'Show the dates'; button.setAttribute('aria-pressed', String(shown)); }

  var button = document.createElement('button');
  button.type = 'button'; button.className = 'title-button'; button.append.apply(button, title.childNodes); title.append(button);
  button.onclick = function () { if (String(getSelection()) === '') toggle(); }; // not after selecting the title
  mark();
})();
