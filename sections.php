<?php
// For notes pages with "dates: true" in the block at the top: puts every heading with the text below it in a <section>,
// with the date from dates/<page>.json to the right of the heading. scripts/update-dates.py makes that file.

function section_key($s) { // the same as key() in scripts/update-dates.py
  $s = html_entity_decode(strip_tags($s), ENT_QUOTES | ENT_HTML5, 'UTF-8');
  return preg_replace('/[^a-z0-9]+/', '', strtolower($s));
}

function dated_sections($html, $dates) {
  $byKey = [];
  foreach ((array)$dates as $d) $byKey[$d['key']][] = $d; // the same heading twice: in the order of the page

  $parts = preg_split('#^(?=<h[2-6][^>]*>)#m', $html);
  $out = array_shift($parts); // the text above the first heading
  $ids = [];

  foreach ($parts as $part) {
    preg_match('#^<h[2-6][^>]*>(.*?)</h[2-6]>#s', $part, $m);
    $title = isset($m[1]) ? $m[1] : '';
    $head = isset($m[0]) ? $m[0] : '';
    $key = section_key($title);
    $d = !empty($byKey[$key]) ? array_shift($byKey[$key]) : null;

    $id = trim(preg_replace('/[^a-z0-9]+/', '-', strtolower(html_entity_decode(strip_tags($title), ENT_QUOTES | ENT_HTML5, 'UTF-8'))), '-');
    if ($id === '') $id = 'section';
    $ids[$id] = isset($ids[$id]) ? $ids[$id] + 1 : 1;
    if ($ids[$id] > 1) $id .= '-' . $ids[$id];

    $when = '';
    if ($d) {
      $at = new DateTime($d['at']); // keeps the time zone of the commit
      $when = '<a href="#' . $id . '"><time datetime="' . htmlspecialchars($d['at']) . '"><strong>' . $at->format('j F Y') . '</strong></time></a>';
      if (!empty($d['edited'])) $when .= ' <small>edited ' . (new DateTime($d['edited']))->format('j F Y') . '</small>';
    }
    $out .= '<section class="sec" id="' . $id . '"><div class="sec-head">' . $head . '<div class="sec-when">' . $when . '</div></div><div class="sec-body">' . substr($part, strlen($head)) . "</div></section>\n";
  }
  return $out;
}

// For pages with "dates: items": the day a line of the list was added, as an attribute (css/sections.css shows it).
function dated_items($html, $dates) {
  $byKey = [];
  foreach ((array)$dates as $d) $byKey[$d['key']][] = $d;
  $last = null;
  return preg_replace_callback('#<li>(.*?)(?=</li>|<ul>|<ol>)#s', function ($m) use (&$byKey, &$last) {
    $key = section_key($m[1]);
    if (empty($byKey[$key])) { $last = null; return $m[0]; }
    $d = array_shift($byKey[$key]);
    $day = $d['at'];
    $text = (new DateTime($day))->format('j M Y');
    $title = 'Added ' . (empty($d['older']) ? '' : 'on or before ') . $text;
    if (!empty($d['older'])) $text = "≤ $text";
    $same = $day === $last ? ' same' : ''; // only the first of a day shows it
    $last = $day;
    return '<li class="dated' . $same . '" data-date="' . $text . '" title="' . $title . '">' . $m[1];
  }, $html);
}
