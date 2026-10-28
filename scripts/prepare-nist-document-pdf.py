import sys, json, pathlib, hashlib, collections, re, math
import pdfplumber
from pypdf import PdfReader

sys.stdout.reconfigure(encoding='utf-8')
if len(sys.argv) != 3:
    raise SystemExit('Usage: python -X utf8 scripts/prepare-nist-document-pdf.py SOURCE.pdf OUTPUT_DIRECTORY')
pdf_path = pathlib.Path(sys.argv[1]).resolve()
root = pathlib.Path(sys.argv[2]).resolve()
if (root/'generation.json').exists():
    raise SystemExit('Existing generation must not be re-extracted. Resume its evaluator or use a new output directory.')
root.mkdir(parents=True, exist_ok=True)
(root/'pages').mkdir(exist_ok=True)
(root/'sources').mkdir(exist_ok=True)
source_bytes = pdf_path.read_bytes()
source_hash = hashlib.sha256(source_bytes).hexdigest()
assert source_hash == 'fc63bcd61715d0181dd8e85998b1e6201ae3515fc6626102101cab1841e11ec6'
(root/'source.original.pdf').write_bytes(source_bytes)
reader = PdfReader(pdf_path)
outlines = []
def walk(items, depth=0):
    for item in items:
        if isinstance(item, list): walk(item, depth+1)
        else: outlines.append(dict(title=item.title, page=reader.get_destination_page_number(item)+1,
                                   top=792-float(item.get('/Top') or 792), depth=depth))
walk(reader.outline)
pages, blocks, text = [], [], ''
def key(c):
    return (c['text'], c['x0'], c['top'], c['x1'], c['bottom'], c.get('fontname'))
with pdfplumber.open(pdf_path) as pdf:
    for number, page in enumerate(pdf.pages, 1):
        words = page.extract_words(return_chars=True, expand_ligatures=False, x_tolerance=2, y_tolerance=2)
        expected = collections.Counter(key(c) for c in page.chars if not c['text'].isspace())
        actual = collections.Counter(key(c) for w in words for c in w['chars'] if not c['text'].isspace())
        assert expected == actual, ('PDF non-whitespace character extraction mismatch', number, expected-actual, actual-expected)
        rows = []
        for w in sorted(words, key=lambda w:(round(w['top']/2)*2, w['x0'])):
            row = next((r for r in reversed(rows[-4:]) if abs(r['top']-w['top'])<2.5 and r['upright']==w['upright']), None)
            if row is None:
                row = dict(top=w['top'], upright=w['upright'], words=[]); rows.append(row)
            row['words'].append(w)
        page_blocks = []
        for row in sorted(rows, key=lambda r:r['top']):
            groups = []
            for w in sorted(row['words'], key=lambda w:w['x0']):
                if not groups or w['x0']-groups[-1][-1]['x1']>18: groups.append([])
                groups[-1].append(w)
            for group in groups:
                content = ' '.join(w['text'] for w in group)
                box = [min(w['x0'] for w in group), min(w['top'] for w in group), max(w['x1'] for w in group), max(w['bottom'] for w in group)]
                page_blocks.append(dict(text=content, bbox=[round(n,2) for n in box], upright=row['upright']))
        page_start = len(text)
        for item in page_blocks:
            value = item['text']+'\n'
            blocks.append(dict(page=number, start=len(text), end=len(text)+len(value), **item))
            text += value
        visual = f'[PDF page {number}: visual evidence slot; interpret substantive non-text information from the page image, omit page furniture.]\n'
        blocks.append(dict(page=number, start=len(text), end=len(text)+len(visual), text=visual.strip(), bbox=None, visualSlot=True))
        text += visual
        image_path = root/'pages'/f'{number:04d}.jpg'
        if not image_path.exists(): page.to_image(resolution=120, antialias=True).original.convert('RGB').save(image_path, quality=78, optimize=True)
        pages.append(dict(page=number, width=float(page.width), height=float(page.height), start=page_start, end=len(text),
                          textCharacters=sum(expected.values()), image=image_path.name, imageBytes=image_path.stat().st_size,
                          rasterObjects=len(page.images), vectorObjects=len(page.curves)+len(page.rects)+len(page.lines)))
        if number%20==0: print(json.dumps(dict(phase='extract', pages=number, total=len(pdf.pages), chars=len(text))), flush=True)
        page.close()
assert len(pages)==len(reader.pages)==492
# Python offsets become UTF-16 offsets used by the TypeScript store.
utf16 = [0]
for ch in text: utf16.append(utf16[-1]+(2 if ord(ch)>0xffff else 1))
for b in blocks:
    b['start'], b['end'] = utf16[b['start']], utf16[b['end']]
for p in pages: p['start'], p['end'] = utf16[p['start']], utf16[p['end']]
boundaries = []
for outline in outlines:
    rows = [b for b in blocks if b['page']==outline['page'] and b['bbox']]
    nearest = min(rows, key=lambda b:abs(b['bbox'][1]-outline['top']))
    boundaries.append(dict(**outline, start=nearest['start'], sourceHeading=nearest['text']))
boundaries[0]['start']=0
boundaries.sort(key=lambda b:b['start'])
duplicates = {pos:[b for b in boundaries if b['start']==pos] for pos,n in collections.Counter(b['start'] for b in boundaries).items() if n>1}
if duplicates: print(json.dumps(dict(duplicateBookmarks=duplicates),ensure_ascii=False),flush=True)
for same in duplicates.values():
    assert len({(b['title'],b['page'],b['top']) for b in same})==1, 'Conflicting bookmark positions require review'
boundaries = list({b['start']:b for b in boundaries}.values())
assert len(set(b['start'] for b in boundaries))==len(boundaries), 'Duplicate bookmark positions require review'
encoded = text.encode('utf-16-le')
sections = []
for i, b in enumerate(boundaries):
    end = boundaries[i+1]['start'] if i+1<len(boundaries) else utf16[-1]
    content = encoded[b['start']*2:end*2].decode('utf-16-le')
    assert content
    filename = f'{i+1:04d}.txt'
    (root/'sources'/filename).write_text(content, encoding='utf-8', newline='')
    sections.append(dict(**b, end=end, index=i+1, filename=filename,
                         sourceHash=hashlib.sha256(content.encode('utf-8')).hexdigest()))
(root/'source.extracted.txt').write_text(text, encoding='utf-8', newline='')
manifest = dict(version=1, source=str(pdf_path), sourceHash=source_hash, sourceBytes=len(source_bytes), pages=pages, blocks=blocks,
                outlines=outlines, sections=sections, totalChars=utf16[-1], extraction='pdfplumber words+geometry, all non-whitespace glyph occurrences accounted for',
                visualSlots=492, outlinePolicy='PDF bookmark destinations; source positions are evidence partitions, not semantic completeness judgments')
(root/'source-manifest.json').write_text(json.dumps(manifest, ensure_ascii=False), encoding='utf-8')
assert hashlib.sha256(pdf_path.read_bytes()).hexdigest()==source_hash
print(json.dumps(dict(phase='prepared', pages=492, sections=len(sections), chars=utf16[-1], root=str(root))), flush=True)
