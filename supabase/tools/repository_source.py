"""Prepare a commit-pinned source file for the Code task author's import control."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import subprocess
from urllib.parse import urlsplit


def snapshot(repo, revision, file, url, issue, license_reference):
    def git(*args):
        return subprocess.check_output(['git', '-C', str(repo), *args])
    path = PurePosixPath(file)
    if path.is_absolute() or '..' in path.parts or str(path) != file or file.startswith(':'):
        raise ValueError('Use a repository-relative source file path')
    commit = git('rev-parse', '--verify', '--end-of-options', revision + '^{commit}').decode().strip()
    address = urlsplit(url)
    if (address.scheme != 'https' or not address.hostname or address.username is not None or address.query or address.fragment
            or not address.path.strip('/') or not issue.strip() or not license_reference.strip()):
        raise ValueError('Enter the repository URL, issue and usage permission')
    tree = git('ls-tree', '-z', commit, '--', ':(literal)' + file)
    if not tree.startswith((b'100644 blob ', b'100755 blob ')):
        raise ValueError('The pinned commit must contain a regular source file')
    oid = tree.partition(b'\t')[0].split()[2].decode()
    if int(git('cat-file', '-s', oid)) > 64000:
        raise ValueError('Select a source file within the 64,000-byte worker limit')
    data = git('cat-file', 'blob', oid)
    source = data.decode('utf-8')
    if not source.strip() or '\0' in source:
        raise ValueError('Select a nonempty UTF-8 source file')
    return {'starter_code': source, 'repository': {'url': url, 'commit': commit, 'file': file,
            'issue': issue, 'license': license_reference, 'git_blob': oid,
            'source_sha256': hashlib.sha256(data).hexdigest()}}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', type=Path, required=True)
    parser.add_argument('--revision', default='HEAD')
    for key in ('file', 'url', 'issue', 'license-reference'):
        parser.add_argument('--' + key, required=True)
    args = parser.parse_args()
    print(json.dumps(snapshot(args.repo, args.revision, args.file, args.url, args.issue, args.license_reference), ensure_ascii=False))
