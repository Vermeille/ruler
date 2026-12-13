export function writtenLaw(wording) {
  return {
    title: Array.from(wording.trim().split('\n')[0]).slice(0, 48).join(''),
    recordOnly: true,
    actions: [],
    temporary: null,
    question: null,
  };
}

// A legal record may never carry executable effects, including through a save.
export function isWrittenLaw(proposal) {
  return proposal?.recordOnly === true
    && Object.keys(proposal).every(key => ['title', 'recordOnly', 'actions', 'temporary', 'question'].includes(key))
    && Array.isArray(proposal.actions) && proposal.actions.length === 0
    && proposal.temporary === null && proposal.question === null;
}
