// Sorting and searching on the timeline of /notes (timeline.php).
(function () {
  var list = document.getElementById('tl-list'), q = document.getElementById('tl-q'), count = document.getElementById('tl-n');
  var months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' '), sort = 'edited';
  var rows = Array.prototype.map.call(list.querySelectorAll('.tl-row'), function (el) {
    var title = el.querySelector('.tl-title').textContent;
    return { el: el, title: title, created: el.dataset.created, edited: el.dataset.edited, commits: +el.dataset.commits, text: (title + ' ' + el.dataset.page).toLowerCase() };
  });
  function group(r) { return sort === 'commits' ? 'Most commits' : sort === 'title' ? (/^[a-z]/i.test(r.title) ? r.title[0].toUpperCase() : '0-9') : r[sort].slice(0, 4); }
  function draw() {
    var words = q.value.toLowerCase().split(/\s+/).filter(Boolean), n = 0, last = null, out = document.createDocumentFragment();
    rows.sort(function (a, b) {
      if (sort === 'title') return a.title.localeCompare(b.title, 'en', { sensitivity: 'base', numeric: true });
      if (sort === 'commits') return b.commits - a.commits || b.edited.localeCompare(a.edited) || a.title.localeCompare(b.title);
      return b[sort].localeCompare(a[sort]) || a.title.localeCompare(b.title);
    });
    rows.forEach(function (r) {
      r.el.hidden = !words.every(function (w) { return r.text.indexOf(w) > -1; });
      if (r.el.hidden) { out.append(r.el); return; }
      n++;
      if (group(r) !== last) { var h = document.createElement('h3'); h.textContent = last = group(r); out.append(h); }
      var d = r[sort === 'created' ? 'created' : 'edited'].split('-');
      r.el.querySelector('.tl-date').textContent = sort === 'commits' ? r.commits : sort === 'title' ? d[0] : +d[2] + ' ' + months[d[1] - 1];
      out.append(r.el);
    });
    list.textContent = ''; list.append(out);
    count.textContent = words.length ? n + ' of ' + rows.length : rows.length + ' pages';
  }
  document.querySelectorAll('.tl-sort button').forEach(function (b) {
    b.addEventListener('click', function () {
      sort = b.dataset.sort;
      document.querySelectorAll('.tl-sort button').forEach(function (o) { o.setAttribute('aria-pressed', String(o === b)); });
      draw();
    });
  });
  // On the line of a page: the link goes to what was edited on the nearest day (js/place.js scrolls to it)
  var tl = document.getElementById('tl'), first = +tl.dataset.first, years = tl.dataset.last - first, near = document.createElement('u'), row = null;
  function place(day) { // 0..1, like timeline.php
    var y = +day.slice(0, 4);
    return (y + (Date.UTC(y, day.slice(5, 7) - 1, day.slice(8)) - Date.UTC(y, 0, 1)) / 864e5 / 366 - first) / years;
  }
  function off() { if (row) { row.href = '/' + row.dataset.page; row.title = row.dataset.title; near.remove(); row = null; } }
  function aim(e) {
    var track = e.target.closest('.tl-track');
    if (!track || (e.type === 'click' && !e.detail)) return off(); // detail 0: the Enter key
    var el = track.parentElement, box = track.getBoundingClientRect(), x = (e.clientX - box.left) / box.width;
    if (row !== el) { off(); row = el; row.dataset.title = row.title; track.append(near); }
    var day = [el.dataset.created].concat(el.dataset.days.split(' ').filter(Boolean)).reduce(function (a, b) { return Math.abs(place(b) - x) <= Math.abs(place(a) - x) ? b : a; });
    var made = day === el.dataset.created, d = day.split('-');
    el.href = '/' + el.dataset.page + (made ? '' : '#edit-' + day);
    el.title = (made ? 'Created ' : 'Edited ') + +d[2] + ' ' + months[d[1] - 1] + ' ' + d[0];
    near.style.left = place(day) * 100 + '%';
  }
  list.addEventListener('mousemove', aim);
  list.addEventListener('click', aim);
  list.addEventListener('mouseleave', off);

  q.addEventListener('input', draw);
  q.addEventListener('keydown', function (e) { e.stopPropagation(); }); // main.js would swallow the '/'
  document.addEventListener('keydown', function (e) { // '/' goes to the search box
    if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    e.preventDefault(); q.focus(); q.select();
  });
  draw();
})();
