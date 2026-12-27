// Cmd+E opens this page in the GitHub editor, at the line under the mouse.
var mouse = null;
['mousemove', 'mouseover'].forEach(function (t) { // mouseover: also when it goes into the emulator
  document.addEventListener(t, function (e) { mouse = { x: e.clientX, y: e.clientY }; }, { passive: true });
});

// The line of the Markdown source (1 = first) that made what is at x,y on the screen; 0 = not found.
function sourceLine(source, x, y) {
  var root = document.querySelector('.emulator-info') || document.querySelector('.card-body'), el = document.elementFromPoint(x, y);
  if (!root || !el || !root.contains(el)) return 0;

  var caret = document.caretPositionFromPoint ? document.caretPositionFromPoint(x, y) : null, range = null;
  if (caret) { range = document.createRange(); range.setStart(caret.offsetNode, caret.offset); }
  else if (document.caretRangeFromPoint) range = document.caretRangeFromPoint(x, y);
  if (el === root || /\bsec\b|sec-/.test(el.className)) { // the white space between blocks: take the nearest text
    var near = range && range.startContainer.parentElement;
    if (near && root.contains(near)) el = near;
  }

  var bare = function (s) { return s.toLowerCase().replace(/[\s!-\/:-@\[-`{-~]+/g, ''); };          // only the letters and digits
  var decode = function (s) { var t = document.createElement('textarea'); t.innerHTML = s; return t.value; };
  var visible = function (s) { return bare(decode(s.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\]\([^)]*\)/g, ']').replace(/<\/?[a-z][^>:]*(?:"[^"]*"[^>:]*)*>/gi, ''))); };
  var src = source.replace(/\r/g, '').split('\n'), start = 0, end = src.length, fence = false, i;
  if (/^---\s*$/.test(src[0])) { for (i = 1; i < src.length && !/^---\s*$/.test(src[i]); i++); if (i < src.length) start = i + 1; }

  // The section: from its heading to the next one
  var heads = [];
  for (i = start; i < src.length; i++) {
    if (/^\s*(```|~~~)/.test(src[i])) fence = !fence;
    else if (!fence && /^ {0,3}#/.test(src[i])) heads.push({ line: i, text: visible(src[i]) });
  }
  var above = null, seen = {}, title = root.querySelector('h1.card-title');
  if (title && (title === el || title.contains(el))) return 1;
  root.querySelectorAll('h2,h3,h4,h5,h6').forEach(function (h) {
    var before = h === el || h.contains(el) || (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (!before) { var r = h.getBoundingClientRect(); before = el.contains(h) && r.top <= y; }
    if (!before) return;
    var t = bare(h.textContent); seen[t] = (seen[t] || 0) + 1; above = { el: h, text: t, nth: seen[t] };
  });
  if (above) {
    var same = heads.filter(function (h) { return h.text === above.text; }), head = same[above.nth - 1] || same[0];
    if (head) {
      start = head.line;
      var next = heads[heads.indexOf(head) + 1]; if (next) end = next.line;
      if (above.el === el || above.el.contains(el)) return start + 1;
    }
  } else if (heads.length) end = heads[0].line;
  var fallback = above && head ? start + 1 : 0;

  // A picture or video: by its address
  var media = el.closest('img,iframe,video,audio,source,[data-disk]'), address = media && (media.getAttribute('src') || media.getAttribute('data-disk'));
  if (address) {
    for (i = start; i < end; i++) if (decode(src[i]).indexOf(address) > -1) return i + 1;
    return fallback;
  }

  // Text: which line of its block is under the mouse
  var block = el.closest('pre,p,li,td,th,dt,dd,blockquote,div');
  if (!block || !root.contains(block) || block === root || /\bsec\b|sec-/.test(block.className)) return fallback;
  var before = '';
  if (range && block.contains(range.startContainer)) {
    var r = document.createRange(); r.selectNodeContents(block); r.setEnd(range.startContainer, range.startOffset); before = r.toString();
  }
  var order = []; // where to look: this section, the text after it, the text before it
  for (i = start; i < src.length; i++) order.push(i);
  for (i = 0; i < start; i++) order.push(i);
  var text = block.textContent.split('\n'), row = before.split('\n').length - 1;

  if (block.tagName === 'PRE') { // code: find the whole block, so that a line with only } is right too
    while (text.length && !text[text.length - 1].trim()) text.pop();
    row = Math.min(row, Math.max(0, text.length - 1));
    for (var o = 0; o < order.length; o++) { i = order[o];
      for (var k = 0; k < text.length && i + k < src.length && src[i + k].trim() === text[k].trim(); k++);
      if (text.length && k === text.length) return i + row + 1;
    }
  }
  var want = bare(text[row] || '');
  for (var up = row; !want && up > 0;) want = bare(text[--up]);
  if (!want) return fallback;
  var equal = function (i) { return visible(src[i]) === want || bare(src[i]) === want; };
  var has = function (i) { return visible(src[i]).indexOf(want) > -1 || bare(src[i]).indexOf(want) > -1; };
  var section = order.slice(0, end - start), hit = [section.find(equal), section.find(has), order.find(equal), order.find(has)].find(function (i) { return i >= 0; });
  return hit >= 0 ? hit + 1 : fallback;
}

function editPage() {
  var page = window.location.pathname.replace(/\//g, '').replace(/\.html/g, ''), at = mouse, popup = document.querySelector('.emulator-popup');
  if (popup) { // the emulator is open: the page about that disk
    page = popup.dataset.page;
    if (!popup.querySelector('.emulator-info')) { // there is none yet: a new file, with a first few lines
      window.open('https://github.com/companje/companje.nl/new/master/pages?filename=' + encodeURIComponent(page + '.md') + '&value=' + encodeURIComponent(popup.dataset.start));
      return;
    }
  }
  var url = 'https://github.com/companje/companje.nl/edit/master/pages/' + page + '.md';
  var tab = window.open('about:blank'); // open it now: after the fetch the browser would block it as a popup
  var go = function (line) { url += line ? '#L' + line : ''; if (tab) tab.location = url; else window.location = url; };
  if (!at || !page) return go(0);
  fetch('/pages/' + page + '.md').then(function (r) { return r.ok ? r.text() : ''; }).then(function (source) {
    var line = 0; try { line = source ? sourceLine(source, at.x, at.y) : 0; } catch (e) { console.error(e); }
    go(line);
  }, function () { go(0); });
}

window.onkeydown = function(event) {
  if (event.keyCode==69 && event.metaKey && !event.shiftKey && !event.altKey && !event.ctrlKey) { //cmd+E
    event.preventDefault();
    editPage();
  }

  if (event.keyCode==191) { //  '/'
    $('#txtSearch').focus();
    event.preventDefault();
  }

};

$("#frmSearch").submit(function( event ) {
  location.href = "/" + $('#txtSearch').val();
  event.preventDefault();
});
