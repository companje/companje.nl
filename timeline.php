<?php
// All pages on a timeline, for notes.php. The dates come from dates/_pages.json, made by scripts/update-dates.py.
$list = is_file("dates/_pages.json") ? json_decode(file_get_contents("dates/_pages.json"), true) : [];
$known = [];
foreach ($list as $e) $known[$e['page']] = true;
foreach (glob("pages/*.md") as $p) { // brand new pages have no date yet
  $pg = basename($p, ".md");
  if (empty($known[$pg])) array_unshift($list, ['page' => $pg, 'title' => $pg, 'created' => date('Y-m-d'), 'edited' => date('Y-m-d')]);
}
$first = 2008;
$last = (int)date('Y') + 1; // the right end of the bars
$place = function ($day) use ($first, $last) { // 0..100 %
  $t = strtotime($day);
  return round(((int)date('Y', $t) + (int)date('z', $t) / 366 - $first) / ($last - $first) * 100, 2);
};
?>
<link href="/css/timeline.css?v=<?=filemtime('css/timeline.css')?>" rel="stylesheet">
<h2>All pages</h2>
<div class="tl-bar">
  <div class="tl-sort" role="group" aria-label="Sort by">
    <button type="button" data-sort="edited" aria-pressed="true">Last edited</button>
    <button type="button" data-sort="created" aria-pressed="false">Created</button>
    <button type="button" data-sort="commits" aria-pressed="false">Commits</button>
    <button type="button" data-sort="title" aria-pressed="false">A-Z</button>
  </div>
  <span id="tl-n" role="status"></span>
  <input type="search" id="tl-q" placeholder="Search..." aria-label="Search the pages" autocomplete="off">
</div>
<div id="tl" data-first="<?=$first?>" data-last="<?=$last?>" style="--years:<?=$last - $first?>">
  <div class="tl-axis" aria-hidden="true"><span></span><span class="tl-years"><?php for ($y = $first; $y < $last; $y++) { ?><i>'<?=substr($y, 2)?></i><?php } ?></span></div>
  <div id="tl-list">
<?php foreach ($list as $e) {
  $a = $place($e['created']); $z = $place($e['edited']);
  $old = $e['created'] === '2014-11-23'; // the history has a gap from May 2011 until that day
  $dots = []; // every day it was edited; days that would be on top of each other are one dot
  foreach (isset($e['edits']) ? $e['edits'] : [] as $day) $dots[(string)(round($place($day) * 2) / 2)] = true;
  $days = isset($e['edits']) ? count($e['edits']) : 0;
  $commits = isset($e['commits']) ? $e['commits'] : 0;
  $text = 'Created ' . ($old ? 'on or before ' : '') . date('j M Y', strtotime($e['created'])) . ', last edited ' . date('j M Y', strtotime($e['edited'])) . ($days > 1 ? ", edited on $days days" : '') . ", $commits commit" . ($commits === 1 ? '' : 's');
?>
    <a class="tl-row" href="/<?=htmlspecialchars($e['page'])?>" title="<?=$text?>" data-page="<?=htmlspecialchars($e['page'])?>" data-created="<?=$e['created']?>" data-edited="<?=$e['edited']?>" data-commits="<?=$commits?>" data-days="<?=isset($e['edits']) ? implode(' ', $e['edits']) : ''?>">
      <span class="tl-date"><?=date('j M', strtotime($e['edited']))?></span>
      <span class="tl-title"><?=htmlspecialchars($e['title'])?></span>
      <span class="tl-track"><b<?=$old ? ' class="old"' : ''?> style="left:<?=$a?>%;width:<?=max(0, $z - $a)?>%"></b><?php foreach ($dots as $x => $_) { ?><i style="left:<?=$x?>%"></i><?php } ?></span>
    </a>
<?php } ?>
  </div>
</div>
<p class="tl-note">A line runs from the day a page was made to the day it was last edited, with a dot for every day it was edited in between. Click on a dot or the line to go to what was edited then. Clean-ups that touched many pages at once do not count as an edit or a commit. There is no history between May 2011 and 23 November 2014, so pages from that day (dashed line) can be older.</p>
<script src="/js/timeline.js?v=<?=filemtime('js/timeline.js')?>"></script>
