<?php
$url = "pages/$page.md";
$pages = glob("pages/*.md");

if (!in_array($url,$pages)) {
  header("Location: https://github.com/companje/companje.nl/new/master/pages?filename=".$page.".md");
  die();
}

$md = file_get_contents($url);

$parser = new Mni\FrontYAML\Parser();
$document = $parser->parse($md);
$yaml = $document->getYAML();   //ignored for now

$title = isset($yaml['title']) ? $yaml['title'] : $page ;


$html = $document->getContent();

$html = preg_replace('#<h1([^>]*)>(.*)</h1>#m','<h2$1>$2</h2>', $html); //h1 to h2

// ![name](/disks/name.img) is a small emulator screen (js/emulator.js): keep the browser from loading the disk as a picture
$html = preg_replace('#(<img\b[^>]*?)\ssrc="(/?(?:disks|downloads)/[^"]+\.(?:img|hfe)(?:\?[^"]*)?)"#i', '$1 data-disk="$2"', $html);
// disks/name.img with a page pages/sanyo-disks-name.md: the emulator shows that page next to the screen
$html = preg_replace_callback('#data-disk="[^"?]*/([^"/?]+)\.(?:img|hfe)[^"]*"#i', function ($m) use ($pages) {
  $info = 'sanyo-disks-' . rawurldecode(html_entity_decode($m[1]));
  return $m[0] . (in_array("pages/$info.md", $pages) ? ' data-info="' . htmlspecialchars($info) . '"' : '');
}, $html);

$dated = !empty($yaml['dates']) && is_file("dates/$page.json");
if ($dated) {
  include "sections.php";
  $dates = json_decode(file_get_contents("dates/$page.json"), true);
  $html = $yaml['dates'] === 'items' ? dated_items($html, $dates) : dated_sections($html, $dates);
}

$search = $dated || !empty($yaml['search']); // "search: true": the search box on a list without dates
if ($search && !$dated) $html = str_replace('<li>', '<li class="item">', $html);

include "header.php" 
?>

<main class="page-content pt-4 mt-5" aria-label="Content">

  <!-- <div class="wrapper"> -->
  <div class="container">

     <div class="row">
        <div class="col-12">
          
          <div class="card">

            <div class="card-body">

              <!--Title-->
              <link href="/css/sections.css?v=<?=filemtime('css/sections.css')?>" rel="stylesheet">
              <?php if ($search) { ?>
              <div class="sec-top">
                <h1 class="card-title"><?=$title?></h1>
                <div class="sec-search">
                  <input type="search" id="sec-q" placeholder="Search..." aria-label="Search this page" autocomplete="off">
                  <span id="sec-n" role="status"></span>
                </div>
              </div>
              <?php } else { ?>
              <h1 class="card-title"><?=$title?></h1>
              <?php } ?>

              <?=$html?>

              <?php if ($search) { ?><script src="/js/sections.js?v=<?=filemtime('js/sections.js')?>"></script><?php } ?>

              <script src="/js/dates.js?v=<?=filemtime('js/dates.js')?>" data-page="<?=htmlspecialchars($page)?>"></script>
              <script src="/js/place.js?v=<?=filemtime('js/place.js')?>" data-page="<?=htmlspecialchars($page)?>"></script>

              <?php if (!empty($yaml['youtube'])) { ?>
              <link href="/css/youtube.css?v=<?=filemtime('css/youtube.css')?>" rel="stylesheet">
              <script src="/js/youtube.js?v=<?=filemtime('js/youtube.js')?>" data-page="<?=htmlspecialchars($page)?>"></script>
              <?php } ?>

            </div>

          </div>

        </div>
      </div>
  </div>

</main>

<?php include "footer.php" ?>

