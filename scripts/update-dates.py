#!/usr/bin/env python3
"""Writes dates/<page>.json: when each section of a notes page first appeared, and when it was last changed.

    python3 scripts/update-dates.py            all pages with "dates: true" in the block at the top
    python3 scripts/update-dates.py sanyo      only this page

page.php reads the JSON, so nothing has to be worked out when somebody opens the page.
After a push GitHub runs this script by itself: .github/workflows/dates.yml.

A section is a heading with the text below it. It is followed back through every committed version of the page: by its
heading, or by its text when the heading was changed. The dates come from Git, so text that is not committed has none yet.
"""
import collections, datetime, functools, glob, html, json, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
when = datetime.datetime.fromisoformat
HEAD = re.compile(r'\s?#{1,6}\s+(.*?)\s*#*$|={1,6}\s*([^=].*?)\s*={1,6}\s*$')  # the = headings are from DokuWiki, before 2017


def git(*args, data=None):
    return subprocess.run(['git', '-C', ROOT, *args], input=data, capture_output=True, check=True).stdout


@functools.lru_cache(None)
def norm(s):
    return re.sub(r'\W+', ' ', s.lower()).strip()


def key(title):
    """The heading as page.php sees it: only the letters and digits of the visible text."""
    t = re.sub(r'!\[[^\]]*\]\([^)]*\)', '', title)
    t = re.sub(r'\[([^\]]*)\]\([^)]*\)', r'\1', t)
    t = html.unescape(re.sub(r'</?[a-zA-Z][^>:]*(?:"[^"]*"[^>:]*)*>', '', t))
    return re.sub(r'[^a-z0-9]+', '', t.lower())


def versions(page):
    """All versions of the page, oldest first: (commit, date, text)."""
    paths = [f'{page}.txt', f'{page}.md', f'_pages/{page}.md', f'pages/{page}.md']  # where the notes were over the years
    found, cur = [], None
    for line in git('-c', 'core.quotepath=off', 'log', '--name-status', '--no-renames', '--diff-filter=AM', '--format=@%H %aI', '--', *paths).decode().splitlines():
        if line.startswith('@'): cur = line[1:].split()
        elif line.strip(): found.append((*cur, line.split('\t')[1]))
    found.sort(key=lambda c: when(c[1]))
    raw, pos, out = git('cat-file', '--batch', data=''.join(f'{c}:{p}\n' for c, _, p in found).encode()), 0, []
    for commit, date, _ in found:
        end = raw.index(b'\n', pos); size = int(raw[pos:end].split()[2])
        out.append((commit, date, raw[end + 1:end + 1 + size].decode('utf8', 'replace').replace('\r', ''))); pos = end + size + 2
    return out


def lines(text):
    fence = False
    for line in text.split('\n'):
        if re.match(r'\s*```', line): fence = not fence
        m = HEAD.match(line)
        yield line, (m and (m[1] or m[2] or '').strip()), fence


def bag(body):
    return collections.Counter(x for x in (norm(l) for l in body.split('\n')) if len(x) > 3)


def common(a, b):
    return sum((a & b).values())


def dates(page):
    versions_ = versions(page)
    if not versions_: return []
    texts = [t for _, _, t in versions_]
    known = {norm(n) for t in texts for _, n, fence in lines(t) if n and not fence}  # so that a forgotten ``` does not hide the headings after it

    def split(text, strict=False):
        out, cur = [], ['', []]
        for line, name, fence in lines(text):
            if name and (not fence if strict else norm(name) in known): out.append(cur); cur = [name, []]
            else: cur[1].append(line.rstrip())
        return [(h, b, bag(b)) for h, b in ((h, '\n'.join(b).strip('\n')) for h, b in [*out, cur])]

    history = [(c, d, split(t)) for c, d, t in versions_]
    first = {}  # every line of text: the version that had it first
    for i, t in enumerate(texts):
        for line in t.split('\n'): first.setdefault(norm(line), i)

    count = [collections.Counter(norm(l) for l in t.split('\n')) for t in texts]

    result = []
    for section in split(texts[-1], True):
        if not section[0]: continue
        same = [s for s in history[-1][2] if norm(s[0]) == norm(section[0])]  # the same section, split like the older versions
        cur = max(same, key=lambda s: common(s[2], section[2]), default=section)
        born, edited, gap = len(history) - 1, None, False
        for k in range(len(history) - 2, -1, -1):
            now = history[k][2]
            best = max((s for s in now if norm(s[0]) == norm(cur[0])), key=lambda s: common(s[2], cur[2]), default=None)
            if not best and not gap:  # another heading, the same text
                newer = {norm(s[0]) for s in history[k + 1][2]}
                score = [(common(s[2], cur[2]) / max(1, sum(s[2].values()), sum(cur[2].values())), s) for s in now
                         if s[0] and norm(s[0]) not in newer and common(s[2], cur[2]) > 1]
                best = max((x for x in score if x[0] >= .5), key=lambda x: x[0], default=(0, None))[1]
            gap = not best  # a page can be gone for a while
            if gap: continue
            if edited is None and best[:2] != cur[:2]: edited = born
            cur, born = best, k
        # A new heading above text that was already on the page: the text gives the date. Moved text counts, copied text
        # does not (then there is more of it than before).
        text = [n for n in map(norm, cur[1].split('\n')) if len(n) > 24]
        moved = [first[n] for n in text if born and first.get(n, born) < born and 0 < count[born][n] <= count[born - 1][n]]
        if moved and len(moved) * 2 >= len(text): born = min(moved)
        at = history[born][1]
        entry = {'key': key(section[0]), 'title': section[0], 'at': at}
        if edited is not None and history[edited][1][:10] > at[:10]: entry['edited'] = history[edited][1]
        result.append(entry)
    return result


def wanted():
    for f in sorted(glob.glob(f'{ROOT}/pages/*.md')):
        m = re.match(r'---\r?\n(.*?)\r?\n---', open(f, encoding='utf8', errors='replace').read(), re.S)
        if m and re.search(r'^dates:\s*true\s*$', m[1], re.M): yield os.path.basename(f)[:-3]


if __name__ == '__main__':
    os.makedirs(f'{ROOT}/dates', exist_ok=True)
    for page in sys.argv[1:] or wanted():
        found = dates(page)
        with open(f'{ROOT}/dates/{page}.json', 'w', encoding='utf8') as f:
            f.write('[\n' + ',\n'.join(json.dumps(e, ensure_ascii=False) for e in found) + '\n]\n')  # a line per section: small diffs
        print(f'{page}: {len(found)} sections')
