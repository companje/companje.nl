// For pages with "youtube: true" at the top, like songs: a click on a line plays it from YouTube in a small window in the
// corner. The page stays usable: a click on another line puts it in the queue below the video. youtube.php does the searching.
// When the queue is empty it goes on with the line below, or with shuffle on with a random line; only lines that the search box shows.
// The Shuffle button at the top of the page puts the lines themselves in a random order, until the page is loaded again.
// With cmd/ctrl-click, or when nothing is found, the line opens the search results on YouTube.
(function () {
  var page = document.currentScript.dataset.page, box = null, player = null, api = null;
  var now = null, queue = [], busy = false, timer = 0, shuffle = false, played = [], fails = 0; // a song: { a: its link, text, ids: a promise, list, n }; busy: now is playing, paused or loading
  function search(text) { return 'https://www.youtube.com/results?search_query=' + encodeURIComponent(text); }
  function key(text) { return text.toLowerCase().replace(/[^a-z0-9]+/g, ''); } // section_key() in sections.php

  document.querySelectorAll('.card-body li').forEach(function (li) {
    if (li.querySelector('a, li')) return;
    var line = li.querySelector('p') || li, a = document.createElement('a'), text = line.textContent.trim();
    if (!key(text)) return;
    a.className = 'song'; a.href = search(text); a.append.apply(a, Array.from(line.childNodes)); line.append(a);
    a.addEventListener('click', function (e) {
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault(); add({ a: a, text: text });
    });
  });

  function youtube() { // their player, loaded with the first song
    return api = api || new Promise(function (ok, no) {
      window.onYouTubeIframeAPIReady = function () { ok(window.YT); };
      var s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; s.onerror = function () { api = null; no(); }; document.head.append(s);
    });
  }
  function find(song) { // the videos for a song; asked for once, so that the next one starts without waiting
    return song.ids = song.ids || fetch('/youtube.php?page=' + encodeURIComponent(page) + '&song=' + key(song.text)).then(function (r) { return r.json(); }).then(function (r) { return r.ids; }).catch(function () { return []; });
  }
  function $(sel) { return box.querySelector(sel); }
  function open() {
    box = document.createElement('dialog'); box.className = 'yt'; box.setAttribute('aria-label', 'YouTube player');
    box.innerHTML = '<div class="yt-bar"><strong></strong><a target="_blank" rel="noopener">YouTube</a><button type="button" class="yt-shuffle" aria-pressed="false" aria-label="Shuffle" title="Shuffle: random songs from this page"><i class="fa fa-random" aria-hidden="true"></i></button><button type="button" class="yt-next" title="Next song">Next</button><button type="button" class="yt-close" aria-label="Close">✕</button></div><div class="yt-video"><div></div></div><p class="yt-text" role="status"></p><ol class="yt-queue" aria-label="Queue"></ol>';
    $('.yt-close').onclick = close; $('.yt-next').onclick = function () { fails = 0; if (queue.length || upcoming()) next(); };
    $('.yt-shuffle').onclick = function () {
      shuffle = !shuffle; fails = 0; this.setAttribute('aria-pressed', String(shuffle)); show();
      if (shuffle && !busy) next();
    };
    document.body.append(box); box.show(); // not showModal: the list stays usable
  }
  function close() {
    clearTimeout(timer);
    if (player) player.destroy();
    if (box) { box.close(); box.remove(); }
    player = box = now = null; queue = []; busy = shuffle = false; played = []; fails = 0; marks();
  }
  function say(text) { $('.yt-text').textContent = text; $('.yt-text').hidden = !text; }
  function marks() { // in the list on the page
    document.querySelectorAll('.song.playing, .song.queued').forEach(function (a) { a.classList.remove('playing', 'queued'); });
    if (now) now.a.classList.add('playing');
    queue.forEach(function (s) { s.a.classList.add('queued'); });
  }
  function show() {
    var ol = $('.yt-queue'); ol.textContent = ''; ol.hidden = !queue.length; $('.yt-next').hidden = !queue.length && !upcoming();
    queue.forEach(function (song) {
      var li = document.createElement('li'), go = document.createElement('button'), off = document.createElement('button');
      go.type = off.type = 'button'; go.className = 'yt-go'; go.textContent = song.text; go.title = 'Play now';
      off.textContent = '✕'; off.setAttribute('aria-label', 'Remove ' + song.text + ' from the queue');
      go.onclick = function () { take(song); play(song); };
      off.onclick = function () { take(song); show(); };
      li.append(go, off); ol.append(li);
    });
    marks();
  }
  function take(song) { queue = queue.filter(function (s) { return s !== song; }); }
  function add(song) {
    if (!box) open();
    if (!busy) return play(song);
    if (queue.some(function (s) { return s.a === song.a; })) return; // it is in the queue already
    queue.push(song); find(song); show();
    $('.yt-queue').lastChild.scrollIntoView({ block: 'nearest' });
  }
  function any() { // a random song that was not played yet
    var all = Array.prototype.filter.call(document.querySelectorAll('.song'), function (a) { return a.offsetParent && !(now && a === now.a); });
    var left = all.filter(function (a) { return played.indexOf(a) < 0; });
    if (!left.length) { played = []; left = all; } // all of them were played: start again
    var a = left[Math.floor(Math.random() * left.length)];
    return a && { a: a, text: a.textContent.trim() };
  }
  function below() { // the song under this one on the page, as it is sorted now
    var all = Array.from(document.querySelectorAll('.song'));
    var a = now && all.slice(all.indexOf(now.a) + 1).filter(function (a) { return a.offsetParent; })[0];
    return a && { a: a, text: a.textContent.trim() };
  }
  function upcoming() { return shuffle ? any() : below(); }
  function next() {
    var song = queue.shift() || upcoming();
    if (song) play(song); else busy = false;
  }
  function fail(text) { // go on with the queue after a moment
    say(text);
    if (queue.length || (++fails < 5 && upcoming())) timer = setTimeout(next, 4000); // not through the whole page when YouTube is down
    else busy = false;
  }

  function reveal(a) { // scroll the page to this song, unless it is in view already
    if (!a.offsetParent) return; // hidden by the search box
    var r = a.getBoundingClientRect(), b = box.getBoundingClientRect();
    var bottom = r.right > b.left ? b.top : window.innerHeight; // not behind the player
    if (r.top >= (top ? 56 + top.offsetHeight : 70) && r.bottom <= bottom) return; // not behind the menu (56) and the title bar, that stay at the top
    window.scrollTo({ top: window.scrollY + r.top - window.innerHeight / 3, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }
  function play(song) {
    clearTimeout(timer);
    now = song; busy = true; played.push(song.a); song.n = 0; show(); reveal(song.a);
    $('strong').textContent = $('strong').title = song.text; $('.yt-bar a').href = search(song.text);
    if (player && player.stopVideo) player.stopVideo();
    say('Searching…');
    Promise.all([find(song), youtube()]).then(function (r) {
      if (now !== song) return; // another song was chosen, or it was closed
      song.list = r[0];
      if (!song.list.length) return fail('Nothing found. Use the link above to search on YouTube.');
      say('');
      if (player && player.loadVideoById) return player.loadVideoById(song.list[0]); // the same player: a phone then keeps playing by itself
      if (player) player.destroy();
      $('.yt-video').innerHTML = '<div></div>';
      player = new r[1].Player($('.yt-video div'), {
        width: '100%', height: '100%', videoId: song.list[0], host: 'https://www.youtube-nocookie.com',
        playerVars: { autoplay: 1, playsinline: 1, rel: 0 },
        events: {
          onReady: function (e) { e.target.playVideo(); },
          onStateChange: function (e) {
            if (e.data === 0) next(); // the end
            else if (e.data === 1) { busy = true; fails = 0; } // started again after the end
          },
          onError: function (e) { // this one may not be shown here: try the next
            if (now.list && ++now.n < now.list.length) e.target.loadVideoById(now.list[now.n]); else fail('This one only plays on YouTube itself: use the link above.');
          }
        }
      });
    }).catch(function () { if (now === song && box) fail('YouTube cannot be reached. Try the link above.'); });
  }

  function mix() { // the lines of the page in a random order
    var lists = new Set(Array.from(document.querySelectorAll('.song'), function (a) { return a.closest('li').parentElement; }));
    lists.forEach(function (list) {
      var lines = Array.from(list.children), last = null;
      for (var i = lines.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), line = lines[i]; lines[i] = lines[j]; lines[j] = line; }
      list.append.apply(list, lines);
      lines.forEach(function (li) { // only the first of a day shows its date, see js/dates.js
        if (li.dataset.date) li.classList.toggle('same', li.dataset.date === last);
        last = li.dataset.date;
      });
    });
    if (box) show();
  }
  var top = document.querySelector('.sec-top'), input = document.getElementById('sec-q');
  if (top && document.querySelector('.song')) {
    var button = document.createElement('button');
    button.type = 'button'; button.className = 'mix'; button.title = 'Put the songs in a random order';
    button.innerHTML = '<i class="fa fa-random" aria-hidden="true"></i> Shuffle'; button.onclick = mix;
    top.insertBefore(button, top.querySelector('.sec-search'));
  }
  if (input) input.addEventListener('input', function () {
    if (window.scrollY) window.scrollTo({ top: 0, behavior: 'instant' }); // the title bar stays in view: show the results from the first one
    if (box) show(); // is there still a next song?
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && box) close(); });
})();
