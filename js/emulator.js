// A link to a disk image in /disks/ or /downloads/ (.img or .hfe) opens the Sanyo MBC-555 emulator on the page, just below the link.
// With cmd/ctrl-click, or without JavaScript, the link still downloads the disk.
(function () {
  var open = null;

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
    if (to.origin !== location.origin || !/^\/(disks|downloads)\/.+\.(img|hfe)$/i.test(to.pathname)) return;
    e.preventDefault();
    var again = open && open.link === a;
    close();
    if (again) return; // a second click closes it
    var frame = document.createElement('iframe'), block = a.closest('ul,ol,table,p,h2,h3,h4') || a;
    frame.src = '/emulator/index.html?disk=' + encodeURIComponent(to.pathname + to.search) + '&title=' + encodeURIComponent(a.title || decodeURIComponent(to.pathname.split('/').pop()));
    frame.title = 'Sanyo MBC-555 emulator';
    frame.allow = 'fullscreen; autoplay';
    open = { link: a, frame: frame, css: 'display:block;clear:both;width:100%;max-width:800px;margin:12px 0;border:0;', height: 'height:600px', on: false };
    frame.style.cssText = open.css + open.height;
    if (block.closest('.sec-head')) block = block.closest('.sec-head');
    block.parentNode.insertBefore(frame, block.nextSibling);
    frame.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
})();
