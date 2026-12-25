# Contractor career: plan

Status 2026-12-21: **random contracts** replaced the fixed job list (see below). Steps 1–6 are built.

## Thin profits, upkeep and upgrades (2026-12-24)

This is step 6. Where the rest of this page gives other prices, pay or starting money, this replaces it. With stars gone, money was the only reward, and there was far too much of it: about $330,000 after 3 jobs, when the whole yard cost $200,000.

What the user chose:
- Raise equipment costs and add machine upgrades to reinvest in (no extra crews, no bigger office).
- Contracts still need you to own the equipment (no renting).
- Thin profits and running costs. A bad job can shrink the bank, but you can't go broke.
- About 20 to 25 jobs to own everything.

How it works (the numbers were chosen to fit that, with `npm run balance`):
- Setting up a phase costs half what it did ($20,000 in level 1), and every crew is paid $1,000 a working day. So the phases, the days and the work hours all show on the bill.
- The pay is 1.15 times the known good plan's cost, plus the client's 10 to 25%.
- Upkeep is 3% of the price of what you own, for each job handed in. The starting kit is free to keep.
- A plan that works can be handed in at a loss. The bank stops at zero.
- Starting money is $15,000. Five upgrades each make one line of the bill cheaper; no contract requires one.
- In simulated careers, a decent player owns everything after about 23 jobs, a very good one after 21, and one whose plans cost 25% too much never does.

## No stars, and wide shoulders (2026-12-22)

The user asked to drop the star system: a cheaper plan already means more money, it needs less testing of each job, and it leaves players freer. Where the rest of this page talks about stars, star limits, bonuses or reputation, this replaces it:
- A contract pays a fixed amount, and you keep what your plan does not cost. No star limits, bonuses or reputation; the board counts jobs done instead.
- The pay is twice what one known good plan costs (`PAY_FACTOR`), plus the client's 10 to 25%. Only that plan is simulated for each version, so no version is thrown out for its other plans' costs.
- A plan that costs more than the pay can't be handed in, like a failed one. (Changed on 2026-12-24.)
- Old careers keep their money, equipment, contracts and jobs done. Their stars are ignored.

The user also asked that shoulders are sometimes wide enough to shift a lane onto, depending on the contract. About one in four pipe repairs, resurfacings and rebuilds has a 15 ft outside shoulder. "Add a lane" and guardrail jobs don't: their work takes the outside shoulder.

## Random contracts (2026-12-21)

The user asked for replayability through random jobs instead of levels: no locked contracts, just ones you can or can't take, and random names. What they chose:
- You can take a contract when you own **all** its required equipment. The others still show, with what to buy.
- After a successful play you choose to hand in or keep improving. Each contract pays once, for its best play.
- After each hand-in its contract is replaced and one or two untaken ones expire. Taken ones never do.

How it works:
- `src/levels/careerLevels.ts` builds a level from a kind of job and its numbers; `src/levels/variants.json` holds about 24 versions of each kind with their star limits and required kit; `scripts/makeJobs.ts` writes it by simulating the reference plans. It is done ahead of time because each plan takes seconds to simulate.
- One rule sets every version's limits: 3 stars at the best plan + 8% (at least 3% under the next plan), 2 stars at the next plan + 6%, 1 star at the one after + 5%, and always under the "bad" plan. Where even the next plan costs nearly as much as the bad one, 2 stars sits halfway between best and bad. Versions where the best plan isn't at least 7% cheaper than the next, or the bad one isn't at least 60% dearer, are thrown out.
- `src/core/career/contracts.ts` has the board rules; `src/levels/names.ts` the names.
- Starting money is $25,000 (was $70,000), since easy jobs can now be taken again and again. What you start with can't be sold, so there is always a pipe repair to take.
- Reputation is a running total of stars and gates nothing.
- Old careers keep their money, equipment and stars.

The rest of this page is the plan as it was before random contracts. The parts about unlocking, replay pay and "recommended" equipment no longer apply.

## Before random contracts

As of 2026-12-20, steps 1–5 built: kit model, career save and money rules, job board / contract / yard screens, editor limits, and the five jobs. Step 6 (balance and a playthrough) is next; the no-dead-end test is already in `tests/career.test.ts`.

Step 5 as built (`src/levels/careerLevels.ts`, reference plans in `tests/fixtures/jobPlans.ts`, star checks in `tests/jobs.test.ts`):

| Job | Unlock | Road and traffic | Stars ($k: 1 / 2 / 3) | 3-star plan | Recommended kit |
|---|---|---|---|---|---|
| Pipe repair | 0 | level 1, 1000 veh/h, setup $10k a phase | 50 / 32 / 28 | two phases behind cone tapers ~$27k (no cones ~$30k, 2 stars) | 34 cones |
| Resurface at night | 1 | 2100 veh/h, outside lanes over the whole project | 130 / 110 / 62 | one night phase ~$55k (by day ~$155k, no stars) | 368 cones, light towers |
| Add a lane | 3 | level 1 | 275 / 241.5 / 200 | two-phase lane shift ~$194k | 600 cones, light towers, line truck |
| Tight squeeze | 5 | 1900 veh/h, nights at 65% of rush hour, 0.6 m outside shoulder; inside lanes rebuilt over 800 m | 280 / 195 / 150 | lanes shifted 4.4 m out onto temporary paving ~$138k (night closure ~$180k, 2 stars) | 172 cones, paving machine, line truck |
| Workers at risk | 7 | 70 mph, 1800 veh/h, nights at 40%; guardrail work 1 m off the outside lane for 20 days; exposure $5 per vehicle-km, barrier $8/ft | 135 / 95 / 71.5 | barrier on the shoulder ~$66k (night closure ~$73k, 2 stars) | 94 barrier sections |

Decided after step 5 (user, 2026-12-20): the sign rule stays as it is. Signs and arrow boards only help closures with no cone taper in front, so no job needs an arrow board; it stays in the yard as an optional purchase, and job 5 teaches barrier alone.

Decisions made while building steps 1–4:
- A plan that works but earns 0 stars is not paid (like a failed play), since it costs more than the 1-star limit.
- Playing the exact plan already paid for pays nothing, so "Watch again" can't collect the replay pay over and over.
- A job's recommended kit is stored in `src/levels/jobs.ts` and a test checks it equals `kitNeeded` of the 3-star reference plan (the reference plans stay with the tests, so the game does not ship its answers).
- Career plans autosave apart from free play plans (`career-plan:<job>`).
- At the user's request, the game opens on a start screen that picks Career or Free play; the job board is `?career=1` and no longer has a Free play card.
- Starting money is $70,000 for now (it was set to cover "Add a lane"'s kit when that was the only job). Pipe repair needs only the starting kit, and the no-dead-end test passes even from $0, so step 6 can lower it.

## What the user asked for
- A contractor career on top of the puzzle levels: take jobs, earn money, buy machinery and signs.
- **Equipment is required**: you can only use what you own. Owning the right kit is part of getting 3 stars.
- The **contract screen** lists a recommended amount of each item. Each line is **green** if you own enough and **red** if you don't.

## The loop
1. Pick a job on the **job board**. Open its **contract screen**: brief, pay, star targets, recommended kit (green/red).
2. Take the job (allowed even with red lines; the screen warns that 3 stars will be hard or impossible).
3. Plan it in the editor with the kit you own. Play.
4. Get paid: **pay − plan cost + star bonus** goes into your bank. A failed play earns and costs nothing; just try again.
5. Buy kit in the **yard/shop**, then take the next job.

Framing for the cost: the contract charges you for delay to drivers (real highway agencies do this; it is called "lane rental"), for safety events, and for set-up and take-down labour. So the job score that exists today stays exactly as it is. Equipment purchases are a separate, career-level expense from the bank. That means **no star recalibration of level 1** is needed.

## Equipment (counted, not unlimited)

| Item | Unit | How a plan uses it | Starting kit | Rough price |
|---|---|---|---|---|
| Cones | each | one per 10 m of cone line | 150 | $25 |
| Drums | each | one per 10 m of drum line | 0 | $60 |
| Concrete barrier | 6 m section | one per 6 m of barrier line | 0 | $600 |
| Road work ahead sign | each | one per sign | 2 | $400 |
| Reduced speed sign | each | one per sign | 0 | $300 |
| Arrow board | each | one per board | 0 | $8,000 |
| Light towers | set | needed for night shift and round the clock | no | $15,000 |
| Paving machine | machine | needed for the Pave tool and "Pave under" | no | $60,000 |
| Line painting truck | truck | needed to shift lanes (temporary lines) | no | $40,000 |

Prices are first guesses, to be balanced in step 6.

**How much a plan needs** = the most it uses in any one phase (phases happen one after another, so gear moves on from phase to phase). A function `kitNeeded(level, plan)` returns this per item. Machines are yes/no: needed if any phase uses what they unlock.

**Selling back** at 50% of the price, so a wrong purchase is never a dead end.

## Editor rules in career mode
- Placing beyond what you own is still allowed (so you can sketch), but the item's count turns red: "Drums 46 / 40". This works like an unbuildable lane shift does today: it shows red and **Play is refused** while any count is over.
- A count bar in the options bar of the Cones and Signs tools, and a kit summary in the Phases tab.
- Without light towers, the night and round-the-clock work hours are greyed out, with a tooltip saying what to buy. The same goes for the Pave tool without the paving machine, and for lane dragging without the line truck.
- **Free play** (today's game, opened from the job board) keeps everything unlocked and unlimited.

## Money rules
- **Pay** per job is set at the 1-star cost plus a margin, so any passing plan makes a profit. The bank never goes below zero.
- **Star bonus**: for example +10% of pay for 2 stars and +25% for 3 stars, paid the first time each star level is reached.
- **Replays** pay 25% of the profit, so a player who is short of money can always earn more on old jobs without making grinding the best strategy.
- **Reputation** = total stars. Jobs unlock at star totals (for example, job 3 needs 3 stars).

## Recommended kit is computed, never typed in
Each job has a 3-star reference plan (as level 1 already does). The contract screen's recommended kit is `kitNeeded` of that plan. So the recommendation is always honest: a known 3-star plan uses exactly that.

**No-dead-end test**: for each job in order, the starting money plus the pay from 2-star plays of all earlier jobs must cover its recommended kit. This runs with the other tests, so balance changes can't quietly break the career.

## First jobs (all on today's straight highway, so no new road geometry)
Each teaches one idea and needs one new purchase:
1. **Pipe repair**: only the drainage pipes, light traffic. Starting kit only: cones and warning signs.
2. **Resurface at night**: tie-ins only, on a busy road where day closures fail or cost a fortune. Teaches night work, so you buy **light towers**.
3. **Add a lane**: today's level 1. The 3-star plan shifts lanes, so you buy the **line truck**.
4. **Tight squeeze**: no room for a closure. Shift traffic onto temporary paving, so you buy the **paving machine**.
5. **Workers at risk**: high speed and work right beside traffic. You buy **barrier**. (The arrow board was planned here too; the sign rule was kept, so no job needs one.)

Each job is a `Level` variant (different work items, traffic and brief) plus reference plans and star targets.

## Build order
1. **Kit model**: equipment list and prices, `kitNeeded(level, plan)`, unit counting (cone line length to cones, etc.). Tests.
2. **Career save**: bank, owned kit, per-job progress (stars, best cost, paid star bonuses), stored in browser storage like the plan autosave. Payout and sell-back rules as pure functions. Tests.
3. **Screens**: job board (the new start page), contract screen with green/red recommended kit, yard/shop (buy and sell). Phone view too.
4. **Editor limits**: count bars, red counts, Play refused when over, locked shifts, Pave tool and lane dragging. Free play unchanged. Editor tests.
5. **Jobs 1, 2, 4, 5**: level variants, reference plans, star targets (`npm run score`), recommended kit derived from them.
6. **Balance**: prices, pay and bonuses; the no-dead-end test; a playthrough.

Each step is usable on its own. After steps 1 to 4 the career works with level 1 as its only job.

## Open choices (defaults above, easy to change)
- Replay pay (25% of profit), sell-back (50%), star bonus sizes.
- Whether to add crews later (owning a second crew lets two stretches of the same work go at once). Left out of the first version.
