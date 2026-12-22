# RoadPhaser

A 2D top-down puzzle game about phasing road construction and managing traffic around it.
You plan the work and the traffic control; simulated traffic shows you how it went.

## Running it

```
npm install
npm run dev        # start screen: http://localhost:5173/   job board: /?career=1   free play: /?free=1   sandbox: /sandbox.html
npm test           # geometry, plan model and editing, editor tools, lane network, traffic calibration
npm run sim        # headless runs of every sandbox scenario
npm run sim -- closure-cones --eb 2600 --seed 3
npm run inspect -- crossover --t 400
npm run score      # score the reference plans exactly as the Play button does
npm run score -- my-plan.json   # ...or a plan saved from the game
npm run score -- --job pipes-05   # a career job's reference plans (add a file name for your own plan of that job)
npm run make-jobs  # re-price the versions career contracts are drawn from (see Contractor career)
npm run build      # type-checks (including a DOM-free check of src/core) and builds to dist/
```

Requires Node 18 or newer (Vite 6). Vite 7 and the latest Vitest need Node 20+.

## Contractor career

The game opens on a **start screen** (`/`) where you pick **Career** (start or continue) or **Free play**, with a link
to the traffic sandbox. The career design is in `docs/career-plan.md`; steps 1–5 and random contracts are built.

Contracts are random and none is ever locked: you can take any contract you own the equipment for. There are five
kinds of work, each with many versions (`src/levels/variants.json`), and every contract dresses its version up with a
random road ("Interstate 47"), town and pay (`src/levels/names.ts`):

| Kind | What varies | What it teaches | Equipment |
|---|---|---|---|
| `pipes`: Pipe repair | where, one or two pipes, one or both sides, traffic, speed, set-up price | phases and cone tapers on a quiet road | cones (the starting kit is enough) |
| `resurface`: Resurfacing | length, inside or outside lane, one or both sides, traffic, speed | a day closure on a busy road queues for miles; nights are empty | light towers, cones |
| `widen`: Add a lane | length, with or without a drainage pipe, traffic, speed | shift lanes instead of closing them | line painting truck, cones |
| `squeeze`: Rebuild inside lanes | length, traffic, how busy nights are, speed | busy day and night, no shoulder: make room with temporary paving | paving machine, line truck, cones |
| `guardrail`: Replace guardrail | length, one or both sides, traffic, speed, work rate | fast traffic beside the workers; the contract charges for exposure | concrete barrier |

Each version is level 1's straight highway with its own work, traffic and prices (`src/levels/careerLevels.ts`). Its
star limits and required equipment come from simulating the kind's reference plans on it (`tests/fixtures/jobPlans.ts`):

```
npm run make-jobs                  # re-price every version, and top up to 24 of each kind
npm run make-jobs -- --check       # say what would change, without writing (about 10 minutes)
npm run make-jobs -- --kind pipes  # just one kind
```

Run it after changing how traffic behaves or what things cost. Versions keep their settings and ids; only the prices
move. `tests/stars/` re-simulates two versions of each kind, and `tests/contracts.test.ts` checks all of them quickly.

- **Job board** (`/?career=1`): your bank balance and reputation (the stars of every contract handed in), five random
  contracts, the yard, "← Menu" back to the start screen, and "Start a new career". Each card says whether you can take
  it, or what is missing and what that costs. There is always at least one you can take, and at most two of a kind.
- **Contract screen** (`/?contract=<id>`, from the board): the brief, the pay, the three star limits with their
  bonuses, and the required equipment, each line green if you own enough and red if you don't. "Take the job" works
  once every line is green. A contract you have taken stays on the board until you hand it in.
- **Yard** (`/?yard=1`): buy equipment (never into debt; one of each machine) and sell it back for half price. What
  you started with can't be sold, so a career can't get stuck.
- **In a career job** (`/?job=<id>`, once taken) you can only use what you own. A plan needs, of each item, the most any one
  phase with work uses (cones and drums: one per 10 m of line; barrier: one 6 m section per 6 m; signs and arrow boards
  by count). The Cones and Signs options bars show "This phase: Cones 324 / 150", red when over; the Phases tab lists
  what the whole plan needs. You can sketch with more than you own, but Play is refused until you own it. Night and
  round-the-clock work need light towers, the Lanes tool needs the line painting truck, and the Pave tool and
  "Pave under" need the paving machine; without them they are greyed out and say what to buy.
- **Getting paid**: play as often as you like; the contract remembers your best play. **Hand in** (on the results card,
  and in the Phases tab) pays for that one: the pay (the 1-star cost limit plus 10 to 25%, depending on the client)
  minus the plan's total cost, plus a bonus for stars (+10% of pay at 2 stars, another +25% at 3). A contract pays once.
  Then it leaves the board, one or two contracts you have not taken expire, and new ones come in. A play that fails, or
  costs too much for a star, costs nothing.
- **Free play** (`/?free=1`) is the puzzle as before: everything unlocked, no money. Two lists in the top bar pick the
  job: the kind of work (or level 1), then which version of it, the same versions career contracts are drawn from
  (`/?free=1&level=pipes-05` opens one directly). The 🎲 button beside them picks one at random. Free play opens on the
  last one used. Each keeps its own plan and best result, apart from the career's (`src/game/freePlay.ts`). Its
  "← Menu" button goes back to the start screen (a career job's "← Jobs" goes to the job board). Any of the editor's
  URL options below (for example `/?tool=pave&example=1&play=1`) also open free play, on level 1 unless they name
  another.
- Prices are in `src/core/career/kit.ts`, pay and bonuses in `src/core/career/money.ts`, the board rules in
  `src/core/career/contracts.ts`. `tests/career.test.ts` checks there is no dead end: 2-star plays can pay their way to
  every kind of job.

## The editor (game page)

The screen has four parts:

- **Tool strip** (left): one button per tool, with its key. Hover a tool for what it does and how to use it.
- **Options bar** (above the road): changes with the tool. Cones: what new lines are made of, and the selected
  line's material (click a line to select it). Signs: which sign goes up next, and Flip / Delete for the selected sign. Lanes: "Pave under",
  "Remove paving" and "Reset" for each shifted lane. Work: the phase you are adding to and how much work still needs a phase. Pave: the paving
  cost so far, and Delete for the selected patch.
- **Side panel tabs** (right): *Phases* (the job, the last score, the phase list, saving), *Phase* (work hours,
  speed limit and a summary of the selected phase's traffic control), *Work* (which phase each piece of work is in),
  *Costs* (building costs now, the full score from the last play) and *Traffic* (live numbers). The chosen tab is remembered.
- **Tooltips** everywhere: hover a choice for its price and effect, or a cost or number for what it means and how it is worked out.

| Tool | Key | What it does |
| --- | --- | --- |
| Look | V | Pan and zoom only |
| Split | S | Click inside the project to split it into segments; drag to move; right-click/Delete removes |
| Work | W | Click or drag across work zones to put them in the selected phase (click again to take out) |
| Lanes | L | Click a lane to pin it, drag pins to shift it (Shift keeps the station, Alt turns off snapping). A shift steeper than 1 ft sideways per 20 ft along the road is unbuildable: it shows red, a pin let go there goes back, and Play is refused while one exists |
| Cones | C | Drag to draw a cone line (Shift: along the road); drag ends to adjust; click a line to select it and change its material in the options bar |
| Signs | G | Click anywhere except a lane traffic is using (shoulder, median, closed lane, temporary paving, roadside) to put up the sign chosen in the options bar; it faces the traffic on that side, and Flip turns it round; drag to move it; right-click or Delete removes it |
| Pave | B | Drag for a temporary paving rectangle, or click corners for any shape (first corner, Enter or double-click finishes; Esc cancels); drag corners to reshape; right-click removes a corner or patch; click a patch to select it, then Delete removes it. With the Lanes tool, "Pave under" in the options bar paves where a shifted lane leaves pavement (whole patches, removed together by right-click or "Remove paving") |

Also: 1–9 select a phase, T toggles live traffic, Space pauses, Ctrl+Z / Ctrl+Y undo and redo,
Escape cancels a drag. Live traffic restarts (same random seed) after each edit and runs the selected phase.
The plan autosaves to browser storage (`src/platform/storage.ts`) and can be saved to and opened from a JSON file.

### Phone view

"Phone view" in the top bar switches to a layout for phones and tablets ("Desktop view" switches back; the choice is
remembered, and a small or touch screen starts in phone view). The tools sit along the bottom, the side panel slides up
from "Panel", and buttons are bigger. Pinch to zoom and drag with two fingers to move around (in either view); a second
finger calls off a drag in progress. Buttons over the road stand in for the mouse and keyboard: Delete for whatever was
last tapped (split, pin, cone line, sign, paving patch or corner, or a zone's phase), Finish shape / Undo corner / Cancel
while outlining paving, and switches for Shift ("Keep station" with Lanes, "Straight" with Cones) and Alt ("Snap").

## Playing and scoring

**Play plan** (P) measures today's road once for comparison, then runs every phase that has work in it.
Each phase gets a 5-minute warm-up (fast-forwarded) and a measured 15-minute design hour, watched at 1×/4×/16×
or skipped. Watching or skipping gives the same result, which matches `npm run score`. Cars are drawn between
simulation steps, so slow speeds look smooth. While a phase plays, the work goes through its real steps, each with
its own machine and a label, and the ground changes behind each crew (for show only; `src/render/workSteps.ts`):
resurfacing is milled, swept and tarred, paved and rolled; a new lane is cleared, dug out, graveled, paved and rolled;
pipes are sawn, dug, laid, filled, patched and rolled on the spot; guardrail and lane lines have steps of their own.
Crews that need the same ground wait for each other. The work only moves on during watched time, not fast-forwards.

- Time of day: traffic follows the day (rush hour = the design hour; daytime 50%, evening 25%, overnight 5%). Each phase has a "Work hours" choice in the Phase tab: day shift (7 am to 5 pm), night shift (9 pm to 5 am; crews are 25% slower and setup costs 25% more) or round the clock (1.75x the work per day, with the night premium). Lane closures and work zones exist only while the crew works. Play runs every period of the day the crew works in and charges delay, safety events and worker exposure for those hours; the existing road is measured at every traffic level for comparison.
- Level 1 work: new lane and tie-in for each direction; a drainage pipe under each direction, in two halves (inside lane and shoulder, outside lane); and the final lane lines, which may not be in an earlier phase than that direction's new lane and tie-in (the same phase is fine).
- Line painting: whenever a lane moves (a phase shifts it, a later phase moves it again, or it goes back at the end), its temporary lines are painted and the old ones ground off, at $0.25 per foot of lane line in level 1. A lane kept in place between phases costs nothing more.
- Phase length: each work item has one crew, so an item's zones in a phase are built one after another,
  while different items run side by side. Splitting work into more segments never makes it faster.
- Delay cost = (delay per vehicle above today's road) × daily vehicles (design hour ÷ design-hour share)
  × working days × value of time (per period of the day, over the hours the crew is there). Total = delay + safety events + $ setup per phase with work + $ per m² of temporary paving over bare ground (each spot is built once, however many phases use it; paving over pavement is free).
- Work-zone speed limit: each phase has a limit box in the Phase tab (normal, or 55 down to 25 mph), applied over the stretch the phase's work zones cover (drivers run about 8% over the sign). Lower limits cost delay but cut close following.
- Cone lines can be cones (free), drums ($2/ft, a little more worker protection and room) or concrete barrier ($20/ft, shields workers almost fully). Pick what new lines are made of, or change a selected line, in the Cones tool's options bar. Each distinct line is bought once however many phases keep it.
- Barrier between opposing traffic: where a phase shifts lanes so that open lanes going opposite ways are less than 15 ft apart (edge to edge) and either direction is posted at 45 mph or more, there must be concrete barrier between them. Cones and drums do not count. Where it is missing the road shows red, the Phases tab says where and how to fix it, and Play is refused. A limit of 40 mph or less also satisfies the rule, but only over the stretch it covers. The rule is in `src/core/sim/headOn.ts`.
- Signs: a road-work-ahead sign ($400) or arrow board ($1,500) makes drivers who have passed it, within 1.5 km upstream, notice a closure sooner (1.4x / 1.7x). This helps where a closure has no cone taper in front of it (less delay and hard braking); a cone taper already warns drivers. A reduced-speed sign ($300) starts the phase's reduced limit at the sign instead of at the work, for the traffic it faces. Identical signs in several phases are bought once.
- Breakdowns: a car that starts to fail puts its hazards on, slows to about 27 mph and limps along, changing lanes if it has to, until it finds room beside its lane to stop (30 m of pavement or shoulder at least 2.4 m wide, clear of work, cones and other lanes). Every car can roll 150 m; past that, the chance of still rolling falls off with distance (1 km on average), so with pull-offs every half mile about 3 in 4 make it. One that runs out first stops in its lane and is towed 5 to 9 minutes later. The score charges the expected cost: how often breakdowns happen (level 1: 0.4 an hour on the project at rush-hour traffic, 1.5 times more in a work zone) x the share of cars that can't get off the road (worked out from the layout, `src/core/sim/refuge.ts`) x what a stuck car costs ($150 for the tow, police and crash risk, plus the delay and near misses it causes, from a run with one stuck in each direction), minus the same for today's road. When you watch a play, each period also has a run with a typical breakdown in each direction; that one is only for show, and is dropped when you skip.
- Emergency pull-offs: the Pave tool's Pull-off mode (`?tool=pave&bay=1`) builds a 300 ft x 12 ft tapered bay of temporary paving beside a lane with one click (`src/core/sim/pullOff.ts`). Drag it to move it. While placing, green strips show where cars can already pull off, and the bar shows the share of breakdowns that get off the road. In level 1 one or two in each direction pay for themselves; a third does not.
- Worker exposure: vehicles driving within 3 m of an active work zone count by distance, weighted by how much the devices in between shield the workers and by speed squared. Level 1 charges $0.20 per weighted vehicle-km, in the safety line.
- Safety events are counted in the measured hour: hard braking (harder than 4.5 m/s²), close following (under a 1 s gap at speed) and merge conflicts (a lane change that makes the car behind brake hard). Only events above today's road are charged, priced per event in the level data (level 1: $8, $0.40, $4) and scaled to the working days like delay.
- A phase fails if a direction gridlocks or less than the level's minimum share of traffic gets through (60% in level 1).
  A failed or unfinished plan earns no stars; otherwise stars come from the total cost (level data).
- Level 1 stars were calibrated on the reference plans in `tests/fixtures/level01Plans.ts`
  (1 star ≈ $249k, 2 stars ≈ $242k, 3 stars ≈ $195k; star limits $275k / $246k / $200k) and are checked in `tests/score.test.ts`.
  Each reference plan digs the inside pipe halves in a night phase.

## URL options

`sandbox.html?scenario=crossover&warm=600&s=700&zoom=6&speed=16&paused=1`
`index.html?tool=lanes&phase=2&s=700&zoom=4&warm=300&paused=1&tab=costs` (dev builds also take `example=1`, which loads the example plan; `tab` opens a side panel tab: phases, phase, work, costs or traffic)
`index.html?play=1&watch=600` starts playing and plays 600 watched seconds; `index.html?results=1` plays to the end at once

- `warm`: seconds to simulate before showing
- `s`: station (m along the road) to centre on
- `zoom`: pixels per meter
- `layout`: `phone` or `desktop`, for this visit only; `panel=1` opens the panel sheet in phone view

## Layout

| Path | What it is |
| --- | --- |
| `src/core/geometry` | Centerline polyline, (s, d) road coordinates, lane paths, surfaces |
| `src/core/model` | Level and plan data types, plan editing operations, plan files |
| `src/core/sim` | Lane network compiler, IDM + MOBIL traffic simulation, metrics, stepwise phase runs |
| `src/core/scoring` | Turning phase runs into costs, pass/fail and stars |
| `src/levels` | Level data and the sandbox scenarios |
| `src/render` | Canvas drawing: road, traffic, planned work and stationing, overview strip, pan/zoom viewport |
| `src/game` | The game page: plan store with undo, editor tools, editor overlay, play controller and results |
| `src/platform` | Storage and file open/save, the parts a desktop build replaces |
| `src/sandbox` | The traffic-tuning sandbox page |
| `src/ui` | Shared page styles and DOM helpers |
| `scripts` | Headless runner and inspector |

`src/core` never touches the DOM (`tsconfig.core.json` enforces it), so the simulation runs the same in
tests, in the browser, and later inside Electron or Tauri.

All traffic tuning numbers live in `src/core/sim/config.ts`.
