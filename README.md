# RoadPhaser

A 2D top-down puzzle game about phasing road construction and managing traffic around it.
You plan the work and the traffic control, then run simulated traffic through it.

## Running it

```
npm install
npm run dev        # title page: http://localhost:5173/   job board: /?career=1   free play: /?free=1   sandbox: /sandbox.html
npm test           # geometry, plan model and editing, editor tools, lane network, traffic calibration
npm run sim        # headless runs of every sandbox scenario
npm run sim -- closure-cones --eb 2600 --seed 3
npm run inspect -- crossover --t 400
npm run score      # score the reference plans exactly as "Test Your Plan" does
npm run score -- my-plan.json   # ...or a plan saved from the game
npm run score -- --job pipes-05   # a career job's reference plans (add a file name for your own plan of that job)
npm run make-jobs  # re-price the versions career contracts are drawn from (see Contractor career)
npm run balance    # play hundreds of careers in under a minute, to see how the money works out (after changing prices or pay)
npm run build      # type-checks (including a DOM-free check of src/core) and builds to dist/
```

Requires Node 18 or newer (Vite 6). Vite 7 and the latest Vitest need Node 20+.

## Contractor career

The game opens on a **title page** (`/`) where you pick **Career Mode** (start or continue) or **Free Play**. The name on
its orange sign is `CREDIT` in `src/career/titleScene.ts`. The traffic sandbox is in free play's Plan Menu. The career
design is in `docs/career-plan.md`. Steps 1–5 and random contracts are built.

Contracts are random and none is locked. You can take any contract you own the equipment for. There are five kinds of
work, each with many versions (`src/levels/variants.json`). Every contract gives its version a random road
("Interstate 47"), town and pay (`src/levels/names.ts`):

| Kind | What varies | What it teaches | Equipment |
|---|---|---|---|
| `pipes`: Pipe repair | where, one or two pipes, one or both sides, traffic, speed, set-up price | phases and cone tapers on a quiet road | cones (the starting kit is enough) |
| `resurface`: Resurfacing | length, inside or outside lane, one or both sides, traffic, speed | working at night, because a day closure queues for miles | light towers, cones |
| `widen`: Add a lane | length, with or without a drainage pipe, traffic, speed | shifting lanes instead of closing them | line painting truck, cones |
| `squeeze`: Rebuild inside lanes | length, traffic, how busy nights are, speed | temporary paving, on a road that is busy day and night with almost no shoulder | line truck, cones, and a paving machine unless the shoulder is wide |
| `guardrail`: Replace guardrail | length, one or both sides, traffic, speed, work rate | protecting workers from fast traffic, which the contract charges for | concrete barrier |

About one in four pipe repairs, resurfacings and rebuilds has a **wide outside shoulder** (15 ft instead of 10, or 2 on
the rebuilds): enough room to move a lane onto it instead of closing one or paving. The contract says so, and so does
free play's list (try `/?free=1&level=squeeze-wide-01`). On resurfacing, that means working by day with a line truck
instead of at night with light towers. Moving lanes takes the shoulder away from breakdowns.

Each version is level 1's straight highway with its own work, traffic and prices (`src/levels/careerLevels.ts`). What it
pays and the equipment it requires come from simulating one good plan on it (`tests/fixtures/jobPlans.ts`):

```
npm run make-jobs                  # re-price every version, and top up to 24 of each kind (and 8 with a wide shoulder)
npm run make-jobs -- --check       # say what would change, without writing (a few minutes)
npm run make-jobs -- --kind pipes  # just one kind
```

Run it after changing how traffic behaves or what things cost. Versions keep their settings and ids, and only the
prices change. `tests/goodPlans.test.ts` re-simulates one version of each kind, and `tests/contracts.test.ts` checks all of them
quickly.

### Job board (`/?career=1`)

- Shows your bank balance, how many jobs you have done and five random contracts.
- Your current contract is the large paper on the left. If you have not taken one, it is a job you can take. The other
  contracts are on smaller papers, each a different color, which say whether you can take them or what equipment is
  missing.
- There is always at least one you can take, and at most two of a kind.
- It also has the yard, "← Menu" back to the title page, and "Start a New Career".

### Contract screen (`/?contract=<id>`, from the board)

- One large paper: the brief, a picture of the road, how wide its shoulder is, the pay, what the job should cost (an
  estimate, from the known good plan), what your plan will be charged for, and the equipment you need. Each equipment
  line says "Enough", or how many to buy and what that costs.
- The main button is "Take the Job" once you own it all, and "Go to the Yard" until then.
- A contract you have taken stays on the board until you hand it in.

### Yard (`/?yard=1`)

- Buy equipment, or sell it back for half price. You can't go into debt, and you can own one of each machine.
- Each item shows its **upkeep**: 3% of its price for every job you hand in. What you started with costs nothing to keep.
- **Upgrades** make your jobs cheaper for good. You need to own what it improves first, and no contract ever requires one.
  The yard shows what each would have saved on your last job.

  | Upgrade | Needs | Price | What it does |
  |---|---|---|---|
  | Cone truck | cones (you start with some) | $50,000 | setting up a phase costs 25% less |
  | LED light towers | light towers | $20,000 | night work costs no extra |
  | Fast line truck | line painting truck | $35,000 | moving lanes costs 60% less |
  | Wide paver | paving machine | $65,000 | temporary paving costs 40% less |
  | Barrier truck | some barrier | $15,000 | placing barrier costs 70% less |

- What you started with can't be sold, so a career can't get stuck.
- When you come from a contract, a bill lists what that job still needs. "Buy What This Job Needs" buys it all at once,
  at the same prices, or nothing if you can't afford it (`src/career/buyKit.ts`).

### Planning a career job (`/?job=<id>`, once taken)

- You can only use what you own. For each item, a plan needs the most that any one phase with work uses.
- Cones and drums count one per 10 m of line, barrier one 6 m section per 6 m, and signs and arrow boards one each.
- The Cones and Signs tools show "34 of 150 Cones", or "✗ 324 of 150 Cones, Too Many" in red. Click it for the equipment list, which
  shows what the whole plan needs.
- You can draw with more than you own, but the plan can't be tested until you own it.
- Night and round-the-clock work need light towers. The Lanes tool needs the line painting truck. The Pave tool and
  "Pave Under" need the paving machine. Without them, these are greyed out and say what to buy.

### Getting paid

- Test as often as you like. The contract remembers your cheapest test that worked.
- **Hand In and Get Paid** (on the results page, and on the clipboard) pays for that test. A contract pays once.
- You get the pay minus the plan's total cost and your upkeep, so every dollar you save is yours. There are no stars or
  score limits.
- The pay is 1.15 times what a known good plan costs (`PAY_FACTOR` in `src/levels/jobs.ts`), plus 10 to 25% depending on
  the client. A good plan makes about 25 to 45% on top of its cost, before upkeep.
- The contract then leaves the board, one or two contracts you have not taken expire, and new ones come in.
- A plan that works but loses money can be handed in, after a warning, to clear the contract. The bank never goes below
  zero. A plan that fails can't be handed in.
- Testing costs you nothing.

### Free play (`/?free=1`)

- Everything is unlocked and there is nothing to buy. Results still show what the job would pay and what you would make.
- Two lists in the top bar pick the job: the kind of work (or level 1), then which version of it. These are the same
  versions career contracts use. `/?free=1&level=pipes-05` opens one directly.
- The dice button beside the lists picks one at random. Free play opens on the last one used.
- Each version keeps its own plan and best result, apart from the career's (`src/game/freePlay.ts`).
- "← Menu" goes back to the title page. In a career job, "← Jobs" goes to the job board.
- Any of the editor's URL options below (for example `/?tool=pave&example=1&play=1`) also open free play, on level 1
  unless they name another.

### Where the numbers are

Prices are in `src/core/career/kit.ts`, what upgrades do in `src/core/career/upgrades.ts`, pay in `src/levels/jobs.ts`,
starting money, upkeep and getting paid in `src/core/career/money.ts`, and the board rules in
`src/core/career/contracts.ts`.

The target is that a decent player, whose plans cost 5% more than the good ones, owns everything after 20 to 25 jobs.
`npm run balance` shows how close it is, using a simulated player (`tests/fixtures/careerBot.ts`), and
`tests/career.test.ts` checks it. It does not simulate traffic, so run `npm run make-jobs` first if traffic or a job's
prices changed.

## The editor (game page)

The screen has these parts:

- **Clipboard** (down the right side): the To Do list (add phases, assign work, add traffic control, test your plan, review
  results), what is done, and one green button that goes to whatever the plan needs next. The steps never lock: any can
  be opened at any time. They are worked out from the plan in `src/game/steps.ts`. Under them is the cost before delay,
  what the job pays, and what that leaves for you.
- **Tools** (paper strip above the road): Look, and the tools of the step you are on (Split is with the traffic control tools).
  Pressing a tool's key goes to its step. Point at a tool for what it does, how to use it and its key.
- **Beside the tools**: one sentence that says what to do (point at it for more), and the tool's options. Cones: what new lines are made of,
  and the selected line's material (click a line to select it). Signs: which sign goes up next, and Flip / Delete for
  the selected sign. Lanes: "Pave Under", "Remove Paving" and "Reset" for the moved lane you pick. Work: the list of the work. Pave: Delete for
  the selected patch.
- **Traffic buttons** (bottom right of the road): live traffic on or off, pause, speed, and the traffic numbers.
- **The road**: seen from above in daylight, the same while planning and testing. Work has the pattern of its phase, and
  a paper tag beside the road names it: solid outline for the phase you are on, dashed for later ones, dotted once
  built, white for work in no phase. Traffic queues have a red bar and a red tag with their length.
- **Strip map** (above the road): the whole project. Each dot is a car: green at full speed, through yellow, to red when stopped. Click it to go there.
- **Plan Menu** (top bar): save to a file, open a file, start over, and in free play the traffic sandbox.
- **Phase cards** (bottom left): a small paper for each phase, in the order they are built, with its pattern, how long it
  takes and its work. Point at one for its hours, speed limit and traffic control. Click it to work on that phase, or
  "More Details" to change it. "Add a Phase" puts an empty one after it.
- **Details papers**: open over the right side of the road, and close with "Close" or Esc. One at a time: a phase's
  details (also copy, clear, move and delete), the list of the work, cost details, live traffic numbers, "About This
  Job", the equipment list, and what must be fixed before testing (`src/game/drawer.ts`).
- **Tooltips**: hover a choice for its price and effect, or a cost or number for how it is worked out.

Testing a plan with work in no phase, or a phase with no traffic control, shows a warning first. "Test Anyway" tests it as it is.

| Tool | Key | What it does |
| --- | --- | --- |
| Look | V | Pan and zoom only |
| Split | S | Click inside the project to split it into segments; drag to move; right-click/Delete removes |
| Work | W | Click or drag across work zones to put them in the selected phase (click again to take out) |
| Lanes | L | Click a lane to pin it, drag pins to shift it (Shift keeps the station, Alt turns off snapping). A shift steeper than 1 ft sideways per 20 ft along the road is unbuildable. It shows red, a pin let go there goes back, and the plan can't be tested while one exists |
| Cones | C | Drag to draw a cone line, or click where it starts and again where it ends (Shift: along the road; Esc or right-click cancels). Between the clicks you can drag the road, zoom or use the small map; drag ends to adjust; click a line to select it and change its material beside the tools |
| Signs | G | Click anywhere except a lane traffic is using (shoulder, median, closed lane, temporary paving, roadside) to put up the sign chosen beside the tools. It faces the traffic on that side, and Flip turns it round. Drag to move it. Right-click or Delete removes it |
| Pave | B | Drag for a temporary paving rectangle, or click corners for any shape (first corner, Enter or double-click finishes, Esc cancels). Drag corners to reshape. Right-click removes a corner or patch. The Lanes tool's "Pave Under" paves where a shifted lane leaves pavement, and "Remove Paving" takes it away |

Also: 1–9 select a phase, T toggles live traffic, Space pauses, Ctrl+Z / Ctrl+Y undo and redo,
Escape cancels a drag. Holding something at the edge of the road view slides the road along (`src/render/edgeSlide.ts`).
Live traffic restarts (same random seed) after each edit and runs the selected phase.
The plan autosaves to browser storage (`src/platform/storage.ts`) and can be saved to and opened from a JSON file.

## Testing and scoring

**Test Your Plan** (P) measures today's road once for comparison, then runs every phase that has work in it. Each phase gets
a 5-minute warm-up (fast-forwarded) and a measured 15-minute design hour, watched at 1×/4×/16× or skipped. Watching and
skipping give the same result, which matches `npm run score`. Cars are drawn between simulation steps, so slow speeds
look smooth.

- While testing, Pause (Space), the speeds and Stop (Esc) are in the top bar. Three papers under the road show what is
  running, the cost so far with what it leaves of the pay, and the list of phases with "Skip Phase" and "Skip to Results"
  (`src/game/testPanel.ts`).
- The results fill the page (`src/game/resultsView.ts`): what you make, what the job cost, what a
  contract pays, what to do next, and how each phase went. "More Details" has every number of every phase.

While a phase is tested, the work goes through its real steps, each with its own machine and label, and the ground changes
behind each crew. This is for show only (`src/render/workSteps.ts`).

- Resurfacing is milled, swept and tarred, paved and rolled.
- A new lane is cleared, dug out, graveled, paved and rolled.
- Pipes are sawn, dug, laid, filled, patched and rolled on the spot.
- Guardrail and lane lines have steps of their own.
- Crews that need the same ground wait for each other. The work only moves on during watched time, not fast-forwards.

### Total cost

Total = delay + safety events + breakdowns + setup for each phase with work + crew wages + temporary paving + line
painting + drums, barrier and signs.

Crew wages are $1,000 per crew per working day. Each piece of work in a phase has its own crew. Night work adds 25%, and
round the clock pays two shifts plus the 25%.

Delay cost = (delay per vehicle above today's road) × daily vehicles (design hour ÷ design-hour share) × working days
× value of time. It is worked out per period of the day, over the hours the crew is there.

### Work and phases

- Level 1 has a new lane and tie-in for each direction, a drainage pipe under each direction, and the final lane lines.
- Each pipe is in two halves: the inside lane and shoulder, and the outside lane.
- The lane lines may not be in an earlier phase than that direction's new lane and tie-in. The same phase is fine.
- Each work item has one crew, so an item's zones in a phase are built one after another. Different items run side by
  side. Splitting work into more segments never makes it faster.

### Time of day

- Rush hour is the design hour. Daytime traffic is 50% of it, evening 25% and overnight 5%.
- Each phase has a "Work Hours" choice (in the phase's details):
  - Day shift: 7 am to 5 pm.
  - Night shift: 9 pm to 5 am. Crews are 25% slower, and setup and wages cost 25% more.
  - 24 hours: 1.75x the work per day, for two shifts' wages and the 25% extra.
- Lane closures and work zones exist only while the crew works.
- A test runs every period of the day the crew works in, and charges delay, safety events and worker exposure for those
  hours. The existing road is measured at every traffic level for comparison.

### Speed limit

- Each phase has a speed limit (in the phase's details: normal, or 55 down to 25 mph). It applies over the stretch the phase's
  work zones cover. Drivers run about 8% over the sign.
- Lower limits add delay but reduce close following.

### Lines, paving and lane markings

- Cone lines can be cones (free), drums ($2/ft, a little more worker protection and room) or concrete barrier ($20/ft,
  shields workers almost fully). Pick the material beside the Cones tool.
- Each distinct line is bought once, even if several phases keep it.
- Temporary paving is charged per m² over bare ground. Each spot is built once, and paving over pavement is free.
- Whenever a lane moves, its temporary lines are painted and the old ones ground off, at $0.25 per foot of lane line in
  level 1. This includes moving back at the end. A lane kept in place between phases costs nothing more.
  Closing a lane with cones leaves its lines where they are and costs nothing.

### Barrier between opposing traffic

- Concrete barrier is required where a phase shifts lanes so that open lanes going opposite ways are less than 15 ft
  apart (edge to edge) and either direction is posted at 45 mph or more. Cones and drums do not count.
- Nothing is said about it while planning. If it is missing when you press "Test Your Plan", the test does not start: the
  road shows red there, and "Fix Before Testing" says where and how to fix it. The red goes away as it is fixed.
- A limit of 40 mph or less also satisfies the rule, but only over the stretch it covers.
- The rule is in `src/core/sim/headOn.ts`.

### Cones beside a closed lane

- Where work closes a lane, a line of cones, drums or barrier is required between the work and any open lane within
  15 ft of it, on both sides if traffic passes on both sides.
- As with barrier, it is only pointed out when you press "Test Your Plan": the test does not start, the road shows red
  ("Unsafe: Needs Cones Here"), and "Fix Before Testing" says which lane and from where to where.
- Work that leaves every lane open (the new lane beside the road, guardrail) does not need one. Its danger to workers is
  charged instead.
- The rule is in `src/core/sim/coneGaps.ts`.

### Merging at a closed lane

- Drivers start looking for a gap well before the cones: they line up behind a car in the open lane, and the next one
  back makes room. While merging they put up with a shorter gap, then drop back to their usual one.
- In slow traffic everyone lets one car in and then goes, so the two lanes take turns near the cones.
- One lane carries about 1,450 cars an hour past a closure, because drivers going single file hang back. With more
  traffic than that a queue still builds, but it keeps rolling.
- Only a taper warns drivers early: cones that close the lane ahead of the work. With cones just along the work, and no
  sign, the closure is noticed late, so cars brake hard and get stuck there.
- The numbers are in `src/core/sim/config.ts`; the merging itself is `lineUp` in `src/core/sim/sim.ts`.

### Signs

- A road-work-ahead sign ($400) or arrow board ($1,500) makes drivers who have passed it, within 1.5 km upstream, notice
  a closure sooner (1.4x / 1.7x).
- This reduces delay and hard braking where a closure has no cone taper. A cone taper already warns drivers.
- A reduced-speed sign ($300) starts the phase's reduced limit at the sign instead of at the work, for the traffic it
  faces.
- Identical signs in several phases are bought once.
- To use your own sign pictures, put files named `warning`, `arrow` or `speed` (`.svg` or `.png`, square, with a clear
  background) in `src/render/sign-art/`. Without one, the warning sign is a message board on a trailer, seen from above. The arrow board's arrow should point up: the game turns it toward the open lane.

### Breakdowns

- A failing car puts its hazards on, slows to about 27 mph and looks for room beside its lane to stop, changing lanes if
  it has to. It needs 30 m of pavement or shoulder at least 2.4 m wide, clear of work, cones and other lanes.
- Every car can roll 150 m. Past that, the chance of still rolling falls off with distance (1 km on average). With
  pull-offs every half mile, about 3 in 4 make it.
- A car that runs out first stops in its lane and is towed 5 to 9 minutes later.
- The score charges the expected cost, minus the same for today's road. It multiplies three things:
  - How often breakdowns happen (level 1: 0.4 an hour on the project at rush-hour traffic, 1.5 times more in a work
    zone).
  - The share of cars that can't get off the road, worked out from the layout (`src/core/sim/refuge.ts`).
  - What a stuck car costs: $150 for the tow, police and crash risk, plus the delay and near misses it causes, from a
    run with one stuck in each direction.
- When you watch a test, each period also has a run with a typical breakdown in each direction. It is only for show, and
  is dropped when you skip.

### Emergency pull-offs

- The Pave tool's Pull-off mode (`?tool=pave&bay=1`) builds a 300 ft x 12 ft tapered bay of temporary paving beside a
  lane with one click (`src/core/sim/pullOff.ts`). Drag it to move it.
- While placing, green strips show where cars can already pull off, and the bar shows the share of breakdowns that get
  off the road.
- In level 1, one or two in each direction pay for themselves. A third does not.

### Safety

- Three kinds of event are counted in the measured hour: hard braking (harder than 4.5 m/s²), close following (under a
  1 s gap at speed) and merge conflicts (a lane change that makes the car behind brake hard).
- Only events above today's road are charged. They are priced per event in the level data (level 1: $8, $0.40, $4) and
  scaled to the working days like delay.
- Worker exposure counts vehicles driving within 3 m of an active work zone, by distance. It is weighted by speed
  squared and by how much the devices in between shield the workers. Level 1 charges $0.20 per weighted vehicle-km, in
  the safety line.

### Passing and pay

- A phase fails if a direction gridlocks or less than the level's minimum share of traffic gets through (60% in level 1).
  Gridlock means no car has left the road for 3 minutes and the first in line is not moving.
- A failed or unfinished plan earns nothing. Otherwise you make the job's pay minus the total cost.
- Level 1 pays $280k. Its reference plans (`tests/fixtures/level01Plans.ts`) cost about $207k (outside lanes shifted onto
  the new pavement), $233.5k (tie-ins staged) and $255k (outside lanes closed).

## Traffic sandbox (`/sandbox.html`)

A page for watching how traffic behaves, opened from the Plan Menu in free play. Nothing on it is scored.

- Pick one of eight ready-made work zones in the top bar. "Restart" runs the same traffic again, "New Traffic" different
  cars and drivers.
- The clipboard shows live numbers for each direction. Click a car to see what its driver is doing, and to follow it.
- "Measure This Setup" fills the road for 5 minutes, then measures 15.
- Sliders change the traffic, the drivers, how they change lanes, and what they do near the work.

## URL options

`sandbox.html?scenario=crossover&warm=600&s=700&zoom=6&speed=16&paused=1`
`index.html?tool=lanes&phase=2&s=700&zoom=4&warm=300&paused=1&tab=costs` (dev builds also take `example=1`, which loads the example plan; `tab` opens a details paper: phase, work, costs, traffic, job, kit or fix)
`index.html?play=1&watch=600` starts a test and runs 600 watched seconds; `index.html?results=1` tests to the end at once

- `warm`: seconds to simulate before showing
- `s`: station (m along the road) to centre on
- `zoom`: pixels per meter

## Layout

| Path | What it is |
| --- | --- |
| `src/core/geometry` | Centerline polyline, (s, d) road coordinates, lane paths, surfaces |
| `src/core/model` | Level and plan data types, plan editing operations, plan files |
| `src/core/sim` | Lane network compiler, IDM + MOBIL traffic simulation, metrics, stepwise phase runs |
| `src/core/scoring` | Turning phase runs into costs, pass/fail and profit |
| `src/levels` | Level data and the sandbox scenarios |
| `src/render` | Canvas drawing: road, traffic, planned work and stationing, overview strip, pan/zoom viewport |
| `src/game` | The game page: plan store with undo, editor tools, editor overlay, the test and its results |
| `src/career` | The title page, job board, contract and yard |
| `src/platform` | Storage and file open/save, the parts a desktop build replaces |
| `src/sandbox` | The traffic-tuning sandbox page |
| `src/ui` | The look every page shares: paper styles, lettering, buttons, tooltips |
| `scripts` | Headless runner and inspector |

`src/core` never touches the DOM (`tsconfig.core.json` enforces it), so the simulation runs the same in
tests, in the browser, and later inside Electron or Tauri.

All traffic tuning numbers live in `src/core/sim/config.ts`.
