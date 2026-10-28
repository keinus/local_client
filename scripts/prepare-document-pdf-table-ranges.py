"""Read original PDF table boundaries into a separate, immutable-source sidecar."""
import hashlib
import json
import pathlib
import sys

import pdfplumber

root = pathlib.Path(sys.argv[1]).resolve()
manifest = json.loads((root / 'source-manifest.json').read_text(encoding='utf-8'))
source = pathlib.Path(manifest['source'])
assert hashlib.sha256(source.read_bytes()).hexdigest() == manifest['sourceHash']
ranges = []
with pdfplumber.open(source) as document:
    for page_index, page in enumerate(document.pages, 1):
        blocks = [row for row in manifest['blocks'] if row['page'] == page_index and row.get('bbox') and row.get('upright')]
        # Pages without a drawn grid cannot provide geometric table rows.
        if len(page.edges) < 4:
            continue
        for table in page.find_tables():
            x0, y0, x1, y1 = table.bbox
            for row in table.rows:
                left, top, right, bottom = row.bbox
                # Ignore subcells inferred from wrapped text. The full-width
                # row includes the date/type/value/page relationship together.
                if abs(left - x0) > 1 or abs(right - x1) > 1:
                    continue
                selected = [block for block in blocks
                            if left <= (block['bbox'][0] + block['bbox'][2]) / 2 <= right
                            and top <= (block['bbox'][1] + block['bbox'][3]) / 2 < bottom]
                if not selected:
                    continue
                ranges.append({'page': page_index, 'start': min(block['start'] for block in selected),
                               'end': max(block['end'] for block in selected), 'bbox': list(row.bbox)})
        if page_index % 50 == 0:
            print(json.dumps({'page': page_index, 'tableRows': len(ranges)}), flush=True)
result = {'sourceHash': manifest['sourceHash'], 'basis': 'PDF drawn table grid, full-width rows',
          'ranges': sorted(ranges, key=lambda row: (row['start'], row['end']))}
destination = root / 'source-table-ranges.json'
temporary = destination.with_suffix('.tmp')
temporary.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
temporary.replace(destination)
assert hashlib.sha256(source.read_bytes()).hexdigest() == manifest['sourceHash']
print(json.dumps({'file': str(destination), 'tableRows': len(ranges)}), flush=True)
