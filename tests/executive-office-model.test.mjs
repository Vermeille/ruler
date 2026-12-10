import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOpenAIReply } from '../deploy/executive-office/server/model.mjs';

const apiKey = 'test-clerk-key';
const model = 'test-clerk-model';
const draft = { draft: 'Set income tax to 20%.', country: { tick: 3 } };

function completed(content) {
  return { status: 'completed', output: [{ type: 'message', content }] };
}

test('Clerk sends the submitted context with its own instructions and returns structured output', async () => {
  const signal = new AbortController().signal;
  const expected = {
    title: 'Fiscal amendment',
    actions: [{ type: 'tax', tax: 'incomeTax', rate: 0.2, months: null }],
    temporary: null,
    grainPurchase: null,
    reviewAfter: null,
    question: null,
    questionKind: null,
    clauses: [{ source: draft.draft, status: 'exact', targets: [{ kind: 'action', index: 0 }], requires: [], note: null }],
  };
  const reply = createOpenAIReply({
    apiKey,
    model,
    async fetchImpl(url, request) {
      assert.equal(url, 'https://api.openai.com/v1/responses');
      assert.equal(request.method, 'POST');
      assert.equal(request.headers.Authorization, `Bearer ${apiKey}`);
      assert.equal(request.signal, signal);
      assert.equal(request.redirect, 'error');
      const body = JSON.parse(request.body);
      assert.equal(body.model, model);
      assert.equal(body.store, false);
      assert.equal(body.max_output_tokens, 6000);
      assert.equal(body.input, JSON.stringify(draft));
      assert.ok(body.instructions.length > 0);
      assert.ok(!body.instructions.includes(draft.draft));
      assert.ok(!request.body.includes(apiKey));
      if (body.text.format.type === 'json_schema') {
        assert.equal(body.text.format.name, 'executive_office_draft');
        assert.equal(body.text.format.strict, true);
        assert.equal(body.text.format.schema.type, 'object');
      } else {
        assert.equal(body.text.format.type, 'json_object');
        assert.match(body.instructions, /JSON/);
      }
      return Response.json({
        status: 'completed',
        output: [{ type: 'reasoning', summary: [] }, ...completed([{ type: 'output_text', text: JSON.stringify(expected) }]).output],
      });
    },
  });

  assert.deepEqual(await reply('draft', draft, signal), expected);
});

test('Clerk rejects declined, unfinished, malformed, and non-object replies', async t => {
  const cases = [
    [completed([{ type: 'refusal', refusal: apiKey }]), /declined/],
    [{ status: 'incomplete', output: completed([{ type: 'output_text', text: '{}' }]).output }, /did not complete/],
    [completed([{ type: 'output_text', text: 'not JSON' }]), /valid JSON/],
    [completed([{ type: 'output_text', text: '[]' }]), /JSON object/],
  ];
  for (const [response, errorMessage] of cases) {
    await t.test(errorMessage.source, async () => {
      const reply = createOpenAIReply({ apiKey, model, fetchImpl: async () => Response.json(response) });
      await assert.rejects(reply('draft', draft), error => errorMessage.test(error.message) && !error.message.includes(apiKey));
    });
  }
});

test('Clerk does not leak API error payloads or network exceptions', async () => {
  for (const fetchImpl of [
    async () => Response.json({ error: apiKey }, { status: 401 }),
    async () => { throw new Error(apiKey); },
    async () => new Response(apiKey),
  ]) {
    const reply = createOpenAIReply({ apiKey, model, fetchImpl });
    await assert.rejects(reply('draft', draft), error => !error.message.includes(apiKey) && /model service/.test(error.message));
  }
});
