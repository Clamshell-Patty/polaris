"""Rebuild the qualified PPIS Python runtime without touching the live services."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import venv


def sha(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def verify(library, manifest):
    for row in manifest['pythonFileHashes']:
        file = library / row['file'].replace('\\', '/')
        if sha(file) != row['sha256']:
            raise ValueError('Asuna source mismatch: ' + row['file'])


def build(root, runtime, upstream, wheels=None):
    dependency = root / 'platform/asuna'
    recipe = json.loads((dependency / 'recipe.json').read_text(encoding='utf-8'))
    manifest = json.loads((dependency / 'python-files.sha256.json').read_text(encoding='utf-8'))
    if sys.version_info[:3] != tuple(recipe['pythonVersion']):
        raise ValueError('Use the exact Python version in recipe.json')
    if runtime.exists():
        raise ValueError('Runtime destination already exists; inspect it, never overwrite it')
    patch = dependency / 'native-dsh.patch'
    if sha(patch) != recipe['patchSha256']:
        raise ValueError('Asuna patch does not match the qualified recipe')
    subprocess.run(['git', '-C', str(upstream), 'cat-file', '-e', recipe['commit'] + '^{commit}'], check=True)
    archive = subprocess.check_output(['git', '-C', str(upstream), 'archive', recipe['commit'], 'src/asuna', 'LICENSE'])
    library = runtime / 'asuna'
    # Extract only the recorded source files and license, never a whole checkout.
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        for row in manifest['pythonFileHashes']:
            relative = row['file'].replace('\\', '/')
            if not relative.startswith('python/asuna/') or '..' in Path(relative).parts:
                raise ValueError('Invalid source manifest path')
            source = 'src/' + relative.removeprefix('python/')
            target = library / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(tar.extractfile(source).read())
        (library / 'LICENSE').write_bytes(tar.extractfile('LICENSE').read())
    subprocess.run(['git', '-c', 'core.autocrlf=false', '-c', 'core.eol=lf', 'apply', '--no-index', '--whitespace=nowarn', str(patch)], cwd=library, check=True)
    for relative in recipe['crlfFiles']:
        file = library / relative
        data = file.read_bytes()
        if b'\r' in data:
            raise ValueError('Patch output was expected to use LF before restoring recorded CRLF')
        file.write_bytes(data.replace(b'\n', b'\r\n'))
    verify(library, manifest)
    environment = runtime / '.venv'
    venv.EnvBuilder(with_pip=True).create(environment)
    python = environment / 'Scripts/python.exe'
    command = [str(python), '-m', 'pip', '--isolated', 'install', '--require-hashes', '--only-binary=:all:']
    command += ['--no-index', '--find-links', str(wheels)] if wheels else ['--index-url', 'https://pypi.org/simple']
    subprocess.run(command + ['-r', str(dependency / 'requirements.lock.txt')], check=True)
    subprocess.run([str(python), '-m', 'pip', 'check'], check=True)
    receipt = {'upstream': recipe['repository'], 'commit': recipe['commit'], 'sourceFiles': len(manifest['pythonFileHashes']),
               'pythonVersion': recipe['pythonVersion'], 'patchSha256': sha(patch),
               'requirementsSha256': sha(dependency / 'requirements.lock.txt')}
    (runtime / 'build.json').write_text(json.dumps(receipt, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'runtime': str(runtime), 'sourceFiles': receipt['sourceFiles'], 'sourceVerified': True}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--upstream', type=Path, required=True, help='Asuna Git checkout containing the pinned commit; worktree changes are ignored')
    parser.add_argument('--runtime', type=Path, help='New, unused runtime directory')
    parser.add_argument('--wheels', type=Path, help='Optional local directory of hash-locked wheels')
    args = parser.parse_args()
    project = Path(__file__).resolve().parents[1]
    build(project, args.runtime or project / '.private/ppis/runtime', args.upstream, args.wheels)
