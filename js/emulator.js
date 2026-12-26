// A link to a disk image in /disks/ or /downloads/ (.img or .hfe) opens the Sanyo MBC-555 emulator on the page, just below the link.
// An image with a disk as its address, ![SNAKE](/disks/snake.img), becomes a small running screen; click it for the emulator.
// With cmd/ctrl-click, or without JavaScript, the link still downloads the disk.
(function () {
  var open = null, DISK = /^\/(disks|downloads)\/.+\.(img|hfe)$/i;

  function full(on) {
    if (!open || open.on === on) return;
    var f = open.frame, req = f.requestFullscreen || f.webkitRequestFullscreen;
    open.on = on;
    f.style.cssText = on ? 'position:fixed;inset:0;width:100%;height:100%;max-width:none;z-index:2000;border:0' : open.css + open.height;
    document.documentElement.style.overflow = on ? 'hidden' : '';
    f.contentWindow.setFull(on);
    if (on && req) { var p = req.call(f); if (p) p.catch(function () {}); } // an iPhone cannot: there it fills the window
    if (!on && (document.fullscreenElement || document.webkitFullscreenElement)) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  }
  function close() {
    if (!open) return;
    full(false); open.frame.remove(); open = null;
  }
  ['fullscreenchange', 'webkitfullscreenchange'].forEach(function (t) {
    document.addEventListener(t, function () { if (!document.fullscreenElement && !document.webkitFullscreenElement) full(false); }); // with Esc
  });

  window.addEventListener('message', function (e) {
    if (!open || e.origin !== location.origin || e.source !== open.frame.contentWindow || !e.data || e.data.type !== 'emulator') return;
    if (e.data.height && !open.on) { open.height = 'height:' + e.data.height + 'px'; open.frame.style.cssText = open.css + open.height; }
    if ('full' in e.data) full(e.data.full);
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

  function toggle(from, to, title) {
    var again = open && open.link === from;
    close();
    if (again) return; // a second click closes it
    var frame = document.createElement('iframe'), block = from.closest('ul,ol,table,p,h2,h3,h4') || from;
    frame.src = '/emulator/index.html?disk=' + encodeURIComponent(to.pathname + to.search) + '&title=' + encodeURIComponent(title || decodeURIComponent(to.pathname.split('/').pop()));
    frame.title = 'Sanyo MBC-555 emulator';
    frame.allow = 'fullscreen; autoplay';
    open = { link: from, frame: frame, css: 'display:block;clear:both;width:100%;max-width:800px;margin:12px 0;border:0;', height: 'height:600px', on: false };
    frame.style.cssText = open.css + open.height;
    if (block.closest('.sec-head')) block = block.closest('.sec-head');
    block.parentNode.insertBefore(frame, block.nextSibling);
    frame.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // ---------- small running screens
  function address(img) { return img.getAttribute('data-disk') || img.getAttribute('src') || ''; } // page.php makes it data-disk
  function small(img) {
    var to = new URL(address(img), location.href), name = img.alt || decodeURIComponent(to.pathname.split('/').pop());
    var b = document.createElement('button'), c = document.createElement('canvas'), label = document.createElement('span'), emu = null, visible = false, ready = null;
    b.type = 'button'; b.setAttribute('data-disk', address(img)); b.title = 'Open ' + name + ' in the emulator';
    b.style.cssText = 'display:inline-block;vertical-align:top;width:' + (img.getAttribute('width') || 240) + (/%$/.test(img.getAttribute('width')) ? '' : 'px') + ';max-width:100%;margin:0 8px 8px 0;padding:0;border:0;background:#111;color:#ccc;font:12px/1.8 Consolas,Monaco,monospace;cursor:pointer';
    c.width = 1280; c.height = 1000; c.style.cssText = 'position:static;z-index:auto;display:block;width:100%;height:auto;aspect-ratio:4/3;background:#000;filter:brightness(1.35)';
    label.textContent = name;
    b.append(c, label); img.replaceWith(b);
    b.addEventListener('click', function () { toggle(b, to, name); });

    function power() { // only when it comes into view for the first time
      return import('/emulator/ui.js').then(function (m) {
        emu = new m.Emulator({ canvas: c, base: '/' });
        return emu.init();
      }).then(function () {
        var how = ['swap', 'run', 'basic'].filter(function (k) { return to.searchParams.get(k); }).map(function (k) { var o = {}; o[k] = to.searchParams.get(k); return o; })[0];
        return how ? emu.launch('/disks/msdos211.img', 'MS-DOS 2.11', to.href, name, how) : emu.loadUrl(to.href, name);
      }).then(function () { emu.paused = !visible; }, function () { label.textContent = name + ': cannot be read'; });
    }
    new IntersectionObserver(function (es) {
      visible = es[es.length - 1].isIntersecting;
      if (visible && !ready) ready = power();
      if (emu) emu.paused = !visible; // out of sight it stands still
    }).observe(b);
  }
  Array.prototype.forEach.call(document.querySelectorAll('.card-body img'), function (img) {
    var to = new URL(address(img), location.href);
    if (to.origin === location.origin && DISK.test(to.pathname)) small(img);
  });
})();
