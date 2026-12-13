"""Check a local Studio toolkit ZIP. Uses Python's standard library only.

python scripts/check-forge-archive.py FILE.zip [FRESH_DIRECTORY]
The hashes verify transmission and completeness, not authorship.
"""
import hashlib
import json
import stat
import sys
from pathlib import Path, PurePosixPath
from zipfile import ZipFile


def require(ok, detail):
    if not ok:
        raise ValueError(detail)


def digest(stream):
    result = hashlib.sha256()
    for chunk in iter(lambda: stream.read(1024 * 1024), b''):
        result.update(chunk)
    return result.hexdigest()


def main():
    require(2 <= len(sys.argv) <= 3, 'Supply ZIP and optionally a new folder')
    source = Path(sys.argv[1]).resolve(strict=True)
    dest = Path(sys.argv[2]).resolve() if len(sys.argv) == 3 else None
    if dest:
        require(not dest.exists(), 'Output directory must be new')
    checkfile = source.with_name('SHA256-下载校验.txt')
    if checkfile.is_file():
        pairs = {n: value for value, n in (
            line.split('  ', 1) for line in checkfile.read_text(encoding='utf-8').splitlines()
        )}
        with source.open('rb') as handle:
            require(pairs.get(source.name) == digest(handle), 'Wrong ZIP hash')
    with ZipFile(source) as archive:
        names = archive.namelist()
        require(1 < len(names) <= 800, 'Unexpected number of files')
        require(len(names) == len(set(s.casefold() for s in names)), 'Duplicate names')
        require(sum(i.file_size for i in archive.infolist()) < 2_000_000_000, 'Size limit')
        root = names[0].split('/')[0] + '/'
        require(root.startswith('Particle Studio '), 'Unknown root')
        for item in archive.infolist():
            name = item.filename
            require(name.startswith(root) and name == str(PurePosixPath(name)), name)
            require('\\' not in name and ':' not in name and '\0' not in name, name)
            require(not any(s.rstrip(' .') != s or s.startswith(' ') or not s for s in name.split('/')), name)
            require(not item.is_dir() and not stat.S_ISLNK(item.external_attr >> 16), name)
            require(not any(s in name.casefold().split('/') for s in (
                '.git', 'node_modules', 'profile', 'connection.json', 'win-unpacked'
            )), name)
        sums = archive.read(root+'SHA256SUMS.txt').decode('utf-8').splitlines()
        expected = {root+n: value for value, n in (s.split('  ', 1) for s in sums)}
        require(len(expected) == len(sums), 'Duplicate manifest entry')
        require(set(names) == set(expected) | {root+'SHA256SUMS.txt'}, 'Incomplete manifest')
        for name, value in expected.items():
            with archive.open(name) as src:
                require(digest(src) == value, 'Hash mismatch: '+name)
        for key in ('00_开始.html', '01_验证记录.md', '02_质检.json', '03_能力核对.html',
                    'AI镜头工具包/.agents/skills/particle-studio-director/SKILL.md',
                    'AI镜头工具包/automation/mcp-server.js', 'AI镜头工具包/automation/director.js'):
            require(root+key in expected, key)
        require(sum(name.lower().endswith('.exe') for name in names) == 1, 'Executable count')
        checks = json.loads(archive.read(root+'02_质检.json'))
        projects = checks['results']
        require(checks.get('ok') and len(projects) >= 1, 'QA report missing')
        for p in projects:
            prefix = root+'示范工程/'+p['dir']+'/'
            record = json.loads(archive.read(prefix+'result.json'))
            require(record.get('ok'), prefix)
            for f in ('plan.json', 'scene.pms', 'proof.png', 'frame.png', *record['artifacts'].values()):
                require(prefix+f in expected, 'Missing project artifact '+prefix+f)
        if dest:
            # The folder is created only after every checksum and path passed.
            dest.mkdir(parents=True, exist_ok=False)
            for name in names:
                full = (dest/name).resolve()
                require(dest in full.parents, name)
                full.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(name) as src, full.open('xb') as result:
                    for chunk in iter(lambda: src.read(1024 * 1024), b''):
                        result.write(chunk)
        print(json.dumps(dict(ok=True, files=len(names), projects=len(projects), decoded=checks['decoded'])))


if __name__ == '__main__':
    main()
