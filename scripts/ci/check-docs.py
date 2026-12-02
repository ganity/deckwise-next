"""Verify repository-relative links in the maintained Markdown documentation."""
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit

root = Path(__file__).resolve().parents[2]
errors = []
for page in [root / 'README.md', *sorted((root / 'docs').rglob('*.md'))]:
    for row, line in enumerate(page.read_text(encoding='utf-8').splitlines(), 1):
        for match in re.finditer(r'\]\((?:<([^>]+)>|([^\s()]+))(?:\s+"[^"]*")?\)', line):
            url = urlsplit(match.group(1) or match.group(2))
            if url.scheme or not url.path or url.path.startswith('/'):
                continue
            path = (page.parent / unquote(url.path)).resolve()
            # Historical reports reference local run evidence under .tools.
            if path.is_relative_to(root / '.tools'):
                continue
            if not path.is_file() and not path.is_dir():
                errors.append(f'{page.relative_to(root)}:{row} missing {url.path}')
if errors:
    raise SystemExit('\n'.join(errors))
