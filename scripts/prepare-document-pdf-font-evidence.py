"""Attach native font runs to unchanged source offsets without re-extracting it."""
import hashlib
import json
import pathlib
import re
import sys

import pdfplumber

root = pathlib.Path(sys.argv[1]).resolve()
manifest = json.loads((root / 'source-manifest.json').read_text(encoding='utf-8'))
source = pathlib.Path(manifest['source'])
assert hashlib.sha256(source.read_bytes()).hexdigest() == manifest['sourceHash']
records, unmatched = [], []
with pdfplumber.open(source) as document:
    for page_number, page in enumerate(document.pages, 1):
        chars = [char for char in page.chars if char.get('upright') and char['text'].strip()]
        blocks = [row for row in manifest['blocks'] if row['page'] == page_number and row.get('bbox') and row.get('upright')]
        for block in blocks:
            x0, y0, x1, y1 = block['bbox']
            selected = sorted([char for char in chars
                               if x0 - .1 <= (char['x0'] + char['x1']) / 2 <= x1 + .1
                               and y0 - .1 <= (char['top'] + char['bottom']) / 2 <= y1 + .1], key=lambda char: char['x0'])
            expanded = [(letter, char['fontname']) for char in selected for letter in char['text'] if not letter.isspace()]
            if ''.join(letter for letter, _ in expanded) != re.sub(r'\s', '', block['text']):
                unmatched.append({'page': page_number, 'start': block['start'], 'end': block['end']})
                continue
            runs, position, offset = [], 0, block['start']
            last_font = expanded[0][1] if expanded else ''
            for letter in block['text']:
                if not letter.isspace():
                    last_font = expanded[position][1]
                    position += 1
                italic = bool(re.search(r'italic|oblique', last_font, re.I))
                bold = bool(re.search(r'bold|demi|semibold', last_font, re.I))
                length = len(letter.encode('utf-16-le')) // 2
                if runs and runs[-1]['font'] == last_font:
                    runs[-1]['text'] += letter
                    runs[-1]['end'] += length
                else:
                    runs.append({'start': offset, 'end': offset + length, 'text': letter, 'font': last_font, 'italic': italic, 'bold': bold})
                offset += length
            # Include regular text too: an omitted regular first line made the
            # before/after typography of an errata row ambiguous to the model.
            records.append({'page': page_number, 'start': block['start'], 'end': offset, 'runs': runs})
        page.close()
        if page_number % 50 == 0:
            print(json.dumps({'page': page_number, 'styledBlocks': len(records), 'unmatched': len(unmatched)}), flush=True)
destination = root / 'source-font-evidence.json'
temporary = destination.with_suffix('.tmp')
temporary.write_text(json.dumps({'sourceHash': manifest['sourceHash'], 'version': 'all-upright-font-runs-v2', 'basis': 'Native PDF glyph font names, exact text alignment; regular and styled text both included',
                                'blocks': records, 'unmatchedBlocks': unmatched}, ensure_ascii=False, indent=2), encoding='utf-8')
temporary.replace(destination)
assert hashlib.sha256(source.read_bytes()).hexdigest() == manifest['sourceHash']
print(json.dumps({'file': str(destination), 'styledBlocks': len(records), 'unmatched': len(unmatched)}), flush=True)
