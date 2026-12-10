import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClerkAccess } from '../deploy/executive-office/server/access.mjs';
import { createExecutiveOfficeServer } from '../deploy/executive-office/server/http.mjs';

const origin = 'https://game.vermeille.fr';
const accessCode = 'fake-private-code-for-tests-only';
const prefix = '/__commonwealth/';

function submit(path, code, headers = {}) {
  return new Request(origin + prefix + path, {
    method: 'POST',
    body: new URLSearchParams({ code }),
    headers: { Origin: origin, ...headers },
  });
}

test('only the correct access code from the game origin can create a session', async () => {
  const access = createClerkAccess({ origin, accessCode, reply() {} });
  assert.equal((await access.handle(submit('connect', accessCode, { Origin: 'https://elsewhere.test' }))).status, 403);
  const invalid = await access.handle(submit('connect', 'wrong'));
  assert.equal(invalid.status, 403);
  assert.equal(invalid.headers.has('Set-Cookie'), false);

  const success = await access.handle(submit('connect', accessCode));
  assert.equal(success.status, 303);
  const header = success.headers.get('Set-Cookie');
  for (const directive of ['; Secure', '; HttpOnly', '; SameSite=Strict', '; Path=/__commonwealth/']) {
    assert.ok(header.includes(directive), directive);
  }
  assert.equal(header.includes(accessCode), false);
  assert.equal(success.headers.get('Cache-Control'), 'no-store');

  const forged = new Headers({ Cookie: '__Secure-commonwealth-clerk=' + accessCode });
  assert.equal(access.authorize(forged), undefined);
  const cookie = header.split(';')[0];
  assert.ok(access.authorize(new Headers({ Cookie: cookie })));
  const logout = await access.handle(submit('disconnect', '', { Cookie: cookie }));
  assert.equal(logout.status, 303);
  assert.match(logout.headers.get('Set-Cookie'), /Max-Age=0/);
  assert.equal(access.authorize(new Headers({ Cookie: cookie })), undefined);
});

test('expired access cannot make API requests', async () => {
  let time = 0;
  const access = createClerkAccess({ origin, accessCode, now: () => time, reply() {} });
  const login = await access.handle(submit('connect', accessCode));
  const headers = new Headers({ Cookie: login.headers.get('Set-Cookie').split(';')[0] });
  assert.ok(access.authorize(headers));
  time += 4 * 60 * 60 * 1000;
  assert.equal(access.authorize(headers), undefined);
});

test('the HTTP server keeps the game public and gates paid model requests', async t => {
  const siteDirectory = await mkdtemp(join(tmpdir(), 'executive-office-test-'));
  await writeFile(join(siteDirectory, 'index.html'), '<title>Executive Office</title>');
  await writeFile(join(siteDirectory, 'narrative.html'), '<title>Executive Office</title>');
  const calls = [];
  const access = createClerkAccess({
    origin, accessCode,
    async reply(operation, body) {
      calls.push(operation);
      assert.equal(body.draft, 'Set the income tax to 20%.');
      return { title: 'Income tax', actions: [], clauses: [], temporary: null, question: null };
    },
  });
  const server = createExecutiveOfficeServer({ origin, siteDirectory, access });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(siteDirectory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.match(await (await fetch(base)).text(), /Executive Office/);
  assert.equal((await fetch(base + '/server/main.mjs')).status, 404);
  assert.deepEqual(await (await fetch(base + prefix + 'status')).json(), { status: 'signed-out' });
  const form = await fetch(base + prefix + 'connect?lang=fr');
  assert.match(await form.text(), /Code d’accès privé/);
  assert.ok(form.headers.get('Content-Security-Policy').includes("form-action 'self'"));

  function draft(cookie) {
    return fetch(base + prefix + 'draft', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify({ draft: 'Set the income tax to 20%.', country: { tick: 3 } }),
    });
  }
  assert.equal((await draft()).status, 401);
  assert.deepEqual(calls, []);
  const login = await fetch(base + prefix + 'connect', { method: 'POST', headers: { Origin: origin }, body: new URLSearchParams({ code: accessCode }), redirect: 'manual' });
  assert.equal(login.status, 303);
  const cookie = login.headers.get('Set-Cookie').split(';')[0];
  assert.deepEqual(await (await fetch(base + prefix + 'status', { headers: { Cookie: cookie } })).json(), { status: 'chatgpt' });
  assert.equal((await draft(cookie)).status, 200);
  assert.deepEqual(calls, ['draft']);
});
