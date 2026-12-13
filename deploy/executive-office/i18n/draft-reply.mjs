// The Clerk sometimes fills optional measures while asking a question. Only
// include effects attached to operative wording. Keep the original clause text.
export function reconcileDraft(reply) {
  if (!Array.isArray(reply?.clauses) || !Array.isArray(reply.actions)) return reply;
  const referenced = new Set();
  const optional = new Set();
  for (const clause of reply.clauses) {
    if (!Array.isArray(clause?.targets)) return reply;
    if (clause.status !== 'exact' && clause.status !== 'adapted') continue;
    for (const target of clause.targets) {
      if (target?.kind === 'action') {
        if (!Number.isInteger(target.index) || target.index < 0 || target.index >= reply.actions.length) return reply;
        referenced.add(target.index);
      } else {
        optional.add(target?.kind);
      }
    }
  }
  const indices = new Map();
  const actions = reply.actions.filter((action, index) => {
    if (!referenced.has(index)) return false;
    indices.set(index, indices.size);
    return true;
  });
  const clauses = reply.clauses.map(clause => ({
    ...clause,
    targets: clause.status === 'exact' || clause.status === 'adapted'
      ? clause.targets.map(target => target.kind === 'action' ? { ...target, index: indices.get(target.index) } : target)
      : [],
  }));
  return {
    ...reply, clauses, actions,
    temporary: optional.has('temporary') ? reply.temporary : null,
    grainPurchase: optional.has('grainPurchase') ? reply.grainPurchase : null,
    reviewAfter: optional.has('reviewAfter') ? reply.reviewAfter : null,
  };
}

export function askForEffects(draft, question, french) {
  const prompt = typeof question === 'string' && question.trim() && question.length <= 500 ? question :
    french ? 'Quels effets souhaitez-vous appliquer dans la simulation ? Vous pouvez aussi examiner le texte seul pour le signer tel quel.'
      : 'Which effects should this law have in the simulation? You can also review the wording alone to sign it as written.';
  return {
    title: draft.trim().slice(0, 80), question: prompt, questionKind: 'choice',
    actions: [], temporary: null,
    clauses: [{ source: draft.trim(), status: 'pending', targets: [], requires: [], note: prompt }],
  };
}
