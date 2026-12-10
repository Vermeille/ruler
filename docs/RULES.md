# Rules and metrics

One tick is one month. The opening agricultural society and the selectable political scenarios use different sets of rules.

## The grain country

- Weather changes soil water. A grower can tend 0.5 ha. Land area, worker attendance and water availability determine the harvest. Each 4 km² mapxel contains 400 ha. In the opening society, rocky hills at or above 1,000 m have at most 18 ha of terraces before applying local fertility. This is a fictional terrain assumption.
- Each grower takes a share of the weighed harvest. Households keep their own grain and money. Adults share spare grain or food money with dependants of the same family archetype on their tile. A full ration is 18 kg per person per month.
- Buyers shop at the lowest offered price. Each seller tries a change of ₡0.05 per sack of 18 kg and compares its own sales margin with the previous month. The inspector reports asks in ₡/kg. Harvested grain has zero purchase cost. Purchased grain retains its average acquisition cost until it is eaten or sold.
- An unmet solvent order can reach neighboring porters. Each porter can carry 540 kg per month. A 2 km footpath initially carries up to 540 kg/month. Repeated paid shipments increase the following month's capacity. Traffic memory decays by one sixth per month. At equal delivered prices, a previously traveled link gets priority.
- Some adults switch to the livelihood paying better locally. Farming includes the value of meals drawn from the farmer's reserves after their acquisition cost. Carrying includes freight and realized resale margin. Newborns own zero cash and grain. Fed adults below fifty can have children once a year, and children can enter work at eighteen.
- A missed fraction of the ration adds the same fraction of that month's days to the group's food deficit. A fully fed month clears it. Above thirty accumulated missed days, each extra thirty days adds a full unit of mortality risk. Estates stay in the local accounts. The ration and risk schedule are gameplay assumptions.

The remaining sections describe the shared engine and political scenarios.

## Authority and causal directions

There are two authoritative mutable domains:

- **World/mapxel state**: terrain-adjacent conditions, stocks, prices, pollution, infrastructure, business health, food security, crime pressure, sports interest, public/private cash and other local/world conditions.
- **People state**: age, life stage, education, occupation, employment status, income, wealth, health, wellbeing, approval, and attitudes on population groups.

Every rule declares exactly one causal direction:

```text
mapxel → mapxel
mapxel → people
people → mapxel
people → people
```

The engine mechanically enforces the output side. A rule ending in `people` cannot emit world/resource mutations, and a rule ending in `mapxel` cannot emit population mutations. Reads are intentionally more flexible: cross-domain mechanisms may inspect both people and place context when the formula genuinely needs it.

Human aggregates on mapxels are compatibility projections, not a second social model. `employment`, `happiness`, `approval`, `children`, `seniors`, and the four occupational shares are projected from settled population groups by `population.aggregate` at the end of the tick. Causal rules should read authoritative groups or the immutable step cache instead.

At the beginning of each step the engine derives one immutable population summary cache from authoritative groups. It contains population, employment, demographics, weighted human state and occupational shares per mapxel. The same cache is read throughout the month and discarded afterward. It never refreshes mid-step.

Raw mapxel population changes are not allowed. Migration, births, and deaths operate on population groups, and population settlement updates the cached cell population consistently.

## Units and bounds

- A mapxel covers 4 km². Its sides measure 2 km.
- Cohort mass is measured in residents. Individual decisions use seeded person-scale draws. Birth and death flows can represent fractional expected counts.
- Cash stocks are measured in crowns (₡), output in crowns/month and personal earnings in crowns/person/month.
- A monthly staple basket contains 18 kg of dry-grain equivalent per resident. The stored food and posted price use this basket as the accounting denomination. Physical farms produce kg and the atlas reports kg and crowns/kg.
- Industrial stocks are metric tonnes of finished materials. The fictional exchange price is ₡0.65/t.
- The weather model measures air temperature in °C, precipitation and evapotranspiration in mm/month, and soil water and snow water equivalent in mm. One millimetre over a mapxel is 4,000 m³.
- Posted basket prices range from ₡0.4 to ₡5. Ratios of needs met, health, approval and perceived financial strain run from zero to one.

## Monthly execution

The canonical order is `PHASES` in `src/sim/types.ts`. Weather, precipitation, snowmelt, evaporation and surface runoff settle before harvest. Valuation reads the harvest. Trade and household meals precede prices and taxation. Income updates precede household budgets. Savings then enter appraisal, which precedes behaviour, domestic movement and the international border. Settled emigrants transfer their savings in the following phase. The final projection updates local social statistics.

Each rule reads the snapshot at the start of its phase. Compatible whole-cohort exposures add together before bounds are applied. A person moving or receiving a partial treatment still experiences an exposure shared by the entire source cohort. Claims for people who move, change jobs or die share the available headcount. The inspector retains concurrent recorded contributors to the same field.

## Weather and catchments

Seven rules generate a seasonal regional air mass and precipitation, partition water at freezing, melt snow, evaporate available soil water and release surplus as runoff. A 125 mm root zone and a 40 mm readily available water threshold are scenario assumptions. A one-year spin-up gives the initial terrain antecedent stores. Each catchment routes its water to the coast. Interior reaches include their upstream flow, so only outlets are summed in the national water audit.

Each `water-transfer` moves one depth on one 4 km² mapxel. Requests against a common starting store receive the same fraction of the depth they requested. Two requests for 8 mm from 10 mm of soil water receive 5 mm each. A 5 mm runoff contributes 20,000 m³ to the catchment. The monthly rain gauge supplies the precipitation phase once and retains the observed depth for later readers. Soil and snow carry over across months. Evapotranspiration and runoff accumulate during the month and start at zero each new month.

## Economy

### Farm harvest, industry and valuation

`economy.production` reads employed farmers and the worker-months those farmers can supply. In this fictional mixed staple agriculture, a healthy worker tends up to 0.5 ha. Land cover and fertility determine arable hectares. A field yields 2,100–3,500 kg/ha/year before losses. The model distributes potential harvest through twelve months and applies the local water, attendance and pollution constraints. The hectares cap prevents additional hiring from creating land.

`industry.materials` produces tonnes using manufacturing worker-months and local mineral availability. `workplace.output` values the realized harvest at its local price and adds the value of nonfarm work. Transport and handling affect the local value taken to market. `trade.external-receipts` transfers 65% of monthly output from the external account. Yield, basket mass, productivity and the external revenue share are explicit scenario assumptions.

### Neighbor trade — `economy.neighbor-trade` — mapxel → mapxel

Adjacent land cells compare food/material stocks per resident. The better-stocked cell offers goods toward equalization, limited by road quality and seller inventory. Food trades use the midpoint of local prices; materials use a fixed modeled price.

### Households — `economy.households` — people → mapxel

Residents consume up to one 18 kg basket per step-start resident. `foodSecurity` is the share of that need met. Remaining food partially spoils, materials decay through upkeep, and household/import spending transfers cash to the external account.

### Businesses — `economy.businesses` — mapxel → mapxel

Food scarcity raises a free scarcity-price signal. Posted prices move gradually toward that signal, subject to food price controls. Low food security, expensive ingredients, crime, and unviable service jobs reduce `businessHealth`.

## Government finance

### Taxation — `state.taxation` — mapxel → mapxel

Taxes are assessed on measured output. Actual collection is capped by local private cash and moves cash to the treasury.

### Financing — `state.financing` — mapxel → mapxel

Borrowing covers forecast shortfalls subject to a principal credit limit of `₡30 × population` and available external cash.

### Fiscal settlement — `state.services` — mapxel → mapxel

Interest is paid first. Services and subsidies then share remaining treasury cash through a common funding fraction. Population and occupational summaries used for reserve/subsidy calculations come from the step cache. Surplus cash above operating reserves repays principal explicitly.

## World and resident environmental effects

### Autonomous conditions — `environment.conditions` — mapxel → mapxel

This rule updates the part of local conditions caused by policy and other world state:

- health access from health spending, pollution, and food access;
- education access from education spending;
- infrastructure from infrastructure spending;
- pollution reduction from environmental spending;
- sports/cultural conditions from culture spending.

### Resident impacts — `population.environment-impact` — people → mapxel

People contribute separately through:

- resident wealth improving private health/education access;
- population/material intensity affecting infrastructure pressure;
- local and neighboring manufacturing workers creating pollution pressure;
- population density contributing pollution pressure;
- sports workers contributing sports interest.

The two rules settle in the same phase, so their deltas sum to the previous combined damped target without pretending resident effects are autonomous environment dynamics.

## People

### Employment — `population.employment` — mapxel → people

Actual adult groups gain or lose employment based on local firm demand, occupation viability, taxes, food conditions, education and adaptability. Worker-health input comes from actual population summaries rather than the mapxel health-access field.

### Experience, approval and attitudes

Nine independently inspectable rules contribute to wellbeing. They cover food access, purchasing power, employment, health, safety, housing, education, environment and culture. Each closes 10% of the gap between its own satisfaction level and the cohort’s current wellbeing, weighted by that need’s share of the resident archetype’s priorities. A hungry household can experience safe streets and still lose wellbeing. Each contribution can be traced or switched off in a comparison.

Gross earnings, access to care and learning each have their own monthly adjustment. `politics.lived-approval` reads settled wellbeing. `politics.assembly-rights` reads the right to assemble and the residents’ own civic values. Funded services reach households through the conditions they experience. A pensioner with zero taxable earnings and unchanged local conditions keeps the same approval when the statutory income tax changes. Concern for the environment, civic liberty, solidarity and traditionalism adjust through separate rules.

### Crime behavior — `population.crime` — people → mapxel

Group poverty, employment status and neighboring wealth inequality create crime pressure; policing and welfare damp it. Cached mapxel employment is not an authority.

### Aging — `population.aging` — people → people

Every group ages by `1/12` year each month.

### Life stage — `population.life-stage` — people → people

Children become adults at 18; adults become seniors at 65. Turning 18 no longer chooses an occupation from the local sector-share cache. New adults enter as unemployed with no occupation.

### Natural demographics — `population.demographics` — people → people

Yearly birth cohorts arise from reproductive adults using lived wellbeing, health, family orientation and keyed variation. Ordinary mortality depends on human age and health.

This rule does not consume food security and does not write the starvation report.

### Food-driven mortality — `population.starvation` — mapxel → people

A later `deprivation` phase converts current food insecurity into additional group mortality. It reads the current post-demographics population groups rather than the step-start cache because ordinary births/deaths have already settled.

The severe deprivation component is:

`population × 0.008 × clamp((0.7 − foodSecurity) / 0.7)²`.

### Starvation report — `environment.starvation-report` — mapxel → mapxel

This compatibility/reporting rule writes `starvationDeaths` from the same severe-deprivation formula. The actual deaths are owned by `population.starvation`.

### Migration — `population.migration` — mapxel → people

Every third month adult groups compare neighboring places through their needs and circumstances. Appeal includes employment, income, wealth, wellbeing, mobility, attachment, prices, food access, safety, services, pollution, culture and job viability. Positive moves are person-scale quantized `population-transfer` effects.

### Migration cash — `population.migration-cash` — people → mapxel

A separate companion rule transfers a proportional share of pooled local private cash along the same planned migration routes. It shares `randomNamespace: 'population.migration'` with the movement rule so both halves reproduce the same stochastic decision from the shared phase snapshot.

### Savings, memory and overseas work

`households.saving` uses take-home earnings, essential bills and household pooling to update estimated liquid savings per resident. `memory.usual-reserves` adjusts the accustomed cushion by one twelfth of the gap each month. `psychology.reserve-loss` adjusts perceived strain by one third of the relative shortfall. `wellbeing.financial-strain` applies that experience according to an archetype’s material priorities. These response times are gameplay assumptions that can be varied independently.

Adults hearing a real foreign job offer compare twelve months of extra net pay to the cost of reaching it. The model counts road kilometres, fare, savings available and community attachment. Wellbeing affects how actively a resident searches. The border records actual people leaving the country and the savings transferred from the domestic account. The local household inspector displays current and accustomed savings together.

### Entry occupation — `population.entry-occupation` — mapxel → people

Adults with no occupation choose a sector from local opportunity and archetype affinity. This includes newly adult cohorts, keeping local labor-market choice out of the natural life-stage transition.

### Retraining — `population.retraining` — mapxel → people

Every sixth month adults compare local occupational opportunities. Employed residents may switch sectors when the gain is material; unemployed residents may retrain. Sector shares are never directly edited.

### Projection — `population.aggregate` — people → mapxel

After all causal behavior/events settle, population groups are materialized into compatibility mapxel fields for UI/save consumers:

- adult employment rate;
- resident wellbeing/happiness;
- resident approval;
- child and senior shares;
- employed occupational shares.

This remains temporary compatibility plumbing. It is not a human-state authority.

## Events

### World events — `stories.events` — mapxel → mapxel

Keyed stochastic families include violent crime, sports festivals and regional drought. This rule records the event and applies world/cash consequences.

### Human event experience — `population.event-experience` — mapxel → people

A companion rule translates the exact same stochastic outcome into resident wellbeing changes. It shares `randomNamespace: 'stories.events'`. The two rules read the same phase-start state and do not require an `after` dependency. Event-linked population provenance is resolved at phase commit, so bookkeeping does not create a false data dependency between the two arrows.

## Population settlement

Population effects are generic engine primitives:

- `population-state`: continuous state change;
- `population-transition`: discrete cohort-state change;
- `population-transfer`: migration between cells;
- `population-delta`: birth or death.

All requests settle against phase-start groups. Competing requests cannot consume more than the source cohort. Partial effects split groups. Similar groups may compact after settlement. When two conceptually sequential full-group changes need each other's settled state, they belong in different phases rather than competing in one phase.

## National summaries

National social metrics are population-weighted over land cells. Population, output, food, starvation deaths, treasury, and debt are summed or reported directly as appropriate. Group income and wealth are behavioral/distributional state, not separately conserved bank accounts. The national `wealth` summary remains private cell cash per resident.

## Extending the simulation

New behavior should be a plain rule module that declares one of the four directions, reads whatever world/person context the mechanism genuinely requires, and emits effects only on its declared output side.

If a proposed rule needs both population and world mutations, split it by causal arrow rather than weakening direction validation. Split stochastic consequences may share a `randomNamespace` when they must reproduce one keyed decision.

When adding a state field, define its mechanics in the appropriate registry. When a rule needs aggregate human state at step start, use the immutable step cache rather than another persistent mapxel mirror. When it must observe people changed earlier in the same month, read current authoritative groups.

The intended extension cost remains:

- **new behavior using existing state**: one focused rule module plus tests;
- **new state**: typed state + registry definition + initialization/save migration where required;
- **no engine branch** unless the behavior introduces a genuinely new generic mechanical primitive.
