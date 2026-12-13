import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileDraft, askForEffects } from '../deploy/executive-office/i18n/draft-reply.mjs';
import { isWrittenLaw, writtenLaw } from '../deploy/executive-office/i18n/written-law.mjs';

test('a clarification cannot carry a guessed policy into review', () => {
  const reply = { question: 'Quel montant ?', actions: [{type:'subsidy', amount:0}], clauses: [
    {source:'Aidez les agriculteurs.', status:'pending', targets:[], requires:[], note:'Précisez le montant.'},
  ] };
  const reviewed = reconcileDraft(reply);
  assert.deepEqual(reviewed.actions, []);
  assert.equal(reviewed.question, reply.question);
  assert.equal(reviewed.clauses[0].source, reply.clauses[0].source);
});

test('removing an unrequested action preserves shared clause references to the signed measure', () => {
  const tax = {type:'tax', tax:'incomeTax', rate:0.22, months:4};
  const source = { actions:[{type:'spending'}, tax], reviewAfter:3, clauses:['Set the tax.', 'For four months.'].map(source => ({
    source, status:'exact', targets:[{kind:'action',index:1}], requires:[], note:null,
  })) };
  const result = reconcileDraft(source);
  assert.deepEqual(result.actions,[tax]);
  assert.equal(result.reviewAfter,null);
  assert.deepEqual(result.clauses.map(c=>c.targets[0].index),[0,0]);
  assert.equal(source.clauses[0].targets[0].index,1);
});

test('wording-only signatures cannot carry executable measures or bypass clarification', () => {
  const proposal = writtenLaw('Chaque commune organise une foire.');
  assert.ok(isWrittenLaw(proposal));
  assert.equal(isWrittenLaw({...proposal, reviewAfter:2}),false);
  assert.equal(isWrittenLaw({...proposal, actions:[{type:'tax'}]}),false);
  assert.equal(isWrittenLaw({...proposal, question:'Quand ?'}),false);
  const review = askForEffects('Une foire chaque samedi.',null,true);
  assert.match(review.question,/Quels effets/);
  assert.deepEqual(review.actions,[]);
  assert.equal(review.clauses[0].source,'Une foire chaque samedi.');
});
