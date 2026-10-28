"""Verify an exported delivery ZIP without extracting or rewriting its contents."""
import hashlib
import json
import pathlib
import sys
import zipfile


def digest(value):
    return hashlib.sha256(value).hexdigest()


def main():
    if len(sys.argv) != 3:
        raise SystemExit('Usage: verify-document-delivery.py DELIVERY_DIRECTORY ZIP_FILE')
    delivery, archive = (pathlib.Path(value).resolve() for value in sys.argv[1:])
    expected = {f'{delivery.name}/{file.relative_to(delivery).as_posix()}': digest(file.read_bytes())
                for file in delivery.rglob('*') if file.is_file()}
    assert expected, 'The delivery directory is empty.'
    with zipfile.ZipFile(archive) as package:
        entries = [item for item in package.infolist() if not item.is_dir()]
        assert len({item.filename for item in entries}) == len(entries), 'Duplicate ZIP entries.'
        actual = {item.filename.replace('\\', '/'): digest(package.read(item)) for item in entries}
    assert actual == expected, 'ZIP entries or bytes differ from the verified delivery.'
    report = {'status': 'pass', 'files': len(expected), 'zip': str(archive),
              'zipSha256': digest(archive.read_bytes()), 'allEntryBytesMatchDelivery': True}
    archive.with_name('zip-verification.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(f'VERIFY FAIL: {error}', file=sys.stderr)
        raise SystemExit(1)
