"""Manage the PPIS database identities from the operator's local checkout."""
import argparse
import json
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
from urllib.parse import urlsplit

from pymongo import MongoClient
from pymongo.errors import OperationFailure

ROOT = Path(__file__).resolve().parents[2]
PRIVATE = ROOT / '.private/ppis'
SETUP = PRIVATE / 'admin/mongo-setup.json'
APP = PRIVATE / 'credentials.json'
BACKUP = PRIVATE / 'admin/before-wo-0134/credentials.json'
ADMIN_ROLE = [{'role': 'root', 'db': 'admin'}]
APP_ROLE = [{'role': 'readWrite', 'db': 'polaris_owner'}]


def exclusive(path, data):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_BINARY', 0), 0o600), 'wb') as file:
        file.write(data)
        file.flush()
        os.fsync(file.fileno())


def private_json(value):
    return (json.dumps(value) + '\n').encode()


def prepare():
    if not SETUP.exists():
        exclusive(SETUP, private_json({'password': secrets.token_urlsafe(48)}))
    return password(SETUP.read_bytes())


def password(data):
    value = json.loads(data.decode('utf-8-sig'))['password']
    if not isinstance(value, str) or not value:
        raise ValueError('Invalid password file')
    return value


def replace(path, old, new):
    fd, tmp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as file:
            file.write(new)
            file.flush()
            os.fsync(file.fileno())
        if path.read_bytes() != old:
            raise ValueError('Application credential file changed during operation')
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)


def client(user, secret):
    registry = json.loads((ROOT / 'config/services.json').read_text(encoding='utf-8-sig'))
    row, = [item for item in registry['services'] if item['id'] == 'db-mongo']
    address = urlsplit(row['url'])
    if (address.scheme != 'mongodb' or address.hostname not in ('127.0.0.1', 'localhost', '::1')
            or address.port is None or address.username or address.password or address.query or address.fragment or address.path not in ('','/')):
        raise ValueError('Check the local db-mongo address')
    return MongoClient(host=address.hostname, port=address.port, username=user, password=secret,
                       authSource='admin', directConnection=True, serverSelectionTimeoutMS=5000)


def roles(db, user):
    users = db.command('usersInfo', user)['users']
    return users[0]['roles'] if users else None


def migrate(mode):
    original = APP.read_bytes()
    app_password = password(original)
    setup_password = password(SETUP.read_bytes())
    if setup_password == app_password:
        raise ValueError('Setup and application must have separate credentials')
    if mode == 'migrate':
        with client('qualification', app_password) as app:
            current = app.admin.command('connectionStatus')['authInfo']['authenticatedUserRoles']
            if not BACKUP.exists():
                if current != ADMIN_ROLE:
                    raise ValueError('No legacy administrator baseline to restore')
                exclusive(BACKUP, original)
            saved = BACKUP.read_bytes()
            if original not in (saved, private_json({'password': password(saved)})):
                raise ValueError('Application credential recovery file differs')
            if current == ADMIN_ROLE and roles(app.admin, 'polaris_setup') is None:
                app.admin.command('createUser', 'polaris_setup', pwd=setup_password, roles=ADMIN_ROLE)
            elif current not in (APP_ROLE, ADMIN_ROLE):
                raise ValueError('Unexpected application role')
    else:
        saved = BACKUP.read_bytes()
        if password(saved) != app_password or original not in (saved, private_json({'password': app_password})):
            raise ValueError('Application credential file changed since cutover')
    with client('polaris_setup', setup_password) as setup:
        if roles(setup.admin, 'polaris_setup') != ADMIN_ROLE:
            raise ValueError('Setup account does not have the expected role')
        existing = roles(setup.admin, 'qualification')
        if existing not in (APP_ROLE, ADMIN_ROLE):
            raise ValueError('Unexpected application role')
        wanted = APP_ROLE if mode == 'migrate' else ADMIN_ROLE
        if existing != wanted:
            setup.admin.command('updateUser', 'qualification', roles=wanted)
        with client('qualification', app_password) as app:
            if app.admin.command('connectionStatus')['authInfo']['authenticatedUserRoles'] != wanted:
                raise ValueError('Application role check failed')
            if mode == 'migrate':
                try:
                    app.admin.command('usersInfo', 1)
                except OperationFailure as error:
                    if error.code != 13:
                        raise
                else:
                    raise ValueError('Application still has administrative access')
        new = private_json({'password': app_password}) if mode == 'migrate' else saved
        if new != original:
            replace(APP, original, new)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=('prepare', 'fresh', 'migrate', 'rollback'))
    mode = parser.parse_args().mode
    if mode in ('prepare', 'fresh'):
        setup = prepare()
        if mode == 'fresh':
            subprocess.run(['docker', 'compose', '--env-file', str(PRIVATE / 'mongo.env'),
                            '-f', str(ROOT / 'platform/mongo/compose.yaml'), 'exec', '-T',
                            'mongo', 'mongosh', '--norc', '--quiet', '--file', '/initialize.js'],
                           input=private_json({'password': setup}), stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL, check=True)
    else:
        migrate(mode)
    print(f'PPIS database {mode} complete.')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        # Driver errors can echo command parameters. Never print their message or a traceback.
        code = getattr(error, 'code', None)
        raise SystemExit(f'PPIS database operation stopped ({type(error).__name__}, code {code}). Check the work-order recovery steps.')
