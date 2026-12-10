import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClerkBridge } from '../deploy/executive-office/server/clerk.mjs';

const origin = 'https://game.vermeille.fr';
const clerk = operation => `${origin}/__commonwealth/${operation}`;
const draft = { draft: 'Set income tax to 20%.', country: { tick: 3 } };

function post(operation, body, headers = {}) {
  return new Request(clerk(operation), {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

test('the offline deployment reports unavailable and accepts no model requests', async () => {
  const bridge = createClerkBridge();
  assert.equal(await bridge(new Request(origin)), undefined);
  const status = await bridge(new Request(clerk('status')));
  assert.deepEqual(await status.json(), { status: 'unavailable' });
  assert.equal(status.headers.get('Cache-Control'), 'no-store');
  assert.equal((await bridge(post('draft', draft))).status, 503);
});

test('Clerk requests use the session for the calling player and no shared default', async () => {
  const calls = [];
  const bridge = createClerkBridge({
    origin,
    async authorize(headers) {
      const player = headers.get('Cookie');
      if (player !== 'session=alice' && player !== 'session=bob') return undefined;
      return {
        async reply(operation, body, signal) {
          calls.push({ player, operation, body });
          assert.equal(signal.aborted, false);
          return { title: 'Fiscal amendment', proposal: [] };
        },
      };
    },
  });
  const status = await bridge(new Request(clerk('status')));
  assert.deepEqual(await status.json(), { status: 'signed-out' });
  assert.equal((await bridge(post('draft', draft))).status, 401);
  assert.equal((await bridge(post('draft', draft, { Origin: 'https://elsewhere.test', Cookie: 'session=alice' }))).status, 403);

  for (const player of ['alice', 'bob']) {
    const headers = { Cookie: `session=${player}` };
    const signedIn = await bridge(new Request(clerk('status'), { headers }));
    assert.deepEqual(await signedIn.json(), { status: 'chatgpt' });
    const response = await bridge(post('draft', draft, headers));
    assert.deepEqual(await response.json(), { title: 'Fiscal amendment', proposal: [] });
  }
  assert.deepEqual(calls, ['alice', 'bob'].map(player => ({ player: `session=${player}`, operation: 'draft', body: draft })));
});

test('the bridge rejects invalid requests before calling the model', async () => {
  let calls = 0;
  const bridge = createClerkBridge({ origin, authorize: async () => ({ reply: async () => { calls += 1; } }) });
  assert.equal((await bridge(new Request(clerk('draft')))).status, 405);
  assert.equal((await bridge(post('unknown', draft))).status, 404);
  assert.equal((await bridge(post('dispatch', { country: {} }))).status, 400);
  assert.equal((await bridge(post('draft', draft, { 'Content-Type': 'text/plain' }))).status, 415);
  assert.equal((await bridge(post('draft', { ...draft, country: { text: 'é'.repeat(35_000) } }))).status, 413);
  assert.equal(calls, 0);
});

test('hearings and press requests forward the recorded evidence to the authorized session', async () => {
  const observation = { id: 'tax-3', title: 'The April accounts', tick: 3 };
  const subject = { title: observation.title, date: 'Apr 2032', evidenceId: observation.id };
  const cases = [
    ['dispatch', { subject, observations: [observation], country: { tick: 3 }, question: 'What did the Treasury collect?' }],
    ['press', { subject, observations: [observation], earlierCoverage: [] }],
  ];
  const bridge = createClerkBridge({
    origin,
    authorize: async () => ({
      async reply(operation, body) {
        assert.deepEqual(body, cases.find(([type]) => type === operation)[1]);
        return { evidenceIds: [observation.id] };
      },
    }),
  });
  for (const [operation, body] of cases) {
    const response = await bridge(post(operation, body));
    assert.deepEqual(await response.json(), { evidenceIds: [observation.id] });
  }
});
