"""Build the offline win-x64 runtime using a pinned CPython archive and wheel records."""
import base64
import hashlib
import json
import sys
import urllib.request
from importlib.metadata import distributions
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parents[1]
resources = root / 'resources/computer-use'
python = '3.13.17'
archive = root / 'output' / f'python-{python}-embed-amd64.zip'
python_digest = '9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38'
package = root / 'dist/PersonalArchive-ComputerUse-0.8.5-win-x64.zip'
requirements = (resources / 'requirements.txt').read_text().splitlines()
installed = {d.name.lower(): d for d in distributions()}
if sys.version_info[:2] != (3, 13) or sys.platform != 'win32' or sys.maxsize <= 2**32:
    raise SystemExit('Use a Windows x64 Python 3.13 environment')
archive.parent.mkdir(exist_ok=True)
package.parent.mkdir(exist_ok=True)
if not archive.exists():
    urllib.request.urlretrieve(f'https://www.python.org/ftp/python/{python}/{archive.name}', archive)
if hashlib.sha256(archive.read_bytes()).hexdigest() != python_digest:
    raise SystemExit('Embedded Python SHA-256 mismatch')

hashes = {}


def add(name, content):
    if name in hashes:
        raise ValueError(f'Duplicate file {name}')
    hashes[name] = hashlib.sha256(content).hexdigest()
    out.writestr(ZipInfo(name), content, compress_type=ZIP_DEFLATED, compresslevel=6)


with ZipFile(package.with_suffix('.tmp'), 'w') as out, ZipFile(archive) as runtime:
    for name in sorted(runtime.namelist()):
        if name != 'python313._pth':
            add(name, runtime.read(name))
    add('python313._pth', b'python313.zip\n.\nLib/site-packages\nimport site\n')
    licenses = {}
    for requirement in requirements:
        name, version = requirement.lower().split('==')
        dist = installed.get(name)
        if not dist or dist.version != version:
            raise SystemExit(f'Install {requirement} from resources/computer-use/requirements.txt')
        licenses[name] = []
        for entry in sorted(dist.files, key=str):
            if entry.parts[0] == '..' or entry.suffix == '.pyc' or entry.name in ('INSTALLER', 'REQUESTED', 'RECORD'):
                continue
            data = dist.locate_file(entry).read_bytes()
            digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).decode().rstrip('=')
            if not entry.hash or entry.hash.mode != 'sha256' or entry.hash.value != digest:
                raise ValueError(f'Wheel content changed: {entry}')
            file = 'Lib/site-packages/' + entry.as_posix()
            if entry.name.lower().startswith(('license', 'licence', 'copying')):
                licenses[name].append(file)
            add(file, data)
    licenses['fastmcp-slim'] = licenses['fastmcp']
    if not all(licenses.values()):
        raise ValueError([name for name, files in licenses.items() if not files])
    add('licenses.json', json.dumps(licenses, indent=2).encode())
    info = {'version': '0.8.5', 'python': python, 'arch': 'x64', 'file': package.name}
    add('runtime.json', json.dumps({**info, 'requirements': requirements, 'files': hashes}).encode())

digest = hashlib.sha256(package.with_suffix('.tmp').read_bytes()).hexdigest()
catalog = {**info, 'sha256': digest, 'manifest': hashes['runtime.json']}
pin = resources / 'runtime.json'
if pin.exists() and json.loads(pin.read_text()) != catalog:
    raise SystemExit(f'Package does not match {pin}. Review before changing the pinned hashes.')
if not pin.exists():
    pin.write_text(json.dumps(catalog, indent=2) + '\n', encoding='utf8')
package.with_suffix('.tmp').replace(package)
package.with_suffix('.zip.sha256').write_text(f'{digest}  {package.name}\n', encoding='ascii')
print(package, digest)
