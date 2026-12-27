// For pages with "youtube: true" at the top, like songs: a click on a line plays it from YouTube in a small window in the
// corner. The page stays usable; another line replaces the video. youtube.php does the searching.
// With cmd/ctrl-click, or when nothing is found, the line opens the search results on YouTube.
(function () {
  var page = document.currentScript.dataset.page, box = null, player = null, turn = 0, api = null, current = null;
  function search(text) { return 'https://www.youtube.com/results?search_query=' + encodeURIComponent(text); }
  function key(text) { return text.toLowerCase().replace(/[^a-z0-9]+/g, ''); } // section_key() in sections.php

  document.querySelectorAll('.card-body li').forEach(function (li) {
    if (li.querySelector('a, li')) return;
    var line = li.querySelector('p') || li, a = document.createElement('a'), text = line.textContent.trim();
    if (!key(text)) return;
    a.className = 'song'; a.href = search(text); a.append.apply(a, Array.from(line.childNodes)); line.append(a);
    a.addEventListener('click', function (e) {
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault(); play(a, text);
    });
  });

  function youtube() { // their player, loaded with the first song
    return api = api || new Promise(function (ok, no) {
      window.onYouTubeIframeAPIReady = function () { ok(window.YT); };
      var s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; s.onerror = function () { api = null; no(); }; document.head.append(s);
    });
  }
  function close() {
    turn++;
    if (player) { player.destroy(); player = null; }
    if (box) { box.close(); box.remove(); box = null; }
    if (current) { current.classList.remove('playing'); current = null; }
  }
  function open() {
    box = document.createElement('dialog'); box.className = 'yt'; box.setAttribute('aria-label', 'YouTube');
    box.innerHTML = '<div class="yt-bar"><strong></strong><a target="_blank" rel="noopener">YouTube</a><button type="button" aria-label="Close">✕</button></div><div class="yt-video"></div><p class="yt-text" role="status"></p>';
    box.querySelector('button').onclick = close;
    document.body.append(box); box.show(); // not showModal: the list stays usable
  }
  function say(text) { box.querySelector('.yt-text').textContent = text; box.querySelector('.yt-text').hidden = !text; }

  function play(a, text) {
    if (!box) open();
    var mine = ++turn;
    if (current) current.classList.remove('playing');
    current = a; a.classList.add('playing');
    if (player) { player.destroy(); player = null; }
    box.querySelector('strong').textContent = text; box.querySelector('strong').title = text;
    box.querySelector('.yt-bar a').href = search(text);
    box.querySelector('.yt-video').innerHTML = '<div></div>';
    say('Searching…');
    Promise.all([
      fetch('/youtube.php?page=' + encodeURIComponent(page) + '&song=' + key(text)).then(function (r) { return r.json(); }),
      youtube()
    ]).then(function (r) {
      if (mine !== turn) return; // another song was clicked, or it was closed
      var ids = r[0].ids, n = 0;
      if (!ids.length) throw 0;
      say('');
      player = new r[1].Player(box.querySelector('.yt-video div'), {
        width: '100%', height: '100%', videoId: ids[0], host: 'https://www.youtube-nocookie.com',
        playerVars: { autoplay: 1, playsinline: 1, rel: 0 },
        events: {
          onReady: function (e) { e.target.playVideo(); },
          onError: function (e) { // this one may not be shown here: try the next
            if (++n < ids.length) e.target.loadVideoById(ids[n]); else say('This one only plays on YouTube itself: use the link above.');
          }
        }
      });
    }).catch(function () { if (mine === turn && box) say('Nothing found. Use the link above to search on YouTube.'); });
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && box) close(); });
})();
