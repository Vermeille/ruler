# Commonwealth: Game Design and Engineering Vision

## 1. The fundamental idea

Commonwealth is a political strategy game built around a bottom-up simulation of a living society.

The player governs a country, but does not directly control its population, companies, prices, or social outcomes. Instead, the player enacts policies and laws, allocates resources, and responds to crises.

The world reacts through its own internal mechanisms.

**The defining principle is that consequences should emerge from the simulation rather than be scripted as direct responses to player actions.**

For example, subsidizing a sports industry might:

1. Make sports employment more attractive.
2. Encourage workers to leave agriculture.
3. Reduce local food production.
4. Deplete food reserves.
5. Increase food prices and reduce purchasing power.
6. Damage restaurants and other businesses.
7. Cause unemployment, discontent, and migration.
8. Eventually make agriculture attractive again, potentially restoring food production.

This chain must not be hardcoded as a "sports subsidy causes food crisis" rule. Each step should be an independent, reusable mechanism.

Depending on geography, economic conditions, policy settings, and timing, the same subsidy may produce very different outcomes.

The goal is not to simulate a plausible-looking graph. It is to create an interconnected world whose behavior can be understood in terms of actual causal mechanisms.

---

## 2. Simulation architecture

### 2.1 Two fundamental entities

The world is built from two kinds of entities.

**Mapxels:** Small geographical cells representing physical places, with terrain, natural resources, agriculture, infrastructure, businesses, pollution, housing conditions, local prices, food supplies, and so on.

**People:** A population represented by many heterogeneous archetypes and mutable population groups, rather than necessarily simulating every individual as an independent object.

People have characteristics such as age, occupation, education, income, wealth, health, values, needs, political attitudes, and preferences.

Archetypes define relatively stable individual predispositions. Population groups hold evolving circumstances. Two groups sharing an archetype can lead very different lives.

The simulation should preserve meaningful heterogeneity. Different people react differently to the same circumstances.

### 2.2 Four fundamental kinds of causal rules

This is a central architectural requirement.

Every causal rule belongs to exactly one of four categories:

| Direction | Meaning | Examples |
|---|---|---|
| Mapxel → Mapxel | How the physical and economic environment evolves | Weather affects harvests; trade moves goods; pollution spreads |
| Mapxel → People | How people experience their environment | Food scarcity harms health; job opportunities attract workers |
| People → Mapxel | How people's actions affect the world | People work, consume, commit crimes, produce goods |
| People → People | How people's internal states and social behavior evolve | Aging, births, changes in beliefs and attitudes |

Rules should have explicit direction metadata, and the engine should enforce their output domains.

A rule may inspect relevant context from both people and the world, but its mutations must respect its declared direction.

Mechanisms requiring both people and world mutations should be decomposed into separate rules.

### 2.3 Local mechanisms first, national statistics second

National values such as employment, production, poverty, political approval, inflation, and wellbeing should generally be aggregations of local phenomena.

Do not directly decrease national GDP because a tax increased.

Instead, taxes change the financial conditions of households or businesses, those agents adjust their behavior, production and consumption change, and the national economy reflects the aggregate result.

Likewise, migration must be a consequence of people comparing places and actually moving between them, not a direct change to a national migration statistic.

Derived statistics are observations of the simulation, not substitutes for it.

### 2.4 Event-oriented execution

We also explored an event-driven architecture intended to make the world highly extensible.

The conceptual model is:

- A month-start event triggers read-only snapshots and summaries.
- Time-related events trigger weather, aging, and other autonomous processes.
- Events can produce further events, such as graduation, death, production, purchase, or crime.
- People experience their circumstances, update beliefs, and act.
- Those actions cause economic and social events that other systems can react to.

Events should support freeform tags or names, allowing new rules to subscribe to existing behavior.

For example, a future rule imposing a tax on rainfall should be able to listen for relevant weather events without rewriting the weather system.

Some listeners merely observe and aggregate data; others cause state changes and emit additional events.

**Important:** The current repository implements a deterministic, phased rule engine with simultaneous settlement. Preserve its correctness guarantees. The event-oriented model is a longer-term composability direction, not permission to replace existing scheduling or settlement casually.

When introducing event-driven mechanisms, reconcile them explicitly with the four causal directions, phase snapshots, conservation, and deterministic execution.

For performance, favor compiled subscriptions, hashed event identifiers, efficient dispatch, and avoiding unnecessary work for unaffected entities.

In the open-country sandbox, the Clerk translates free-form laws into new, inspectable rules. Use a compact language of scoped arithmetic, conditional transfers, and reusable declarations with typed units, settlement timing, and provenance. Extend what a rule can read or declare when that enables many kinds of law.

The Clerk may supply plausible approximations, labeled as modeling assumptions in the signed terms. Residents, businesses, and institutions determine what each rule accomplishes as they respond to local conditions. An industry declared during play should share labor and purchasing power with existing activities, so that its prices, work and sales have consequences elsewhere. The press reports the results that settle.

Evaluate the language with different serious and absurd laws that reuse the same operations. A design example shows the kind of causal chain the sandbox should support. The test is whether a different law can generate its own chain from the same mechanisms.

### 2.5 Simulation correctness

The simulation should have the following properties:

- **Deterministic replay:** Given identical initial conditions, actions, and random seeds, results are identical.
- **Conservation:** Money, resources, and population cannot appear or disappear accidentally. Creation, destruction, births, deaths, and external flows must be explicit.
- **Atomic execution:** Invalid operations must not leave the simulation partially mutated.
- **Simultaneous settlement:** Rules evaluating the same phase read an immutable snapshot. Their proposed changes are settled together.
- **Explicit temporal semantics:** Effects that must observe previous changes occur in subsequent phases.
- **Meaningful units:** Money stocks, monetary flows, prices, quantities, durations, ratios, and rates must be dimensionally interpretable.
- **Single authority:** Human state belongs to population groups. Cached aggregate human values on mapxels are derived projections, not independent human state.
- **Read-only step cache:** Shared summaries can be computed once at the beginning of a step and used throughout it, then discarded.

Avoid duplicated state and hidden mutation pathways.

The simulation core must remain independent of the UI.

---

## 3. Emergence, nonlinear behavior, and calibration

The simulator must support complex feedback without becoming an uncontrollable chaos machine.

There are two equally undesirable extremes:

**An insensitive world:** The player makes important decisions, but nothing meaningful happens.

**An unstable world:** Small interventions routinely cause enormous oscillations between prosperity and collapse.

The objective is a world that is responsive, internally coherent, and stable under ordinary conditions, but capable of serious crises when mechanisms genuinely produce them.

### 3.1 Positive and negative feedback

The simulation needs both corrective and amplifying feedback.

Examples of corrective feedback:

- Scarcity raises prices, encouraging production.
- Unemployment reduces labor costs or encourages retraining and relocation.
- Abundant stocks reduce price pressure.

Examples of amplifying feedback:

- Unemployment raises crime.
- Crime drives away residents and businesses.
- Departing businesses further increase unemployment.
- Reduced public revenue forces spending cuts, worsening conditions.

These mechanisms can interact to create tipping points and distinct outcomes from similar starting conditions.

### 3.2 Crises need not resolve automatically

A crisis must not always return to equilibrium simply because prices or incentives eventually adjust.

A region can become trapped in a bad state.

For example, a food crisis may normally attract agricultural workers and restore supply. But if farming land is unavailable, production capacity has been destroyed, workers have emigrated, or people have lost the wealth needed to relocate and retrain, recovery may fail.

Persistent damage, path dependence, hysteresis, and multiple equilibria are desirable where justified by explicit mechanisms.

A policy reversal must not necessarily undo all its consequences.

### 3.3 Parameter discipline

Avoid arbitrary constants selected merely because the resulting curves look interesting.

Every nontrivial parameter should have:

- Explicit units or dimensional interpretation.
- A justification, empirical reference, or clearly labeled gameplay assumption.
- An understood relationship to the timescale of the simulation.
- Sensitivity tests.
- Calibration against representative scenarios.

Use damping where it represents genuine inertia, adjustment costs, or response time, not as a universal way to hide unstable mechanics.

Thresholds, nonlinearities, saturation, and phase transitions should have understandable causes.

The simulation is not required to predict the real world accurately, but its behavior should be defensible, intelligible, and consistent.

### 3.4 Behavioral testing

Tests should verify causal chains, not merely final statistics.

For each important policy or mechanic:

1. Establish controlled initial conditions.
2. Run a baseline and an intervention with the same seed.
3. Check intermediate local changes.
4. Check downstream effects.
5. Check whether national statistics correctly aggregate local outcomes.
6. Test opposite or extreme interventions.
7. Test both recovery and cases where recovery is blocked.

For example, test a food shortage with available agricultural capacity, then a comparable shortage where agricultural capacity cannot expand.

Both tests matter.

Also test long-term stability, conservation, policy reversal, interactions between policies, geographic spillovers, and robustness across seeds.

A failing behavioral expectation should prompt investigation. Do not automatically weaken the assertion or introduce a special-case rule to force the desired result.

---

## 4. Gameplay vision

**A sophisticated simulation does not automatically make a good game.**

This was our main unresolved design problem.

Watching food prices change or people migrate is not inherently exciting. A complex simulation can be fascinating technically while giving players little reason to care about its outcomes.

The game therefore needs an emotional and strategic layer above the simulation.

### 4.1 The player is a ruler, not a god

The player controls government decisions, but people, businesses, communities, and institutions act autonomously.

Available interventions include taxation, spending, subsidies, investment, regulations, and laws.

Policies should have costs, constraints, delays, competing effects, and unintended consequences.

Decisions should never amount to simply selecting the desired value of a national statistic.

A good decision should often involve a genuine sacrifice.

For example, expanding manufacturing might improve employment and public revenue while causing pollution, harming agriculture, and angering environmentally minded communities.

The player's role is to govern the resulting conflicts.

### 4.2 Make objectives central

Pure sandbox mode should remain possible, but it should not be the only way to play.

We discussed giving the player specific challenges, especially historically inspired ones.

Examples of potential scenarios:

- Take control of a late-stage Soviet-style economy and attempt to avoid collapse, shortages, and political catastrophe.
- Govern a country approaching authoritarianism and attempt to prevent democratic breakdown.
- Rescue a country experiencing hyperinflation and fiscal crisis without provoking unacceptable social damage.
- Prevent a food shortage from turning into famine and mass migration.
- Industrialize a poor country while managing pollution, regional inequality, and public finances.

Real historical scenarios are a long-term ambition, not an already implemented capability. Authentic reconstruction would require much deeper institutional models, and some examples would require warfare, diplomacy, and political factions that do not yet exist.

Start with fictional scenarios testing the same general mechanisms.

### 4.3 Core gameplay loop

The intended loop is:

**Observe → Understand → Decide → Act → Watch consequences → Adapt**

The player receives information through a living map, news, public opinion, economic reports, community reactions, and emerging events.

The player decides what to prioritize, enacts a policy, advances time, and watches the world respond.

Some consequences appear immediately. Others emerge months or years later.

New problems may arise from attempts to solve old ones.

The player must continuously reconsider priorities.

The existing 48-month political mandate provides a useful bounded timeframe. At its end, the game can evaluate what actually happened to the country and its people.

### 4.4 Stakes, competing interests, and meaningful outcomes

A successful game needs more than a single national approval score.

Different groups should care about different things.

Industrial workers, farmers, urban professionals, elderly residents, environmentalists, and struggling families may perceive the same policy very differently.

A national economic improvement might hide a regional disaster.

Political success may conflict with economic efficiency or individual welfare.

Potential gameplay stakes include:

- Social unrest and institutional breakdown.
- Economic decline or persistent unemployment.
- Famine and public-health emergencies.
- Migration and regional abandonment.
- Loss of political legitimacy.
- Environmental degradation.
- Long-term consequences that cannot easily be reversed.

The player should face competing priorities rather than a universal optimum.

Future gameplay mechanics should be judged by whether they create interesting decisions, not merely by whether they add more simulation detail.

---

## 5. Narrative: making the world feel alive

A major proposed differentiator is a **narrative layer driven by the simulation**.

Instead of communicating everything through dashboards, the game presents the unfolding consequences as news, community stories, political debate, social media, images, and other media.

For example, a decline in regional food production might appear through several perspectives:

- A newspaper reporting higher food prices.
- A farmer explaining why workers abandoned agriculture.
- A family struggling to afford groceries.
- A politician blaming the government.
- A satirical meme about the sports subsidy.
- A local business announcing closure.

These stories can transform abstract numbers into events that the player understands and cares about.

### 5.1 Simulation is the source of truth

The narrative layer must observe and interpret actual simulation state.

It must not secretly control simulation outcomes or fabricate factual events.

An eventual LLM-powered system could generate headlines, articles, fictional interviews, memes, illustrations, and other content from structured events and causal information.

Different voices may express different interpretations or biases, but the factual events they discuss must be grounded in the world state.

The simulation should remain deterministic and functional without an LLM.

The LLM is a storyteller and interface layer, not the economic engine.

### 5.2 Preserve causality

Events and outcomes should retain provenance.

The game should be able to explain that rising food prices followed lower production, which followed changes in agricultural employment, which were influenced by a subsidy.

The player should be able to investigate those relationships.

However, this information should not be forced onto the player as a giant technical dependency graph.

Narratives and visualizations should communicate what matters; detailed causal exploration should remain accessible on demand.

Where causes are uncertain or multiple, represent that uncertainty rather than inventing a single explanation.

### 5.3 The ending matters

At the end of a mandate or scenario, generate an account of the player's legacy.

Different communities should remember the administration differently.

The report should consider material outcomes, distributions, major events, long-term damage, and policy consequences, rather than just presenting a generic victory screen.

A country can become richer while some communities are devastated. The ending should reflect that complexity.

---

## 6. Visual design and player UX

The interface should be lively, geographically grounded, and entertaining to watch.

### 6.1 A living map

The map is the main representation of the country, not just a background behind statistics.

Mapxels should have readable, appealing terrain and settlement graphics: mountains, farms, forests, towns, cities, industrial areas, and infrastructure.

Use subtle animations and icons to show ongoing activity and important events, such as migration, trade, construction, fires, protests, crime, or weather.

The general view should summarize what is happening without overwhelming the player.

Use selectable layers to focus on specific subjects such as economy, population, health, environment, employment, migration, and politics.

Every visible event icon should have an understandable hover tooltip, with further details when selected.

### 6.2 Turn data into comprehension

The UI should help the player answer:

- What is happening?
- Where is it happening?
- Who is affected?
- Why is it happening?
- What has changed because of my decisions?
- What might happen next?

Do not rely entirely on dense tables or graphs.

Show geographical patterns, recognizable activities, changes over time, and individual or community perspectives.

Make feedback discoverable without making every future consequence perfectly predictable.

### 6.3 Avoid overwhelming players

A world with hundreds of interacting rules cannot present every mechanism all the time.

Use progressive disclosure.

Ordinary gameplay emphasizes stories, important changes, and decision-relevant information.

Advanced panels expose detailed economics, distributions, projections, histories, and causal chains.

A player should be able to enjoy the game without understanding its entire simulation engine.

---

## 7. Developer tooling: understanding the simulation

We discussed building a developer interface that goes far beyond inspecting raw variable values.

The goal is to **understand why the simulation behaves as it does**.

For any rule, variable, or observed outcome, developers should be able to inspect:

- Its upstream causal dependencies.
- Its downstream consequences.
- The important inputs under the *current* world conditions.
- The relative sensitivity of outputs to those inputs.
- Actual effect proposals and settled results.
- Temporal propagation across phases and months.
- Differences between baseline and counterfactual trajectories.

A static dependency graph is insufficient.

For example, migration may theoretically depend on employment, income, food security, housing, safety, and social preferences. The developer needs to know which factors dominate migration in a particular city at a particular moment.

Local perturbation analysis, sensitivity estimates, and counterfactual simulations can help.

This must be generalized to all rules and quantities, not implemented as a special-case migration debugger.

The developer workbench must inspect the real simulation engine. Instrumented execution must produce the same results as ordinary execution.

---

## 8. Code quality and performance

The project should remain comprehensible and extensible as hundreds of rules are introduced.

**Engineering requirements:**

- Keep the simulation independent of its presentation framework.
- Preserve the existing Vue 3 + TypeScript frontend unless an architectural change is justified.
- Keep rules small, explicit, composable, and organized by mechanism.
- Avoid hidden global state and duplicated authoritative values.
- Use well-defined types, units, and effect contracts.
- Prefer generic systems over scenario-specific exceptions.
- Preserve deterministic execution and reproducible debugging.
- Add behavior tests when adding mechanics.
- Profile before undertaking major performance-driven rewrites.

The longer-term event architecture should support efficient indexed dispatch and avoid repeated string matching or scanning every possible rule for every event.

Consider sparse updates, batching, caching, and compiled rule subscriptions where appropriate.

Performance matters, but it must not come at the expense of correctness or explainability.

Do not rewrite the simulation in C++ merely because we discussed that possibility. Treat language or runtime changes as separate engineering decisions requiring benchmarks.

---

## 9. Development priorities

When deciding what to build next, use the following priorities:

1. **Causal integrity.** Every outcome comes from coherent underlying mechanisms.
2. **Interesting decisions.** The player has meaningful choices, constraints, and trade-offs.
3. **Visible consequences.** Important simulation behavior is understandable through the UI and narrative.
4. **Robust calibration.** The world neither ignores interventions nor collapses absurdly under ordinary conditions.
5. **Expressiveness.** New mechanics can be added without modifying unrelated systems.
6. **Performance and maintainability.** The engine can grow without becoming incomprehensible or impractical to run.

Favor a complete, compelling gameplay scenario over adding ten shallow new simulation systems.

A particularly useful near-term target would be one fully playable crisis scenario:

- A country starts with a concrete economic or social problem.
- The player has a limited mandate and several plausible policy responses.
- Policies create different causal chains and trade-offs.
- Geography and diverse population groups materially affect the results.
- The player experiences consequences through the animated map and news.
- Good and bad outcomes are both possible, including partial success.
- A final report explains the resulting legacy.
- Automated scenarios verify the actual mechanisms.

This vertical slice should establish whether the game is genuinely engaging, not merely technically sophisticated.

---

## 10. Instructions for Codex

Treat this document as the product vision and long-term architectural direction for Commonwealth.

**Established principles** include bottom-up causality, the four rule directions, heterogeneous population groups, deterministic and conservative execution, interpretable units, behavioral tests, a geographically grounded UI, and traceable simulation outcomes.

**Ideas still requiring design and validation** include the full event-oriented runtime, historical campaigns, LLM-generated multimedia, deeper political institutions, and the precise gameplay victory and failure systems.

Before implementing any change:

1. Read the existing architecture and relevant repository documentation, especially `docs/SIMULATION.md`, `docs/RULES.md`, `docs/TESTING.md`, `docs/ACTIONS.md`, and `docs/HISTORICAL_ANALOGUES.md`.
2. Determine how the change advances the simulation or gameplay vision.
3. Identify the causal mechanisms involved.
4. Identify what the player or developer will actually observe.
5. Implement the smallest coherent solution that respects existing architectural invariants.
6. Add tests for the expected behavior and important counterexamples.
7. Avoid arbitrary tuning, scripted outcomes, duplicated state, or unnecessary abstraction.
8. Clearly distinguish implemented behavior from proposed or aspirational behavior.

When architectural details conflict with the current code, do not silently replace working systems. Explain the tension and favor incremental, testable migration.

**The ultimate ambition:**

Build a political game in which players do not simply watch numbers change. They govern a living society, encounter consequences they did not anticipate, discover how their decisions reshaped people's lives, and develop a genuine sense of responsibility for the country they have been entrusted with.

The simulation creates the consequences. The gameplay makes them meaningful. The narrative makes them human.
