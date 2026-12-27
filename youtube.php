<?php
// Finds the YouTube videos for a line of a page with "youtube: true" at the top, like songs. js/youtube.js plays them.
//   youtube.php?page=songs&song=pixiesvelouria  ->  {"q":"Pixies - Velouria","ids":["nc0Mv4Iyxvc", ...]}
// It only searches for lines that are really on the page, so nobody can use it to search for something else.
// There is no API key: it reads the page with search results. When YouTube changes that page "ids" is empty, and the
// popup shows a link to the search results instead.
require __DIR__ . '/sections.php'; // section_key()
header('Content-Type: application/json');
$page = isset($_GET['page']) ? (string)$_GET['page'] : '';
$song = isset($_GET['song']) ? (string)$_GET['song'] : '';

$q = null;
$file = __DIR__ . "/pages/$page.md";
if (preg_match('/^[\w-]+$/', $page) && $song !== '' && is_file($file)) {
  $md = file_get_contents($file);
  if (preg_match('/^---\s*\n.*?^youtube:\s*true\s*$.*?^---\s*$/ms', $md))
    foreach (preg_split('/\r?\n/', $md) as $line)
      if (preg_match('/^\s*[*+-]\s+(.*\S)/', $line, $m) && section_key($m[1]) === $song) { $q = html_entity_decode(strip_tags($m[1]), ENT_QUOTES, 'UTF-8'); break; }
}
if ($q === null) { http_response_code(404); echo '{"ids":[]}'; exit; }

$dir = sys_get_temp_dir() . '/companje-youtube';
$cache = "$dir/" . md5($q) . '.json';
if (is_file($cache) && filemtime($cache) > time() - 30 * 86400) { readfile($cache); exit; }

$context = stream_context_create(['http' => ['timeout' => 8, 'header' => [
  'User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
  'Accept-Language: en',
  'Cookie: SOCS=CAI', // otherwise Europe gets the page about cookies
]]]);
$html = @file_get_contents('https://www.youtube.com/results?search_query=' . urlencode($q), false, $context);
preg_match_all('/"videoRenderer":\{"videoId":"([\w-]{11})"/', (string)$html, $m);
$ids = array_slice(array_values(array_unique($m[1])), 0, 5); // a few: not every video may be shown on another site
$json = json_encode(['q' => $q, 'ids' => $ids]);
if ($ids) { @mkdir($dir, 0700); @file_put_contents($cache, $json); }
echo $json;
