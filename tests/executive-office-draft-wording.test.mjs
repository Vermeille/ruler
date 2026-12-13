import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

async function loadDraftValidators(context) {
  const site = await mkdtemp(join(tmpdir(), 'commonwealth-draft-wording-'));
  context.after(() => rm(site, { recursive: true, force: true }));
  const argv = process.argv;
  process.argv = [process.execPath, join(root, 'scripts/localize-executive-office.mjs'), join(root, 'deploy/executive-office'), site];
  try {
    await import('../scripts/localize-executive-office.mjs');
  } finally {
    process.argv = argv;
  }
  const html = await readFile(join(site, 'narrative.html'), 'utf8');
  const [, entry] = html.match(/src="\/(assets\/narrative-[\w-]+\.js)"/u);
  const source = await readFile(join(site, entry), 'utf8');
  const mount = ',$ue=new URLSearchParams(window.location.search).has("dev");';
  const mountOffset = source.lastIndexOf(mount);
  assert.ok(mountOffset > 0, 'The recovered browser entry still mounts the app at this point');
  const instrumented = join(site, 'assets', 'draft-validators.mjs');
  await writeFile(join(site, 'package.json'), '{"type":"module"}');
  await writeFile(instrumented, `${source.slice(0, mountOffset)};export { ST, l0, nS, cp, AZ };`);
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  if (!navigator) Object.defineProperty(globalThis, 'navigator', { value: { languages: ['en'] }, configurable: true });
  globalThis.document = {
    title: 'Commonwealth',
    documentElement: {},
    createElement: () => ({ relList: { supports: () => true } }),
  };
  try {
    return await import(pathToFileURL(instrumented));
  } finally {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
    if (!navigator) delete globalThis.navigator;
  }
}

function exactClause(source) {
  return { source, status: 'exact', targets: [{ kind: 'action', index: 0 }], requires: [], note: null };
}

test('Executive Office uses the written French tax, rate, term, and settled trigger', async context => {
  const { ST, l0, nS, cp, AZ } = await loadDraftValidators(context);
  const country = nS();
  const original = 'Déclarons dimanche la journée des cerfs-volants.';
  const proposal = { title: 'Journée des cerfs-volants', actions: [], question: null, temporary: null, recordOnly: true };
  const reviewed = cp(country, proposal);
  assert.match(reviewed.terms[0], /no simulation effects/u);
  const signed = AZ(country, original, proposal);
  assert.deepEqual(signed.game.model.policy, country.game.model.policy);
  assert.equal(signed.laws.at(-1).original, original);
  const game = { model: { tick: 0, mandate: 48, cells: [], regions: [], policy: { incomeTax: 0.2, businessTax: 0.15 } } };
  function verify(draft, action, clauses = [exactClause(draft)]) {
    const proposal = ST(game, { title: 'Projet de loi', question: null, temporary: null, actions: [action], clauses });
    l0(game, draft, proposal);
    assert.deepEqual(proposal.clauses.map(clause => clause.source), clauses.map(clause => clause.source));
  }

  const fixed = 'Fixez le taux national de l’impôt sur le revenu à 22,5 % pendant 6 mois.';
  const timed = { type: 'tax', tax: 'incomeTax', rate: 0.225, months: 6 };
  verify(fixed, timed);
  verify('Set the national income tax rate to 22.5% for 6 months.', timed);
  assert.throws(() => verify(fixed, { ...timed, tax: 'businessTax' }), /use the tax rate written/iu);
  assert.throws(() => verify(fixed, { ...timed, rate: 0.25 }), /use the tax rate written/iu);
  assert.throws(() => verify(fixed, { ...timed, months: 7 }), /preserve the written duration/iu);
  assert.throws(() => verify(fixed.replace('6 mois', '6 semaines'), timed), /preserve the written duration/iu);
  const reversion = fixed.replace(/\.$/u, ', puis rétablissez le taux précédent.');
  verify(reversion, timed);
  verify(reversion.replace('le taux précédent', 'le taux à 20 %'), timed);
  assert.throws(() => verify(reversion.replace('le taux précédent', 'le taux à 25 %'), timed), /signed schedule would resume at 20%/iu);

  const conditional = 'Si plus de 12,5 % des adultes en âge de travailler étaient sans emploi lors du dernier mois arrêté, appliquez un taux national de 17,5 % à l’impôt sur les entreprises.';
  const indicative = 'Lorsque plus de 12,5 % des adultes en âge de travailler étaient sans emploi lors du dernier mois arrêté, le taux national de l’impôt sur les entreprises est fixé à 17,5 %.';
  const pending = 'Créez des foires hebdomadaires.';
  const automatic = { type: 'conditionalTax', tax: 'businessTax', rule: { comparison: 'above', threshold: 0.125, rate: 0.175 } };
  verify(conditional, automatic);
  verify(indicative, automatic);
  verify(`${conditional}\n${pending}`, automatic, [
    exactClause(conditional),
    { source: pending, status: 'pending', targets: [], requires: [], note: 'Calendrier indisponible.' },
  ]);
  assert.throws(() => verify(conditional, { ...automatic, tax: 'incomeTax' }), /tax or taxes named/iu);
  for (const change of [{ threshold: 0.12 }, { comparison: 'below' }, { rate: 0.18 }]) {
    assert.throws(() => verify(conditional, { ...automatic, rule: { ...automatic.rule, ...change } }), /threshold and direction/iu);
  }
  assert.throws(() => verify(conditional.replace('lors du dernier mois arrêté', 'actuellement'), automatic), /preceding settled national employment condition/iu);
  assert.throws(() => verify(conditional, { type: 'tax', tax: 'businessTax', rate: 0.175 }), /explicit employment condition/iu);
});
