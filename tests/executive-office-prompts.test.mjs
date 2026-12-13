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

test('multiple written clauses can establish the terms of a single effect', () => {
  const { schema, instructions } = clerkPrompt('draft', {});
  const clauses = ['Set income tax to 20%.', 'This change runs for three months.'].map(source => ({
    source, status: 'exact', targets: [{ kind: 'action', index: 0 }], requires: [], note: null,
  }));
  assert.ok(matches(schema, { ...draft, clauses }));
  assert.match(instructions, /Anchor every proposed measure in the draft/);
  assert.match(instructions, /Multiple clauses can target the same effect/);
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

const localProgram = {
  kind: 'ruleProgram', label: 'Umbrella repair visits', scope: { kind: 'cells', ids: [7] },
  population: 'all', industries: [], operations: [],
};
const declaration = {
  id: 'umbrella-repair', label: 'Umbrella repair', providerSector: 'services',
  baseDemand: 0.1, basePrice: 3, hoursPerVisit: 0.5,
};
const quoteChange = { op: 'mul', target: 'price', industry: 'umbrella-repair', value: 0.5 };

test('Clerk can register a private industry and express a separately timed quote adjustment', () => {
  const prompt = clerkPrompt('draft', {});
  const founding = 'Let studios in Bamfield repair umbrellas at a starting quote of 3 crowns.';
  const trial = 'For two months, halve the umbrella-repair quote in Bamfield.';
  const proposal = {
    ...draft, title: 'Umbrella repair in Bamfield',
    actions: [
      { type: 'proxyLaw', id: 'repair-register', measure: { ...localProgram, industries: [declaration] }, months: null },
      { type: 'proxyLaw', id: 'repair-trial', measure: { ...localProgram, operations: [quoteChange] }, months: 2 },
    ],
    clauses: [
      { source: founding, status: 'adapted', targets: [{ kind: 'action', index: 0 }], requires: [], note: 'Assumes 0.1 visits per resident per month and 0.5 staff hours per visit.' },
      { source: trial, status: 'exact', targets: [{ kind: 'action', index: 1 }], requires: [0], note: null },
    ],
  };
  assert.ok(matches(prompt.schema, proposal));
  const { clauses: omittedClauses, ...offer } = proposal;
  const dispatch = clerkPrompt('dispatch', {});
  assert.ok(matches(dispatch.schema, {
    line: '', offer, headline: '', article: '', meme: '', evidenceIds: [], recordedLine: true, recordedEdition: true,
  }));
  assert.match(prompt.instructions, /persists after expiry or repeal/);
  assert.match(prompt.instructions, /State each assumption and its units/);
  for (const industry of [{ ...declaration, providerSector: 'umbrellaRepair' }, { ...declaration, basePrice: 'free' }, { ...declaration, workers: 30 }]) {
    const [action] = proposal.actions;
    assert.equal(matches(prompt.schema, { ...proposal, actions: [{ ...action, measure: { ...action.measure, industries: [industry] } }] }), false);
  }
});

test('rule program schema composes observed triggers, measured transfers and cohort arithmetic', () => {
  const { schema, instructions } = clerkPrompt('draft', {});
  const transfer = {
    op: 'transfer', from: 'local', to: 'treasury', basis: 'borderExports', rate: 0.03, monthlyCap: 50,
    baseAdjustments: [{ op: 'add', value: -20 }],
  };
  const condition = { metric: 'stapleCoverage', comparison: 'below', threshold: 0.8, consecutive: 3 };
  const proposal = measure => ({ ...draft, actions: [{ type: 'proxyLaw', id: 'market-rule', measure, months: null }] });
  assert.ok(matches(schema, proposal({ ...localProgram, operations: [transfer], condition })));
  assert.ok(matches(schema, proposal({
    ...localProgram, population: { lifeStages: ['adult', 'senior'] }, operations: [
      { op: 'transfer', from: 'treasury', to: 'local', basis: 'residents', rate: 2, monthlyCap: null },
      { op: 'set', target: 'demand', industry: 'umbrella-repair', value: 0.1 },
      { op: 'mul', target: 'fertility', value: 1.1 },
    ],
  })));
  for (const operations of [
    [{ ...transfer, to: 'local' }],
    [{ ...transfer, basis: 'gdp' }],
    [{ ...transfer, rate: '3%' }],
    [{ ...transfer, baseAdjustments: null }],
    [{ ...transfer, baseAdjustments: [{ op: 'subtract', value: 20 }] }],
    [{ ...quoteChange, target: 'fertility' }],
    [{ op: 'set', target: 'demand', value: 1 }],
    [{ op: 'set', target: 'approval', value: 1 }],
  ]) {
    assert.equal(matches(schema, proposal({ ...localProgram, operations })), false);
  }
  for (const badCondition of [null, { ...condition, consecutive: null }, { ...condition, comparison: 'atMost' }]) {
    assert.equal(matches(schema, proposal({ ...localProgram, operations: [transfer], condition: badCondition })), false);
  }
  assert.match(instructions, /prior settled local readings/);
  assert.match(instructions, /limited by the source balance/);
});

test('an unresolved industry choice can ask a question without a placeholder measure', () => {
  const { schema, instructions } = clerkPrompt('draft', {});
  const source = 'Cut the quote at the umbrella shop in half.';
  assert.ok(matches(schema, {
    ...draft, title: 'Umbrella shop quote', actions: [], question: 'Which registered industry should receive the new price?', questionKind: 'choice',
    clauses: [
      { source, status: 'pending', targets: [], requires: [], note: 'The place and registered industry are unclear.' },
      { ...draft.clauses[0], status: 'pending', targets: [], note: 'The tax clause is on hold until you answer.' },
    ],
  }));
  assert.match(instructions, /In a clarification reply use actions \[\], temporary null, grainPurchase null and reviewAfter null/);
  assert.match(instructions, /Mark every operative clause pending with no targets/);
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
