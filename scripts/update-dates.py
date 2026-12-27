#!/usr/bin/env python3
"""Writes dates/<page>.json: when each section of a notes page first appeared, and when it was last changed.

    python3 scripts/update-dates.py            all pages
    python3 scripts/update-dates.py sanyo      only this page

A page without headings, or with "dates: items" at the top, is one long list, like songs: there every line of the list gets
the day it was added. "dates: true" or "dates: items" shows the dates right away; on the other pages a click on the title does.

It always writes dates/_pages.json too, for the timeline on /notes: when each page was made and edited. And
dates/_places.json: for every day a page was edited, where in the page that was. js/place.js scrolls to it.

page.php reads the JSON, so nothing has to be worked out when somebody opens the page.
After a push GitHub runs this script by itself: .github/workflows/dates.yml.

A section is a heading with the text below it. It is followed back through every committed version of the page: by its
heading, or by its text when the heading was changed. The dates come from Git, so text that is not committed has none yet.
"""
import collections, datetime, difflib, functools, glob, html, json, os, re, subprocess, sys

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


@functools.lru_cache(None)
def history():
    """file -> the commits that added or changed it: (commit, date). Asked for once, that is much faster than for every page."""
    found, cur = {}, None
    for line in git('-c', 'core.quotepath=off', 'log', '--name-status', '--no-renames', '--diff-filter=AM', '--format=@%H %aI', '--', '*.md', '*.txt').decode('utf8', 'replace').splitlines():
        if line.startswith('@'): cur = line[1:].split()
        elif line.strip(): found.setdefault(line.split('\t')[1], []).append(cur)
    return found


def versions(page, paths=None):
    """All versions of the page, oldest first: (commit, date, text)."""
    paths = paths or [f'{page}.txt', f'{page}.md', f'_pages/{page}.md', f'pages/{page}.md']  # where the notes were over the years
    found = [(*c, p) for p in paths for c in history().get(p, ())]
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


ITEM = re.compile(r'\s*[*+-]\s+(.*\S)')


def items(page):
    """For every line of the list: the day it was added. A line that was corrected or moved keeps its day."""
    old, born, left = [], [], {}  # left: lines that were taken out, (when, the day they had)
    versions_ = versions(page)
    for _, date, text in versions_:
        new = [norm(m[1]) for m in map(ITEM.match, text.split('\n')) if m]
        days, gone, fresh = [None] * len(new), [], []
        for tag, a, b, c, d in difflib.SequenceMatcher(None, old, new, autojunk=False).get_opcodes():
            if tag == 'equal': days[c:d] = born[a:b]
            else: gone += range(a, b); fresh += range(c, d)
        for enough in (1, .75):  # first the lines that were moved, then the ones with a correction
            for j in fresh:
                if days[j]: continue
                like = max(gone, key=lambda i: difflib.SequenceMatcher(None, old[i], new[j]).ratio(), default=None)
                if like is not None and difflib.SequenceMatcher(None, old[like], new[j]).ratio() >= enough: days[j] = born[like]; gone.remove(like)
        for i in gone: left[old[i]] = (date, born[i])
        for j in fresh:  # taken out and put back within a week
            if not days[j] and new[j] in left and when(date) - when(left[new[j]][0]) < datetime.timedelta(7): days[j] = left.pop(new[j])[1]
        old, born = new, [d or date for d in days]
    text = versions_[-1][2] if versions_ else ''
    start = versions_[0][1][:10] if versions_ else ''  # what was there from the start can be older
    return [{'key': key(m[1]), 'at': at[:10], **({'older': True} if at[:10] == start else {})} for m, at in zip((m for m in map(ITEM.match, text.split('\n')) if m), born)]


def all_pages():
    """When each page was made and the days it was edited. A commit that touches more than BULK pages is a move or a clean-up, not an edit."""
    BULK, name = 15, re.compile(r'(?:(?:_pages|pages|2008-2011|2012-2015)/)?([^/]+)\.(?:md|txt)$')
    log = git('-c', 'core.quotepath=off', '-c', 'diff.renameLimit=2000', 'log', '-M70%', '--name-status', '--format=@%aI').decode('utf8', 'replace')
    now = {os.path.basename(f)[:-3]: None for f in glob.glob(f'{ROOT}/pages/*.md')}
    called, info = {p: p for p in now}, {p: {} for p in now}  # the name a page had at that time -> its name now
    for commit in log.split('@')[1:] if log.startswith('@') else []:
        date, *rows = commit.strip().split('\n')
        rows = [r.split('\t') for r in rows if '\t' in r]
        hits = [(r[0], *(name.match(p) for p in r[1:])) for r in rows]
        hits = [h for h in hits if h[-1]]
        for kind, *m in hits:
            page = called.get(m[-1][1])
            if not page: continue
            d = info[page]
            d.setdefault('paths', set()).update(x.string for x in m if x)
            if kind != 'D' and ('created' not in d or when(date) < when(d['created'])): d['created'] = date
            if kind != 'D' and len(hits) <= BULK: d['commits'] = d.get('commits', 0) + 1
            if kind[0] in 'MR' and kind != 'R100' and len(hits) <= BULK: d.setdefault('edits', set()).add(date[:10])
            if kind[0] == 'R' and m[0] and m[0][1] not in called: called[m[0][1]] = page
    out = []
    for page, d in info.items():
        if 'created' not in d: continue  # not committed yet
        head = re.match(r'---\r?\n(.*?)\r?\n---', open(f'{ROOT}/pages/{page}.md', encoding='utf8', errors='replace').read(), re.S)
        title = head and re.search(r'^title:\s*(.+?)\s*$', head[1], re.M)
        created = d['created'][:10]
        edits = sorted(e for e in d.get('edits', ()) if e > created)
        out.append({'page': page, 'title': (title[1].strip(' "\'') if title else '') or page, 'created': created, 'edited': edits[-1] if edits else created, 'commits': d.get('commits', 1), 'edits': edits})
        PATHS[page] = sorted(d['paths'])
    return sorted(out, key=lambda e: (e['edited'], e['created'], e['page']), reverse=True)


PATHS = {}  # page -> all the files it has been


def marks(text):
    """For every line what js/place.js can look for: the start of its visible text, or @ and the address of a picture. '' = nothing."""
    out, body = [], not text.startswith('---')
    for i, (line, name, fence) in enumerate(lines(text)):
        if not body: body = i > 0 and line.strip() == '---'; out.append(''); continue
        mark = re.sub(r'[^a-z0-9]+', '', line.lower()) if fence else key(line)
        if re.match(r'\s*```', line): mark = ''
        address = re.search(r'!\[[^\]]*\]\(\s*<?([^\s)>]+)|\bsrc=["\']([^"\']+)', line)
        out.append(mark[:48] if len(mark) > 3 else '@' + (address[1] or address[2]) if address else '')
    return out


def changes(old, new):
    """The opcodes of difflib, but faster: most edits touch a small part of the page."""
    n = min(len(old), len(new)); a = next((i for i in range(n) if old[i] != new[i]), n)
    z = next((i for i in range(n - a) if old[-1 - i] != new[-1 - i]), n - a)
    ops = difflib.SequenceMatcher(None, old[a:len(old) - z], new[a:len(new) - z], autojunk=False).get_opcodes()
    return [('equal', 0, a, 0, a), *((t, *(i + a for i in r)) for t, *r in ops), ('equal', len(old) - z, len(old), len(new) - z, len(new))]


def places(page, days):
    """For every day in days: [the line to go to, the heading above it]. When the text of that day is gone: where it was."""
    all_ = versions(page, PATHS[page])
    keep = [i for i, v in enumerate(all_) if i + 1 == len(all_) or all_[i + 1][1][:10] != v[1][:10]]  # the last one of each day
    days_, texts = [all_[i][1][:10] for i in keep], [all_[i][2].split('\n') for i in keep]
    if not texts: return {}
    last, mark, head, heads = texts[-1], marks('\n'.join(texts[-1])), '', []
    for line, name, fence in lines('\n'.join(last)):
        if name and not fence: head = key(line.strip().strip('#= '))[:48]
        heads.append(head)
    at = {}  # a line of text -> where it is now, when it is there once
    for i, l in enumerate(last): at[norm(l)] = None if norm(l) in at else i
    out, now = {}, list(range(len(last) + 1))  # now: for every line of version k + 1 the line it is today
    for k in range(len(texts) - 2, -1, -1):
        old, new = [[l.rstrip() for l in t] for t in texts[k:k + 2]]
        ops = changes(old, new)
        if days_[k + 1] in days:
            best = (-1, 0)
            for tag, a, b, c, d in ops:
                if tag == 'equal': continue
                run = [(j, at.get(norm(new[j]))) for j in range(c, d) if len(norm(new[j])) > 3]
                there = [i for j, i in run if i is not None and mark[i]]
                size = sum(len(new[j]) for j, i in run if i is not None and mark[i])  # the change with the most text that is still there
                if size > best[0]: best = (size, there[0] if there else now[c])
            i = min(best[1], len(last) - 1)
            j = next((j for j in [*range(i, -1, -1), *range(i, len(last))] if mark[j]), None)
            if j is not None: out[days_[k + 1]] = [mark[j], heads[j]]
        was = [0] * len(old) + [now[-1]]
        for tag, a, b, c, d in ops:
            for i in range(a, b): was[i] = now[min(c + i - a, d - 1 if d > c else c)]
        now = was
    return dict(sorted(out.items()))


def pages():
    """Every page, and whether the dates are for the lines of its list or for its sections."""
    for f in sorted(glob.glob(f'{ROOT}/pages/*.md')):
        with open(f, encoding='utf8', errors='replace') as file: text = file.read()
        m = re.match(r'---\r?\n(.*?)\r?\n---\r?\n', text, re.S)
        kind = m and re.search(r'^dates:\s*(true|items)\s*$', m[1], re.M)
        heads = any(name and not fence for _, name, fence in lines(text[m.end():] if m else text))
        yield os.path.basename(f)[:-3], kind[1] if kind else 'true' if heads else 'items'


if __name__ == '__main__':
    os.makedirs(f'{ROOT}/dates', exist_ok=True)
    for page, kind in [w for w in pages() if not sys.argv[1:] or w[0] in sys.argv[1:]]:
        found, file = items(page) if kind == 'items' else dates(page), f'{ROOT}/dates/{page}.json'
        if not found:  # no headings and no list
            if os.path.exists(file): os.remove(file)
            continue
        with open(file, 'w', encoding='utf8') as f:
            f.write('[\n' + ',\n'.join(json.dumps(e, ensure_ascii=False) for e in found) + '\n]\n')  # a line per section: small diffs
    for f in glob.glob(f'{ROOT}/dates/[!_]*.json'):  # of pages that are gone
        if not os.path.exists(f'{ROOT}/pages/{os.path.basename(f)[:-5]}.md'): os.remove(f)
    found = all_pages()
    with open(f'{ROOT}/dates/_pages.json', 'w', encoding='utf8') as f:
        f.write('[\n' + ',\n'.join(json.dumps(e, ensure_ascii=False) for e in found) + '\n]\n')
    with open(f'{ROOT}/dates/_places.json', 'w', encoding='utf8') as f:
        rows = [(e['page'], places(e['page'], set(e['edits']))) for e in sorted(found, key=lambda e: e['page']) if e['edits']]
        f.write('{\n' + ',\n'.join(f'{json.dumps(p)}: {json.dumps(d, ensure_ascii=False)}' for p, d in rows if d) + '\n}\n')
    print(f'{len(found)} pages')
