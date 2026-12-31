// A link to a disk image in /disks/ or /downloads/ (.img or .hfe) opens the Sanyo MBC-555 emulator on the page, just below the link.
// An image with a disk as its address, ![SNAKE](/disks/snake.img), becomes a small running screen; click it for the emulator in a popup.
// With a page pages/sanyo-disks-snake.md the popup shows that page next to the screen (page.php adds data-info).
// With cmd/ctrl-click, or without JavaScript, the link still downloads the disk.
(function () {
  var screens = [], open = null, DISK = /^\/(disks|downloads)\/.+\.(img|hfe)$/i, DISK_END = /\.(img|hfe)$/i;

  function full(on) {
    if (!open || open.on === on) return;
    var f = open.frame, req = f.requestFullscreen || f.webkitRequestFullscreen;
    open.on = on;
    f.style.cssText = on ? 'position:fixed;inset:0;width:100%;height:100%;max-width:none;z-index:2000;border:0' : open.css + open.height;
    if (open.popup) open.popup.style.overflow = on ? 'visible' : 'auto';
    document.documentElement.style.overflow = on || open.popup ? 'hidden' : ''; // the page behind it does not scroll
    f.contentWindow.setFull(on);
    if (on && req) { var p = req.call(f); if (p) p.catch(function () {}); } // an iPhone cannot: there it fills the window
    if (!on && (document.fullscreenElement || document.webkitFullscreenElement)) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  }
  function rest() { screens.forEach(function (f) { f(); }); } // the small screens stand still behind a popup: that leaves more time for the big one
  function close() {
    if (!open) return;
    full(false);
    if (open.popup) { var p = open.popup; open = null; document.documentElement.style.overflow = ''; if (p.open) p.close(); p.remove(); rest(); return; }
    open.frame.remove(); open = null;
  }
  ['fullscreenchange', 'webkitfullscreenchange'].forEach(function (t) {
    document.addEventListener(t, function () { if (!document.fullscreenElement && !document.webkitFullscreenElement) full(false); }); // with Esc
  });

  window.addEventListener('message', function (e) {
    if (!open || e.origin !== location.origin || e.source !== open.frame.contentWindow || !e.data || e.data.type !== 'emulator') return;
    if (e.data.height && !open.on) { open.height = 'height:' + e.data.height + 'px'; open.frame.style.cssText = open.css + open.height; }
    if ('full' in e.data) full(e.data.full);
    if ('wide' in e.data && open.popup) open.popup.classList.toggle('wide', e.data.wide); // the pages of the video memory next to each other
    if (e.data.close) close();
  });

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('.card-body a[href]');
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var to = new URL(a.href);
    if (to.origin !== location.origin || !DISK.test(to.pathname)) return;
    e.preventDefault();
    toggle(a, to, a.title);
  });

  function emulator(to, title) {
    var frame = document.createElement('iframe');
    frame.src = '/emulator/index.html?disk=' + encodeURIComponent(to.pathname + to.search) + '&title=' + encodeURIComponent(title || decodeURIComponent(to.pathname.split('/').pop()));
    frame.title = 'Sanyo MBC-555 emulator';
    frame.allow = 'fullscreen; autoplay';
    return frame;
  }
  function popup(from, to, title, info) { // over the page; ✕ or a click beside it closes it (Esc goes to the Sanyo)
    close();
    var frame = emulator(to, title), d = document.createElement('dialog');
    d.className = 'emulator-popup'; d.setAttribute('aria-label', title);
    open = { link: from, frame: frame, popup: d, css: 'display:block;width:var(--w);border:0;', height: 'height:calc(var(--w) * .75 + 70px)', on: false };
    frame.style.cssText = open.css + open.height;
    d.append(frame); document.body.append(d);
    d.dataset.page = info || 'sanyo-disks-' + decodeURIComponent(to.pathname.split('/').pop()).replace(DISK_END, ''); // for Cmd+E in main.js
    d.dataset.start = '---\ntitle: ' + JSON.stringify(title) + '\n---\n![' + title + '](' + to.pathname.slice(1) + to.search + ')\n\n';
    if (info) about(d, info);
    d.addEventListener('click', function (e) { if (e.target === d) close(); });
    d.addEventListener('close', close);
    document.documentElement.style.overflow = 'hidden';
    d.showModal(); rest();
  }
  function about(d, page) { // the text of the page, without its header, search box and small screens
    var side = document.createElement('aside'), text = document.createElement('div');
    d.classList.add('with-info'); side.append(text); d.append(side);
    text.className = 'emulator-info'; text.tabIndex = 0; text.setAttribute('aria-label', 'About this disk');
    fetch('/' + encodeURIComponent(page)).then(function (r) { if (!r.ok) throw r.status; return r.text(); }).then(function (html) {
      var body = new DOMParser().parseFromString(html, 'text/html').querySelector('.card-body');
      body.querySelectorAll('script,link,.sec-search,[data-disk]').forEach(function (e) { e.remove(); });
      body.querySelectorAll('[id]').forEach(function (e) { e.removeAttribute('id'); });
      text.append.apply(text, Array.from(body.childNodes));
      if (window.Prism) Prism.highlightAllUnder(text);
    }).catch(function () { side.remove(); d.classList.remove('with-info'); });
  }
  function toggle(from, to, title) {
    var again = open && open.link === from;
    close();
    if (again) return; // a second click closes it
    var frame = emulator(to, title), block = from.closest('ul,ol,table,p,h2,h3,h4') || from;
    open = { link: from, frame: frame, css: 'display:block;clear:both;width:100%;max-width:800px;margin:12px 0;border:0;', height: 'height:600px', on: false };
    frame.style.cssText = open.css + open.height;
    if (block.closest('.sec-head')) block = block.closest('.sec-head');
    block.parentNode.insertBefore(frame, block.nextSibling);
    frame.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // ---------- small running screens
  var style = document.createElement('style'); // as wide as fits, with room for the bars above and below the picture
  style.textContent = '.emulator-popup{--side:0px;--w:min(1000px,96vw - var(--side),max(300px,(100vh - 110px)*4/3));width:calc(var(--w) + var(--side));max-width:none;max-height:96vh;margin:auto;padding:0;border:0;border-radius:6px;overflow:auto;background:#111;box-shadow:0 10px 50px rgba(0,0,0,.6)}.emulator-popup.wide{--side:0px!important;--w:min(96vw,max(300px,(96vh - 190px)*1.72))}.emulator-popup.wide aside{display:none}.emulator-popup::backdrop{background:rgba(0,0,0,.65)}' +
    '.emulator-info{padding:16px;background:#fff;color:#212529;font-size:15px;outline:none}.emulator-info h1{font-size:1.5rem}.emulator-info h2{font-size:1.15rem}.emulator-info img,.emulator-info iframe,.emulator-info video{max-width:100%;height:auto}.emulator-info iframe{aspect-ratio:16/9}.emulator-info pre{font-size:12px;overflow:auto}' +
    '@media(min-width:900px){.emulator-popup.with-info{--side:clamp(280px,27vw,380px)}.emulator-popup.with-info[open]{display:flex}.emulator-popup iframe{flex:none}.emulator-popup aside{position:relative;width:var(--side)}.emulator-popup .emulator-info{position:absolute;inset:0;overflow:auto}}'; // beside the screen, or below it on a small one
  document.head.append(style);
  function address(img) { return img.getAttribute('data-disk') || img.getAttribute('src') || ''; } // page.php makes it data-disk
  function small(img) {
    var to = new URL(address(img), location.href), name = img.alt || decodeURIComponent(to.pathname.split('/').pop());
    var b = document.createElement('button'), c = document.createElement('canvas'), label = document.createElement('span'), emu = null, visible = false, ready = null;
    b.type = 'button'; b.setAttribute('data-disk', address(img)); b.title = 'Open ' + name + ' in the emulator';
    b.style.cssText = 'display:inline-block;vertical-align:top;width:' + (img.getAttribute('width') || 240) + (/%$/.test(img.getAttribute('width')) ? '' : 'px') + ';max-width:100%;margin:0 8px 8px 0;padding:0;border:0;background:#111;color:#ccc;font:12px/1.8 Consolas,Monaco,monospace;cursor:pointer';
    c.width = 1280; c.height = 1000; c.style.cssText = 'position:static;z-index:auto;display:block;width:100%;height:auto;aspect-ratio:' + (img.getAttribute('height') ? parseFloat(img.getAttribute('width')) + '/' + parseFloat(img.getAttribute('height')) : '4/3') + ';background:#000;filter:brightness(1.35)';
    label.textContent = name;
    b.append(c, label); img.replaceWith(b);
    b.addEventListener('click', function () { popup(b, to, name, img.getAttribute('data-info')); });

    function stand() { if (emu) emu.paused = !visible || !!(open && open.popup); } // out of sight it stands still
    screens.push(stand);
    function power() { // only when it comes into view for the first time
      return import('/emulator/ui.js').then(function (m) {
        emu = new m.Emulator({ canvas: c, base: '/' });
        return emu.init();
      }).then(function () {
        var how = ['swap', 'run', 'basic'].filter(function (k) { return to.searchParams.get(k); }).map(function (k) { var o = {}; o[k] = to.searchParams.get(k); return o; })[0];
        return how ? emu.launch('/disks/msdos211.img', 'MS-DOS 2.11', to.href, name, how) : emu.loadUrl(to.href, name);
      }).then(stand, function () { label.textContent = name + ': cannot be read'; });
    }
    new IntersectionObserver(function (es) {
      visible = es[es.length - 1].isIntersecting;
      if (visible && !ready) ready = power();
      stand();
    }).observe(b);
  }
  Array.prototype.forEach.call(document.querySelectorAll('.card-body img'), function (img) {
    var to = new URL(address(img), location.href);
    if (to.origin === location.origin && DISK.test(to.pathname)) small(img);
  });
})();
