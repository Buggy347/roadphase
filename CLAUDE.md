# RoadPhaser (a road work zone game)

## Always end with how to try it
At the end of every reply that changes the game, remind the user how to run it themselves:
- `npm run dev`, then open the URL Vite prints (usually http://localhost:5173). That opens the start screen, where you pick Career or Free play. The job board is `/?career=1`, free play `/?free=1` (pick a job in the top bar, or link to one: `/?free=1&level=pipes-05`; `level=level01` is level 1), the yard `/?yard=1`. Career contracts are random, so they have no fixed links: open one from the job board. The sandbox is `/sandbox.html`.
- Any of the editor's URL options (such as `?tool=pave&example=1&play=1`) open free play directly.
- Checks: `npm test` (all tests), `npm run typecheck`, `npm run score` (scores the reference plans; `npm run score -- --job pipes-05` for a career job's), `npm run make-jobs -- --check` (after changing traffic or prices: is what the career jobs pay still right?), `npm run balance` (after changing prices, pay or upkeep: how a career's money works out).
- Say which tool, key or URL parameter shows the change (for example `?tool=pave&example=1&play=1` for paving).

## What to put in a report
- Lead with what was accomplished in this run, in plain terms: what the user can now do or see that they could not before.
- Keep test results to a short clause at most (for example "all tests pass"). Do not list test names, counts or what each test showed unless something failed or the user asks.
- Then end with how to try it yourself (the section above).

## Who you are talking to
The user is a complete beginner at programming. Explain things in plain language.
- Avoid jargon, file paths and code terms in the main explanation. If a technical word is needed, say what it means in a few words.
- Describe changes by what the game does now ("you can draw any shape of temporary paving"), not by how the code is built.
- Give exact commands for anything the user has to run, and say what they should see.
- Go into technical detail only when the user asks for it.
