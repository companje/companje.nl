// The filter on notes pages with a date per section, or with "search: true": shows the sections that have all the words.
(function () {
  var q = document.getElementById('sec-q'), count = document.getElementById('sec-n');
  var all = Array.prototype.map.call(document.querySelectorAll('.sec, .dated, .item'), function (el) { return { el: el, text: (el.textContent + ' ' + (el.dataset.date || '')).toLowerCase() }; });
  function filter() {
    var words = q.value.toLowerCase().split(/\s+/).filter(Boolean), n = 0;
    all.forEach(function (s) {
      s.el.hidden = !words.every(function (w) { return s.text.indexOf(w) > -1; });
      if (!s.el.hidden) n++;
    });
    document.body.classList.toggle('searching', words.length > 0);
    count.textContent = words.length ? n + ' of ' + all.length : '';
  }
  q.addEventListener('input', filter);
  q.addEventListener('keydown', function (e) { e.stopPropagation(); }); // main.js would swallow the '/'
  document.addEventListener('keydown', function (e) { // '/' goes to the search box
    if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
    e.preventDefault();
    q.focus();
    q.select();
  });
  if (q.value) filter(); // the browser kept it after going back
})();
