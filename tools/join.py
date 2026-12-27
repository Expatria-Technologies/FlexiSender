#!/usr/bin/env python3
"""Joins flexisender.html and the files it loads into one page.

    python3 tools/join.py [output]      (default: dist/flexisender.html)

Each stylesheet and script tag that names a file in this folder is replaced with the
file's content, in the same place. Nothing else is changed. Needs only Python 3.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TAGS = {
    'style': re.compile(r'<link rel="stylesheet" href="(?!https?:)([^"]+)">'),
    'script': re.compile(r'<script src="(?!https?:)([^"]+)"></script>'),
}


def join():
    page = (ROOT / 'flexisender.html').read_text(encoding='utf-8')
    used = set()

    def inline(tag, name):
        text = (ROOT / name).read_text(encoding='utf-8')
        # Either of these would end or confuse the inline block
        if re.search(rf'</{tag}|<!--', text, re.I):
            sys.exit(f'{name}: contains </{tag} or <!--, which cannot be inside the joined page')
        used.add(name)
        return f'<!-- {name} -->\n<{tag}>\n{text}</{tag}>'

    for tag, pattern in TAGS.items():
        page = pattern.sub(lambda m: inline(tag, m[1]), page)

    files = {p.relative_to(ROOT).as_posix() for d in ('css', 'js', 'lib', 'probing-scripts') for p in (ROOT / d).iterdir()}
    if files != used:
        sys.exit('Not loaded by flexisender.html: ' + ', '.join(sorted(files - used)))
    # Catches a tag written another way, and a file loaded from the internet: the page has to work offline
    if left := re.findall(r'<(?:script|link)\b[^>]*\b(?:src|href)="[^"]*"[^>]*>', page):
        sys.exit('Not joined: ' + ', '.join(left))
    return page, len(used)


if __name__ == '__main__':
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'dist' / 'flexisender.html'
    page, count = join()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(page, encoding='utf-8', newline='\n')
    print(f'{out}: {count} files joined, {len(page.encode()) // 1024} KB')
