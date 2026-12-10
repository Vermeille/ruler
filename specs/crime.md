# Crime pressure

[I] CRIME-METRIC1: the local crime value is the share of residents' safety-need contribution removed by modeled crime pressure; 0.57 removes 57% of that contribution. It is not an incident count, probability, or measured crime rate.

[I] CRIME-CALIBRATION1: the open country's target safety penalty is clamp(0.11 + 0.30×poverty + 0.24×relative-wealth-gap + 0.30×unemployment − 0.30×patrol-coverage − 0.09×funded-welfare, 0.015, 0.70). Its current value closes 12% of the remaining gap each month. Poverty averages each group's clamp((24 crowns/person − reserves) / 24 crowns/person), weighted by residents. The relative wealth gap is clamp((neighboring-land-cell average reserves − local average reserves) / 40 crowns/person). Unemployment is the share of working-age residents without work. Welfare uses its budget-funded share. Patrol coverage reaches one at two paid officer-hours per resident-month.

[I] CRIME-POVERTY1: a larger share of residents living with low household reserves raises local crime pressure.

[I] CRIME-UNEMPLOYMENT1: higher working-age unemployment raises local crime pressure.

[I] CRIME-INEQUALITY1: a place that is poorer than its neighboring land mapxels experiences additional crime pressure from nearby inequality.

[I] CRIME-POLICE1: paid patrols reduce local crime pressure in the open country. In Foundations, changes in perceived safety follow the month's completed thefts.

[I] CRIME-PATROLHOURS1: in `state.services`, one officer-hour costs ₡0.50 including ₡0.36 in local wages. The treasury's settled payroll determines the hours delivered in each place.

[I] CRIME-ATTEMPTS1: `crime.theft-attempts` uses local poverty, unemployment and relative wealth to determine theft opportunities before patrols intervene. At full pressure, the scenario assumes 20 attempts per 1,000 resident-months. A seeded draw rounds expected attempts to whole incidents.

[I] CRIME-INTERCEPT1: in `crime.local-thefts`, paid patrol coverage determines which share of attempted thefts officers can intercept. At two officer-hours per resident-month, half of attempts are within reach on average. Each interception prevents one of the recorded attempts.

[I] CRIME-OBSERVATION1: in Foundations, `crime.observed-safety` counts attempted thefts minus interceptions. Each month, the local safety penalty moves 12% toward the resulting rate per resident relative to 20 completed thefts per 1,000 resident-months, capped at one. Households experience that penalty later in the same month. With the same completed thefts and starting conditions, their safety response is identical.

[I] CRIME-WELFARE1: funded welfare spending lowers local crime pressure.

[I] CRIME-ADJUST1: observed local crime changes gradually toward the pressure created by resident circumstances and policy rather than jumping instantly to it.
