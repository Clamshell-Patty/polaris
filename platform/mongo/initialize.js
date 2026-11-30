// Fresh database only. accounts.py passes the setup secret through standard input.
const c = JSON.parse(require('fs').readFileSync('/input/credentials.json', 'utf8'));
const admin = db.getSiblingDB('admin');
try { rs.status(); } catch (e) {
  if (e.code !== 94) throw e;
  rs.initiate({_id: 'polaris_test', members: [{_id: 0, host: 'mongo:27017'}]});
}
let ready = false;
for (let i = 0; i < 60; i++) {
  if (admin.runCommand({hello: 1}).isWritablePrimary) { ready = true; break; }
  sleep(1000);
}
if (!ready) throw Error('Replica set did not elect a primary');
const setupPassword = JSON.parse(require('fs').readFileSync(0, 'utf8')).password;
if (!setupPassword || !c.password || !c.search_password ||
    setupPassword === c.password || setupPassword === c.search_password || c.password === c.search_password) {
  throw Error('Use separate passwords for setup, PPIS, and search.');
}
admin.createUser({user: 'polaris_setup', pwd: setupPassword, roles: ['root']});
admin.auth('polaris_setup', setupPassword);
admin.createUser({user: 'qualification', pwd: c.password,
  roles: [{role: 'readWrite', db: 'polaris_owner'}]});
admin.createUser({user: 'search_sync', pwd: c.search_password, roles: ['searchCoordinator']});
print('Dedicated qualification users initialized');
