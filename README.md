# Commonwealth

Run `npm run dev` at the repository root to play Commonwealth.

Commonwealth opens on **The grain country**, a twenty-year simulation of a farming society. Watch a generation grow up on a seeded island. Settlements exchange grain through local markets, and repeated deliveries wear paths into the land. The game runs in the browser.

```sh
npm install
npm run dev
```

Open the local URL printed by Vite (normally http://localhost:5173). `npm run build` type-checks the Vue single-file components and produces a static site in `dist/`; `npm run preview` serves that build. Node 18.19+ is supported.

Choose **English** or **Français** under **⋯ → Session options → Language**. The game uses a supported browser language on the first visit and remembers your selection in that browser.

The Docker image serves the recovered **Executive Office** frontend. Build it from the repository root and start it on port 8080:

```sh
docker build -t commonwealth .
docker run --rm -p 127.0.0.1:8080:80 commonwealth
```

Open `http://localhost:8080/` to play. The original `/narrative.html` URL also works. Choose **English** or **Français** under **Menu → Language**. The language changes live and the browser remembers your choice. To continue a mandate from a different host or port, export its save and import it at the new address.

The Docker build adds localization to the recovered release and serves it at both paths. The translation catalogues live in `deploy/executive-office/i18n/`. Missing translations use the original text. The optional Cohort Explorer is unavailable.

### Connect GPT

Set `OPENAI_API_KEY` and `CLERK_ACCESS_CODE` as runtime secrets in the deployment. Generate a private code with `openssl rand -hex 24` and share it with players who may use your OpenAI API project. They enter it under **Menu → Connect GPT** and turn off **Offline drafting** if it is checked. The API key stays server-side. Sessions expire after four hours or a server restart. API usage is billed to the configured project.

The default model is `gpt-5.4-mini`. Set `OPENAI_MODEL` to override it. The game works offline without either secret. For a local GPT-enabled run, set `CLERK_ORIGIN` to the exact browser origin, such as `http://localhost:8080`. Non-local deployments use HTTPS. The default origin is `https://game.vermeille.fr`.

Run `node --test tests/executive-office-*.test.mjs` to check the Clerk, access-code flow, and Responses API contract against mocked responses.

## Playing the grain country

- Select a tile in **Field atlas**, or pick one of the fields listed in the inspector. Inspect its soil water, hectares, harvest and the grain a particular household can afford.
- Use **Next month**, **Advance a season** or **Advance a year**. Under **Grain routes**, select either end of a shipment to inspect the seller, buyer, freight paid and carrying capacity. Each load crosses one neighboring link at a time.
- Open **Inspect simulation rules** from a field. Select a rule to examine its inputs, outputs and settled effects. At the end of twenty years the harvest record totals births, hunger deaths, harvests, meals and carried grain.
- **New country** replays a seed or opens one of the other scenarios. Progress saves automatically and validated JSON saves can be exported and restored.

## Other scenarios

- Choose **The Lean Season** in **New country** for a one-year harvest mandate on `red-fennel`. The opening survey locates the damaged crop and measures the grain still in store. Follow the district’s needs, repair its market road or fund farm employment through the cabinet. The closing report identifies the town and month with the lowest ration. The four-year open country remains available in **New country**.
- Click a mapxel, drag a rectangle, or choose a region. Shift-click adds/removes cells. Eight map layers expose local differences.
- Use the cabinet to change taxes, fund seven public services, grant local or national industry subsidies, build infrastructure, or enact laws. Every policy has a cost preview.
- Advance a month or press play. Space toggles playback. Editing a policy pauses time. Look at several months of change before drawing conclusions.
- Read the Ledger, locate reported events, and inspect recorded contributing causes. The national accounts show trends and export CSV.
- At month 48, read and export the mandate report: public opinion, community voices, measured changes, dispatches, and policy-to-outcome chains.
- Progress autosaves to IndexedDB. Save & load exports/imports a validated JSON file. New country lets you choose a seed and export the previous mandate first.

Try a sports subsidy of ₡3 per worker in a region. Workers respond to relative returns, reducing local farming. Food stocks and imports initially cushion the change. Scarcity can later raise prices and hurt restaurants and shops; high prices eventually attract farmers back. This is a model interaction, not a scripted chain.

## Architecture

The browser application is a Vue 3 app built from single-file components under `src/components/`. `src/App.vue` coordinates the major views and dialogs, while `src/composables/useGame.ts` owns browser-facing simulation state such as playback, selection, autosave, map settings, and theme. The canvas map remains an imperative renderer wrapped by `MapPanel.vue`; Vue owns its lifecycle and inputs rather than rewriting canvas drawing as DOM components.

The player interface translates English messages at render time through `src/i18n/`. Add French entries to `src/i18n/fr.ts`, preserving numbered placeholders such as `{1}`. Missing translations fall back to the English message. Keep simulation values, IDs and save data independent of the display language.

The simulation itself deliberately does **not** depend on Vue. The framework-independent core lives in `src/sim/`:

| Module | Responsibility |
| --- | --- |
| `types.ts` | Mapxels, government actions, effects, rules, causal records |
| `world.ts` | Seeded country, regions, cities, land/resources, starting calibration |
| `engine.ts` | Immutable phase snapshots, simultaneous settlement, validation, atomic ticks |
| `rules.ts` + `rules/` | Stable rule registry plus economy, state, society, event, and shared rule implementations |
| `policy.ts` | Strict DSL and JSON validation, scoped policies, cost previews, atomic enactment |
| `narrative.ts` | Evidence-linked news, causal traversal, community voices and mandate reports |
| `save.ts` | Versioned serialization and structural/reference validation |
| `trace.ts` | Developer-only instrumentation of rule proposals and phase snapshots |

See [the simulation design](docs/SIMULATION.md) for units, economic assumptions, calibration, extension contracts, and limits. [The action reference](docs/ACTIONS.md) describes the future AI boundary.

## Simulation workbench

Select a land tile and choose **Inspect simulation rules**. **Recorded chains** opens the journal for that place and month. Select an event to see which earlier records contributed, then follow a later consequence. **Rule interactions** previews the next month in a copy of the country. You can also launch a standalone workbench:

```text
http://localhost:5173/?dev=1
```

Select an output to see who reads it in later phases. The dependency horizon can extend three months to cover quarterly decisions. Select a proposal to compare its requested and allocated amounts. **Compare with this rule disabled** skips one execution in a copy and runs both countries forward. It reports quantities for the selected tile or resident group. **Return to map** takes you back to your original month.

`traceStep()` is intentionally separate from the production `step()` entrypoint, and the test suite asserts that both produce exactly the same final `Game`. That equivalence test is the guardrail against a debug UI becoming its own subtly different simulation, a species of bug with a surprisingly healthy natural habitat.

## Verification

```sh
npm test                 # conservation, determinism, policy, saves, traces, full mandates, stress and long-run tests
npm run build            # Vue/TypeScript type check and production bundle
npm run calibrate        # 15 full-size runs: five policy scenarios × three seeds
npx playwright install chromium
npm run test:e2e         # player regressions plus simulation-workbench interaction coverage
```

Linux browser testing also requires Chromium's system libraries (`npx playwright install-deps chromium`). To use an existing Chromium installation, set `COMMONWEALTH_CHROME` to its executable path. These are testing requirements; the game itself runs in a normal browser.

The regression suite follows a 20-year baseline and a matched perturbation. Shorter experiments compare transport, farmer grants, taxation, wage floors and public spending under different geographic and fiscal conditions. The scenario tests record where an intervention changes the outcome and where a buffer absorbs the shock.

## Scope

The grain country represents people in local cohorts that share an age, occupation and household archetype. Each cohort owns grain and crowns. The opening economy trades a single dry-grain staple. In the selectable political sandbox, four industries share local labor and household and business cash are pooled at the mapxel. News draws on templates and the game state.
