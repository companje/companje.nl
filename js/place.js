// /page#edit-2022-03-19, from the timeline on /notes: scrolls to what was edited that day.
// dates/_places.json (scripts/update-dates.py) has the start of that line, only its letters and digits, and the heading above it.
(function () {
  var page = document.currentScript.dataset.page, root = document.querySelector('.card-body');
  function find(mark, head) {
    if (mark[0] === '@') return Array.prototype.find.call(root.querySelectorAll('[src], [data-disk]'), function (el) { return (el.dataset.disk || el.getAttribute('src')) === mark.slice(1); });
    var text = '', nodes = [], node, walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while ((node = walk.nextNode())) {
      if (/^(SCRIPT|STYLE)$/.test(node.parentElement.tagName)) continue;
      nodes.push({ at: text.length, node: node }); text += node.data.toLowerCase().replace(/[^a-z0-9]+/g, '');
    }
    var h = head ? Math.max(0, text.indexOf(head)) : 0, i = text.indexOf(mark, h);
    if (i < 0) i = text.indexOf(mark);
    if (i < 0 && head) i = text.indexOf(head);
    if (i < 0) return null;
    node = nodes.filter(function (n) { return n.at <= i; }).pop();
    // in a long piece of code: the line itself
    var range = document.createRange(), skip = i - node.at, c = 0;
    for (; c < node.node.length; c++) if (/[a-z0-9]/i.test(node.node.data[c]) && !skip--) break;
    range.setStart(node.node, c); range.setEnd(node.node, Math.min(c + 1, node.node.length));
    return { el: node.node.parentElement, range: range };
  }
  function go() {
    var day = /^#edit-(\d{4}-\d\d-\d\d)$/.exec(location.hash);
    if (!day) return;
    fetch('/dates/_places.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (all) {
      var place = all[page] && all[page][day[1]], hit = place && find(place[0], place[1]);
      if (!hit) return;
      var el = hit.el || hit, block = el.closest('li, p, tr, h1, h2, h3, h4, h5, h6, dt, dd, pre') || el, moved = false;
      function scroll() { if (!moved) window.scrollTo({ top: window.scrollY + (hit.range || hit).getBoundingClientRect().top - window.innerHeight / 3, behavior: 'instant' }); }
      ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(function (t) { window.addEventListener(t, function () { moved = true; }, { once: true, passive: true }); });
      scroll();
      function flash() { // the outline is for code and pictures, that hide the background
        block.animate([{ backgroundColor: '#ffe066', outline: '4px solid #ffe066' }, { backgroundColor: '#ffe066', outline: '4px solid #ffe066', offset: .6 }, { outline: '4px solid transparent' }], 4000);
      }
      if (document.readyState === 'complete') flash();
      else window.addEventListener('load', function () { scroll(); flash(); }); // the pictures above it have their height now
    }).catch(function () {});
  }
  window.addEventListener('hashchange', go);
  go();
})();
