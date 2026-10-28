"""Archive HTML and extract explicitly selected content without losing text nodes.

Selectors belong to an evaluation fixture, never the document authoring core.
Every non-whitespace character in the selected DOM must survive extraction in
order. This establishes transport coverage, not semantic or site-wide coverage.
"""
import argparse
import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from lxml import html


def digest(value):
    return hashlib.sha256(value).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', required=True)
    parser.add_argument('--root', required=True)
    parser.add_argument('--source-url', required=True)
    parser.add_argument('--xpath', action='append', required=True)
    parser.add_argument('--encoding', default='utf-8')
    parser.add_argument('--min-chars', type=int, default=100000)
    args = parser.parse_args()
    raw = Path(args.source).read_bytes()
    tree = html.fromstring(raw.decode(args.encoding, errors='strict'))
    selected = []
    for expression in args.xpath:
        matches = tree.xpath(expression)
        if not matches:
            raise ValueError(f'Content selector matched nothing: {expression}')
        selected.extend(matches)
    if len(set(selected)) != len(selected) or any(a in b.iterancestors() for a in selected for b in selected):
        raise ValueError('Overlapping content selectors would duplicate source')
    root = Path(args.root).resolve()
    root.mkdir(parents=True, exist_ok=True)
    def immutable(name, value):
        target = root / name
        if target.exists() and target.read_bytes() != value:
            raise ValueError(f'Existing source snapshot differs: {target}')
        if not target.exists():
            target.write_bytes(value)
    immutable('source.original.html', raw)
    # Block boundaries improve reading order; inline markup never inserts or
    # removes characters. Keep all text, including annotations and addenda.
    block_tags = {'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'tr', 'br'}
    pieces = []
    def walk(node):
        if not isinstance(node.tag, str):
            return
        if node.tag.lower() in {'script', 'style'}:
            raise ValueError('Content selector includes executable/style content; narrow it explicitly')
        if node.tag.lower() in block_tags:
            pieces.append('\n')
        if node.text:
            pieces.append(node.text)
        for child in node:
            walk(child)
            if child.tail:
                pieces.append(child.tail)
        if node.tag.lower() in block_tags:
            pieces.append('\n')
    for node in selected:
        walk(node)
    lines = [re.sub(r'\s+', ' ', line).strip() for line in ''.join(pieces).splitlines()]
    text = '\n'.join(line for line in lines if line) + '\n'
    original_glyphs = re.sub(r'\s', '', ''.join(node.text_content() for node in selected))
    assert re.sub(r'\s', '', text) == original_glyphs, 'Selected DOM text was lost, duplicated or reordered'
    assert len(text) >= args.min_chars, 'Document is shorter than the requested evaluation scope'
    assert '\ufffd' not in text, 'Unicode replacement character requires source reread'
    # Do not silently discard image-only information.
    images = [image for node in selected for image in node.iter('img')]
    image_rows = [{'src': image.get('src'), 'alt': image.get('alt'),
                   'xpath': image.getroottree().getpath(image)} for image in images]
    image_inventory = {'images': image_rows, 'requiresFixtureClassification': bool(images)}
    immutable('source-images.json', json.dumps(image_inventory, ensure_ascii=False, indent=2).encode('utf-8'))
    immutable('source.extracted.txt', text.encode('utf-8'))
    paragraphs = []
    cursor = 0
    for line in text.splitlines(keepends=True):
        length = len(line.encode('utf-16-le')) // 2
        paragraphs.append({'start': cursor, 'end': cursor + length, 'text': line})
        cursor += length
    immutable('source-paragraphs.json', json.dumps(paragraphs, ensure_ascii=False).encode('utf-8'))
    report = {'sourceUrl': args.source_url, 'capturedAt': datetime.now(timezone.utc).isoformat(),
              'encoding': args.encoding, 'selectors': args.xpath, 'sourceHash': digest(raw),
              'sourceBytes': len(raw), 'canonicalHash': digest(text.encode('utf-8')),
              'sourceChars': cursor, 'paragraphs': len(paragraphs), 'selectedNonWhitespaceChars': len(original_glyphs),
              'selectedDomGlyphsPreservedInOrder': True, 'images': len(images),
              'limitation': 'DOM accounting is not proof of semantic completeness; all substantive images require evidence too.'}
    target = root / 'source-manifest.json'
    if not target.exists():
        target.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    main()
