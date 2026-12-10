import assert from 'node:assert/strict';
import test from 'node:test';
import { clerkPrompt } from '../deploy/executive-office/server/prompts.mjs';

function matches(schema, value) {
  if (schema.anyOf) return schema.anyOf.some(option => matches(option, value));
  if (schema.enum && !schema.enum.includes(value)) return false;
  switch (schema.type) {
    case 'object': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
      return schema.required.every(key => Object.hasOwn(value, key))
        && Object.keys(value).every(key => Object.hasOwn(schema.properties, key) && matches(schema.properties[key], value[key]));
    }
    case 'array': return Array.isArray(value) && value.every(item => matches(schema.items, item));
    case 'null': return value === null;
    case 'integer': return Number.isInteger(value);
    case 'number': return Number.isFinite(value);
    default: return typeof value === schema.type;
  }
}

const writtenLaw = 'Set the income tax to 20% for three months. Make all homes free.';
const draft = {
  title: 'Temporary income tax',
  actions: [{ type: 'tax', tax: 'incomeTax', rate: 0.2, months: 3 }],
  temporary: null,
  grainPurchase: null,
  reviewAfter: null,
  question: null,
  questionKind: null,
  clauses: [
    { source: 'Set the income tax to 20% for three months.', status: 'exact', targets: [{ kind: 'action', index: 0 }], requires: [], note: null },
    { source: 'Make all homes free.', status: 'pending', targets: [], requires: [], note: 'The model cannot enact free housing.' },
  ],
};

test('Clerk output represents independent ready and pending clauses with the recovered client fields', () => {
  const prompt = clerkPrompt('draft', { draft: writtenLaw, country: {} });
  assert.ok(matches(prompt.schema, draft));
  const { clauses: omittedClauses, ...withoutReadback } = draft;
  assert.equal(omittedClauses.length, 2);
  assert.equal(matches(prompt.schema, withoutReadback), false);
  const unsupported = { ...draft, actions: [{ type: 'freeHousing' }] };
  assert.equal(matches(prompt.schema, unsupported), false);
  assert.match(prompt.instructions, /verbatim contiguous excerpt/);
  assert.equal(prompt.instructions.includes(writtenLaw), false);
});

test('the draft schema distinguishes allowances from separately signed currency issuance', () => {
  const prompt = clerkPrompt('draft', {});
  const scope = { kind: 'national' };
  const actions = [
    {
      type: 'proxyLaw', id: 'public-allowance', months: null,
      measure: {
        kind: 'residentAllowance', label: 'Public allowance', scope, population: 'all', crownsPerResident: 4, monthlyCap: 500,
        reserveCondition: null, condition: null, employmentCondition: null, beneficiary: null, incomeShare: null, screening: null,
      },
    },
    { type: 'proxyLaw', id: 'financing-ceiling', months: 4, measure: { kind: 'monetaryFinancing', label: 'Financing', scope, monthlyCap: 200 } },
  ];
  assert.ok(matches(prompt.schema, { ...draft, actions }));
  assert.equal(matches(prompt.schema, { ...draft, actions: [{ ...actions[1], measure: { ...actions[1].measure, monthlyCap: null } }] }), false);
  assert.match(prompt.instructions, /Never infer issuance/);
});

test('dispatch and press keep distinct response shapes and require evidence fields', () => {
  const body = { subject: { evidenceId: 'receipt-4' }, observations: [{ id: 'receipt-4' }] };
  const press = clerkPrompt('press', body);
  const dispatch = clerkPrompt('dispatch', body);
  const edition = { headline: 'Treasury releases its account', article: 'The published account records a payment.', meme: '', evidenceIds: ['receipt-4'] };
  assert.ok(matches(press.schema, edition));
  assert.equal(matches(dispatch.schema, edition), false);
  assert.ok(matches(dispatch.schema, { ...edition, line: '', offer: null, recordedLine: true, recordedEdition: false }));
  assert.equal(matches(press.schema, { ...edition, evidenceIds: 4 }), false);
  assert.match(press.instructions, /drawn only from the provided observations/);
  assert.throws(() => clerkPrompt('unknown', body), /Unknown Executive Office Clerk operation/);
});
