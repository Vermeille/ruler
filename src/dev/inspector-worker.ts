import { rulesFor } from '../sim/rules';
import { traceStep, type StepTrace } from '../sim/trace';
import type { Game } from '../sim/types';
import { analyzeRule, buildDownstream, type DownstreamStage, type RuleAnalysis } from './rule-analysis';
import { analyzeRuleInfluence, analyzeRuleInputInfluence, type RuleInfluence, type RuleInputInfluence } from './rule-influence';

export type InspectorRequest =
  | { kind: 'open'; game: Game; ruleId: string; cell?: number }
  | { kind: 'consumers'; key: string; horizon: number }
  | { kind: 'producers'; key: string }
  | { kind: 'counterfactual'; cell: number; group?: number };
export type InspectorResult =
  | { kind: 'analysis'; data: RuleAnalysis }
  | { kind: 'consumers'; horizon: number; data: RuleInfluence }
  | { kind: 'producers'; data: RuleInputInfluence }
  | { kind: 'counterfactual'; cell: number; group?: number; data: DownstreamStage[] }
  | { kind: 'error'; message: string };

let game: Game, trace: StepTrace, ruleId: string;
let cell: number | undefined, analysis: RuleAnalysis | undefined;
function send(result: InspectorResult) { self.postMessage(result); }
self.onmessage = ({ data }: MessageEvent<InspectorRequest>) => {
  try {
    if (data.kind === 'open') {
      game = data.game;
      trace = traceStep(game);
      ruleId = data.ruleId;
      cell = data.cell;
    }
    const rule = rulesFor(game.model).find(candidate => candidate.id === ruleId);
    const phase = trace.phases.find(item => item.phase === rule?.phase);
    if (!phase || !rule) throw new Error('This rule has no phase in the selected month.');
    switch (data.kind) {
      case 'open': {
        analysis = analyzeRule(game, phase, ruleId, false, cell);
        if (analysis) send({ kind: 'analysis', data: analysis });
        break;
      }
      case 'consumers':
        send({ kind: 'consumers', horizon: data.horizon, data: analyzeRuleInfluence(game, phase, ruleId, data.key, trace, data.horizon, cell) });
        break;
      case 'producers':
        send({ kind: 'producers', data: analyzeRuleInputInfluence(game, phase, ruleId, data.key, trace,
          cell === undefined ? undefined : new Set(analysis?.responsivePaths[data.key])) });
        break;
      case 'counterfactual':
        send({ kind: 'counterfactual', cell: data.cell, group: data.group, data: buildDownstream(game, rule, trace, data.cell, data.group) });
        break;
    }
  } catch (error) {
    send({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
