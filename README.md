# RoadPhaser

A 2D top-down puzzle game about phasing road construction and managing traffic around it.
You plan the work and the traffic control, then run simulated traffic through it.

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
to the traffic sandbox. The career design is in `docs/career-plan.md`. Steps 1–5 and random contracts are built.

Contracts are random and none is locked. You can take any contract you own the equipment for. There are five kinds of
work, each with many versions (`src/levels/variants.json`). Every contract gives its version a random road
("Interstate 47"), town and pay (`src/levels/names.ts`):

| Kind | What varies | What it teaches | Equipment |
|---|---|---|---|
| `pipes`: Pipe repair | where, one or two pipes, one or both sides, traffic, speed, set-up price | phases and cone tapers on a quiet road | cones (the starting kit is enough) |
| `resurface`: Resurfacing | length, inside or outside lane, one or both sides, traffic, speed | working at night, because a day closure queues for miles | light towers, cones |
| `widen`: Add a lane | length, with or without a drainage pipe, traffic, speed | shifting lanes instead of closing them | line painting truck, cones |
| `squeeze`: Rebuild inside lanes | length, traffic, how busy nights are, speed | temporary paving, on a road that is busy day and night with no shoulder | paving machine, line truck, cones |
| `guardrail`: Replace guardrail | length, one or both sides, traffic, speed, work rate | protecting workers from fast traffic, which the contract charges for | concrete barrier |

Each version is level 1's straight highway with its own work, traffic and prices (`src/levels/careerLevels.ts`). Its
star limits and required equipment come from simulating the kind's reference plans on it (`tests/fixtures/jobPlans.ts`):

```
npm run make-jobs                  # re-price every version, and top up to 24 of each kind
npm run make-jobs -- --check       # say what would change, without writing (about 10 minutes)
npm run make-jobs -- --kind pipes  # just one kind
```

Run it after changing how traffic behaves or what things cost. Versions keep their settings and ids, and only the
prices change. `tests/stars/` re-simulates two versions of each kind, and `tests/contracts.test.ts` checks all of them
quickly.

### Job board (`/?career=1`)

- Shows your bank balance, your reputation (the stars of every contract handed in) and five random contracts.
- Each card says whether you can take the contract, or what is missing and what that costs.
- There is always at least one you can take, and at most two of a kind.
- It also has the yard, "← Menu" back to the start screen, and "Start a new career".

### Contract screen (`/?contract=<id>`, from the board)

- Shows the brief, the pay, the three star limits with their bonuses, and the required equipment. Each equipment line
  is green if you own enough and red if you don't.
- "Take the job" works once every line is green.
- A contract you have taken stays on the board until you hand it in.

### Yard (`/?yard=1`)

- Buy equipment, or sell it back for half price. You can't go into debt, and you can own one of each machine.
- What you started with can't be sold, so a career can't get stuck.

### Planning a career job (`/?job=<id>`, once taken)

- You can only use what you own. For each item, a plan needs the most that any one phase with work uses.
- Cones and drums count one per 10 m of line, barrier one 6 m section per 6 m, and signs and arrow boards one each.
- The Cones and Signs options bars show "This phase: Cones 324 / 150", in red when over. The Phases tab lists what the
  whole plan needs.
- You can draw with more than you own, but Play is refused until you own it.
- Night and round-the-clock work need light towers. The Lanes tool needs the line painting truck. The Pave tool and
  "Pave under" need the paving machine. Without them, these are greyed out and say what to buy.

### Getting paid

- Play as often as you like. The contract remembers your best play.
- **Hand in** (on the results card and in the Phases tab) pays for that play. A contract pays once.
- You get the pay (the 1-star cost limit plus 10 to 25%, depending on the client) minus the plan's total cost, plus a
  bonus for stars (+10% of pay at 2 stars, another +25% at 3).
- The contract then leaves the board, one or two contracts you have not taken expire, and new ones come in.
- A play that fails, or costs too much for a star, costs nothing.

### Free play (`/?free=1`)

- Everything is unlocked and there is no money.
- Two lists in the top bar pick the job: the kind of work (or level 1), then which version of it. These are the same
  versions career contracts use. `/?free=1&level=pipes-05` opens one directly.
- The 🎲 button beside the lists picks one at random. Free play opens on the last one used.
- Each version keeps its own plan and best result, apart from the career's (`src/game/freePlay.ts`).
- "← Menu" goes back to the start screen. In a career job, "← Jobs" goes to the job board.
- Any of the editor's URL options below (for example `/?tool=pave&example=1&play=1`) also open free play, on level 1
  unless they name another.

### Where the numbers are

Prices are in `src/core/career/kit.ts`, pay and bonuses in `src/core/career/money.ts`, and the board rules in
`src/core/career/contracts.ts`. `tests/career.test.ts` checks that 2-star plays can pay their way to every kind of job.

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
- **Tooltips**: hover a choice for its price and effect, or a cost or number for how it is worked out.

| Tool | Key | What it does |
| --- | --- | --- |
| Look | V | Pan and zoom only |
| Split | S | Click inside the project to split it into segments; drag to move; right-click/Delete removes |
| Work | W | Click or drag across work zones to put them in the selected phase (click again to take out) |
| Lanes | L | Click a lane to pin it, drag pins to shift it (Shift keeps the station, Alt turns off snapping). A shift steeper than 1 ft sideways per 20 ft along the road is unbuildable. It shows red, a pin let go there goes back, and Play is refused while one exists |
| Cones | C | Drag to draw a cone line (Shift: along the road); drag ends to adjust; click a line to select it and change its material in the options bar |
| Signs | G | Click anywhere except a lane traffic is using (shoulder, median, closed lane, temporary paving, roadside) to put up the sign chosen in the options bar. It faces the traffic on that side, and Flip turns it round. Drag to move it. Right-click or Delete removes it |
| Pave | B | Drag for a temporary paving rectangle, or click corners for any shape (first corner, Enter or double-click finishes, Esc cancels). Drag corners to reshape. Right-click removes a corner or patch. The Lanes tool's "Pave under" paves where a shifted lane leaves pavement, and "Remove paving" takes it away |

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

**Play plan** (P) measures today's road once for comparison, then runs every phase that has work in it. Each phase gets
a 5-minute warm-up (fast-forwarded) and a measured 15-minute design hour, watched at 1×/4×/16× or skipped. Watching and
skipping give the same result, which matches `npm run score`. Cars are drawn between simulation steps, so slow speeds
look smooth.

While a phase plays, the work goes through its real steps, each with its own machine and label, and the ground changes
behind each crew. This is for show only (`src/render/workSteps.ts`).

- Resurfacing is milled, swept and tarred, paved and rolled.
- A new lane is cleared, dug out, graveled, paved and rolled.
- Pipes are sawn, dug, laid, filled, patched and rolled on the spot.
- Guardrail and lane lines have steps of their own.
- Crews that need the same ground wait for each other. The work only moves on during watched time, not fast-forwards.

### Total cost

Total = delay + safety events + breakdowns + setup for each phase with work + temporary paving + line painting + drums,
barrier and signs.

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
- Each phase has a "Work hours" choice in the Phase tab:
  - Day shift: 7 am to 5 pm.
  - Night shift: 9 pm to 5 am. Crews are 25% slower and setup costs 25% more.
  - Round the clock: 1.75x the work per day, with the night premium.
- Lane closures and work zones exist only while the crew works.
- Play runs every period of the day the crew works in, and charges delay, safety events and worker exposure for those
  hours. The existing road is measured at every traffic level for comparison.

### Speed limit

- Each phase has a limit box in the Phase tab (normal, or 55 down to 25 mph). It applies over the stretch the phase's
  work zones cover. Drivers run about 8% over the sign.
- Lower limits add delay but reduce close following.

### Lines, paving and lane markings

- Cone lines can be cones (free), drums ($2/ft, a little more worker protection and room) or concrete barrier ($20/ft,
  shields workers almost fully). Pick the material in the Cones tool's options bar.
- Each distinct line is bought once, even if several phases keep it.
- Temporary paving is charged per m² over bare ground. Each spot is built once, and paving over pavement is free.
- Whenever a lane moves, its temporary lines are painted and the old ones ground off, at $0.25 per foot of lane line in
  level 1. This includes moving back at the end. A lane kept in place between phases costs nothing more.

### Barrier between opposing traffic

- Concrete barrier is required where a phase shifts lanes so that open lanes going opposite ways are less than 15 ft
  apart (edge to edge) and either direction is posted at 45 mph or more. Cones and drums do not count.
- Where it is missing the road shows red, the Phases tab says where and how to fix it, and Play is refused.
- A limit of 40 mph or less also satisfies the rule, but only over the stretch it covers.
- The rule is in `src/core/sim/headOn.ts`.

### Signs

- A road-work-ahead sign ($400) or arrow board ($1,500) makes drivers who have passed it, within 1.5 km upstream, notice
  a closure sooner (1.4x / 1.7x).
- This reduces delay and hard braking where a closure has no cone taper. A cone taper already warns drivers.
- A reduced-speed sign ($300) starts the phase's reduced limit at the sign instead of at the work, for the traffic it
  faces.
- Identical signs in several phases are bought once.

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
- When you watch a play, each period also has a run with a typical breakdown in each direction. It is only for show, and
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

### Passing and stars

- A phase fails if a direction gridlocks or less than the level's minimum share of traffic gets through (60% in level 1).
- A failed or unfinished plan earns no stars. Otherwise stars come from the total cost (level data).
- Level 1's star limits are $275k / $246k / $200k. They were set from the reference plans in
  `tests/fixtures/level01Plans.ts` (1 star ≈ $249k, 2 stars ≈ $242k, 3 stars ≈ $195k) and are checked in
  `tests/score.test.ts`. Each reference plan digs the inside pipe halves in a night phase.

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
