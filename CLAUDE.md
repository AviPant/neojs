# Six Degrees Race — project brief for Claude Code

A multiplayer web game for the **Relate by Neo4j Hackathon** (Devpost).
Players race to connect two famous things (for example *Shah Rukh Khan → Satyajit Ray*)
by hopping along real relationships in a graph. The graph checks every move and,
at the end of each round, reveals the shortest possible route.

**Deadline:** Friday 11 Dec 2026, 6:00 PM PST = **Saturday 12 Dec, 7:30 AM IST**.
Aim to submit on the night of 11 Dec IST.

---

## How to work with me (read first)

- **Plan before code.** For any task bigger than a small fix, show a short plan and wait for my OK.
- Work in **small steps**. After each step that works, run the tests and suggest a git commit.
- **Stay inside today's scope** (see the day plan). Note new ideas in `IDEAS.md` instead of building them.
- **Ask before adding a dependency** that isn't listed under Stack.
- Never commit secrets. API keys live only in `.env` (which is git-ignored).

---

## Game rules

- A **room** has a 4-character code (e.g. `4F7K`), 1–6 human players, and one host.
- A **game** is 5 rounds. Each round lasts **90 seconds**.
- Each round, every player gets the same **start** and **target** entity.
- **Par** = the length of the shortest path between them. Pick pairs with par **3–5**.
- A **move** = jump from your current entity to one of its direct neighbours in the graph.
  The **server validates every move** (the edge must exist). Clients never decide validity.
- **Undo** goes back one hop, and **it counts as a hop**: every move and every undo is a hop taken.
- **Hotter / Same / Colder** after every move and undo (free): the server measures your distance to the target
  (one shortestPath query) and compares it with the last one. The number itself is never shown for free.
- **Hint** (−20, charged once per place; asking again before you move is free): your exact distance, "3 hops from X".
  Not before your first hop (`hint_too_early`): at the start you are exactly par away, which is already shown.
- **Cooldown:** the client locks moves for 1 s after each step while the feedback plays; the server refuses a move
  or undo within 0.8 s of your last one (`cooldown`). Anti-brute-force, together with undo costing a hop.
- Other players see **where** you are, your hop count and a **heat bar** (0–5, never a number), **never your route**.
  Your own row has no heat bar (it would give your distance away; you get hotter/colder instead).
- A round ends when everyone has finished or time runs out.
- **Scoring per round:**
  - Finished: 100 points
  - Matched par (hops taken = par): +100
  - Each hop over par: −20 (the total for the round never goes below 0)
  - Speed bonus: up to +100, in proportion to time left
  - Each hint used: −20
  - Did not finish: 1 hop away when time ran out = 40, 2 hops away = 20, further = 0 (hints still subtract, floor 0)
- **Results screen** shows every player's route on one graph, plus the shortest route.

### Optional extra (Day 4, only if the core game works): AI opponent
A bot player, "Relate Bot", joins a room. Each step it gets **only what a human sees**
(the current entity and its neighbours), asks an LLM which neighbour is closest to the
target, and explains why in one line. It must **not** call shortestPath (no cheating).
It moves every 3–5 seconds so humans can compete. Its reasoning appears in the live feed.

---

## Stack

| Part | Choice |
|---|---|
| Language | TypeScript everywhere, Node.js 20.19+ or 22.12+ (Vite 8 needs it; `engines` says so) |
| Graph DB | **Relate**, npm package `@relate/relate`, embedded in the server |
| Server | Express (REST) + Socket.IO (real-time) |
| Dev runner | `tsx` |
| Frontend | React + Vite + Tailwind, `socket.io-client` |
| Results graph | `react-force-graph-2d` |
| Tests | Vitest + `socket.io-client` (fake players) |
| LLM (optional) | Any OpenAI-compatible API through `fetch` (Ollama, OpenAI, Groq…) |

### Repo layout (npm workspaces)
```
six-degrees-race/
├─ CLAUDE.md
├─ README.md
├─ LICENSE                 MIT
├─ .env.example            LLM_BASE_URL, LLM_API_KEY, LLM_MODEL, PORT
├─ data/six-degrees.rl    the game graph as a single-file Relate store (committed; the server opens it read-only)
├─ data/graph.json         the same graph as JSON, the source the store is built from (committed)
├─ scripts/build-store.ts  npm run data:build: graph.json → six-degrees.rl
├─ scripts/fetch-wikidata.ts
├─ shared/types.ts         event payloads and data types used by server AND web
├─ server/src/
│  ├─ graph.ts             Relate: load, neighbours, shortestPath, pair picker
│  ├─ game.ts              rounds, moves, scoring (pure logic, easy to test)
│  ├─ rooms.ts             room codes, players, host, Socket.IO handlers
│  ├─ bot.ts               AI opponent (optional)
│  └─ index.ts             Express + Socket.IO + serves the built web app
├─ web/                    Vite React app
└─ test/                   Vitest: graph queries, game logic, full race with fake players
```

### Commands (judges must be able to run it with these)
```
npm install
npm start          # builds the web app, starts the server on http://localhost:3000
npm run dev        # server + Vite dev server with hot reload
npm test
npm run data       # optional: re-fetch data/graph.json from Wikidata, then rebuild the store
npm run data:build # rebuild data/six-degrees.rl from data/graph.json (skips if up to date)
```

---

## Relate: verified facts (tested on 6 Dec 2026 with @relate/relate 1.5.0)

The package is new, so use **these** facts and don't guess at other APIs.

```ts
import { Database } from "@relate/relate";      // CommonJS: require("@relate/relate")
const db = Database.open(":memory:");           // or "./store" (directory) or "./graph.rl" (single file)
const conn = db.connect();
const res = conn.query("MATCH (n:Entity {id: $id}) RETURN n.name AS name", { id: someQid });
res.columns;   // ["name"]
res.rows;      // [{ name: "..." }]  plain objects keyed by column
res.single();  // the one row, or throws ResultNotSingleError
await conn.queryAsync(cypher, params);          // async version (runs on a worker thread)
```

- `query` is **synchronous** and fast. In the test, 200 neighbour queries took 16 ms in total.
- The native library installs automatically as an optional dependency (`@relate/relate-<os>-<arch>`):
  macOS arm64/x64, Linux x64/arm64, Windows x64. No Rust toolchain needed.
- **Parameters:** use `$name`. Integers bind as INTEGER, other numbers as FLOAT.
  `undefined` throws a `TypeError`, so never pass it.
- **Errors** throw `RelateError` with `.code` (Neo4j status code), `.stage`, `.retryable`.
- **Bulk loading:** send rows in batches with `UNWIND $rows AS r …`, a few thousand per statement.
- **Relationship types can't be parameters.** To create typed edges, group edges by type and run one
  `UNWIND` per type, putting the type into the query text **only from an allow-list** of known types.
- Only **one writable open** per store; `Database.open(path, { readOnly: true })` allows any number of readers.
  **Hackathon rule: a persistent store.** The game uses a single-file store, `data/six-degrees.rl`, opened read-only
  (`GameGraph.open`). Measured 8 Dec with 1.5.0: 1.7 MB (230 KB gzipped), read-only open 57 ms, the index persists
  in the file, writes are refused (SemanticError), queries as fast as `:memory:`. Rebuilds are **not**
  byte-identical, so the build skips when the `:Meta {sourceHash}` matches. No `close()` in the Node API: write in
  a child process, rename after it exits (reopening in the writer's own process fails with an internal error).
  `*.rl binary` in `.gitattributes` (core.autocrlf is on). Test fixtures still use `GameGraph.load(json)` → `:memory:`.
- **Relate CLI** 1.5.0 (`irm https://relatedb.ai/install.ps1 | iex`, installs to %LOCALAPPDATA%Programselate):
  `relate info --database data/six-degrees.rl`, `relate query --read-only --mode table -d data/six-degrees.rl "…"`.
  A `.rl` file is locked against writable opens while anyone holds it (exit 5), so always `--read-only`.
  Piped stdin to the bare `relate -d` form prints help; the shell opens only on a real terminal.
- **Linux needs glibc 2.39+** (checked 11 Dec): `librelate_ffi.so` fails on Debian 12 / `node:22` (glibc 2.36) with
  `GLIBC_2.39 not found`. Render's native runtimes are Debian 12, so the deploy is a Docker service (`Dockerfile` on
  `node:22-trixie-slim`, `render.yaml` `runtime: docker`, free plan). Verified: full game in the built image.
  Live (11 Dec): https://six-degrees-race.onrender.com (auto-deploys on push to main; sleeps when idle, ~30-60 s wake).
- Don't assume APOC or other plugins. Plain Cypher only.

These all **worked** in the test:
```cypher
CREATE INDEX entity_id FOR (n:Entity) ON (n.id)

// neighbours, with relationship type and direction
MATCH (n:Entity {id: $id})-[r]-(m:Entity)
RETURN m.id AS id, m.name AS name, m.kind AS kind, type(r) AS rel, startNode(r) = n AS outgoing

// shortest path (undirected, max 6 hops)
MATCH p = shortestPath((a:Entity {id: $from})-[*..6]-(b:Entity {id: $to}))
RETURN [n IN nodes(p) | n.id] AS ids, [x IN relationships(p) | type(x)] AS rels, length(p) AS len

// all shortest paths
MATCH p = allShortestPaths((a:Entity {id: $from})-[*..6]-(b:Entity {id: $to}))
RETURN [n IN nodes(p) | n.id] AS ids

// degree
MATCH (n:Entity) RETURN n.id AS id, COUNT { (n)--() } AS degree

// is this move valid? (edge exists in either direction)
MATCH (a:Entity {id: $from})-[r]-(b:Entity {id: $to}) RETURN count(r) > 0 AS ok
```

Docs: https://github.com/relatedb/relate (JavaScript API spec under `docs/api/javascript/spec.md`).

---

## Graph schema

```
(:Entity {id, name, kind, fame})
   id    Wikidata QID, e.g. "Q123" (look real IDs up; never guess them)
   name  English label
   kind  Person | Film | Team | City | Stadium | League | College | Organisation
   fame  number of Wikipedia sitelinks (popularity; used to pick fair, well-known pairs)
```
Relationship types (allow-list; store each edge once, traverse undirected):
`ACTED_IN`, `DIRECTED`, `BORN_IN`, `STUDIED_AT`, `SPOUSE_OF`, `PLAYS_FOR`, `CAPTAIN_OF`,
`OWNS`, `HOME_GROUND`, `LOCATED_IN`, `BASED_IN`, `PLAYS_IN`, `FOUNDED`, `WORKED_AT`.

`data/graph.json` format:
```json
{ "nodes": [{ "id": "<QID>", "name": "Shah Rukh Khan", "kind": "Person", "fame": 95 }],
  "edges": [{ "s": "<person QID>", "t": "<team QID>", "type": "OWNS" }] }
```

### Data (Wikidata, CC0, credit it in the README)
`scripts/fetch-wikidata.ts` queries `https://query.wikidata.org/sparql`. It must send a
descriptive `User-Agent` (Wikimedia policy), use one query per category, and use `LIMIT`s
so queries don't time out.
Target **3,000–6,000 nodes**, India-focused: Hindi/Indian films with cast and director,
actors and cricketers, IPL teams (owners, home grounds, captains), cities, colleges.
Keep only well-known entities (filter on sitelinks), drop isolated nodes, and **commit the JSON**.

### Pair picker
Pick a random start and target from the top ~500 by `fame`, both with degree ≥ 3.
Run `shortestPath`. Accept the pair if `3 ≤ len ≤ 5`, otherwise retry (cap the retries).
Don't reuse a pair within one game.

### Neighbour list for the UI
Some nodes have hundreds of neighbours. Return the top 40 by `fame`, plus a search
(`?q=`) over **all** of that node's neighbours.

---

## Real-time contract (Socket.IO). Define these types in `shared/types.ts`

Client → server (each with an ack callback that returns `{ ok, error? }`):
- `room:create {name}` → ack `{ code }`
- `room:join {code, name}`
- `game:start` (host only)
- `round:move {toId}`
- `round:undo`
- `round:hint` (optional)
- `bot:add` (host only, optional)

Server → client:
- `room:state {code, hostId, players[], status}`
- `round:start {round, totalRounds, start, target, par, endsAt}`
- `round:you {at, hops, path, neighbours[]}` (sent **only** to the player who moved)
- `round:position {playerId, at, hops}` (sent to everyone; no routes)
- `round:feed {text}` (e.g. "Riya hopped to Eden Gardens", bot reasoning)
- `round:end {shortest, routes: {playerId: ids[]}, scores}`
- `game:end {leaderboard}`

REST (Express): `GET /api/health`, `GET /api/node/:id/neighbours?q=&limit=`, `GET /api/search?q=`,
`GET /api/path?from=&to=` (Explore mode), `GET /api/random-pair` (Explore's "Surprise me").

---

## Design reference

**System: Hallmark "Arcade" theme** (redesigned with the `hallmark` skill; it replaced the earlier "quiz-show night"
look and its mockup). The tokens are the only source of colour and type: `web/src/tokens.css` (`@theme static`, so each is
a Tailwind utility: `bg-paper`, `text-ink`, `text-accent`, `font-display`, `rounded-card`, `shadow-card`…) and the
materials in `web/src/index.css` (`.press`, `.press--quiet`, `.press--small`, `.tile`, `.tile--lit`, `.well`, `.crt`,
`.display`/`.split`, `.figure`, `.field`, `.tag`, `.link`). `web/src/base.css` is Hallmark's base layer.
- Ground: aubergine `paper` / `paper-2` / `paper-3`, lilac-white `ink` / `ink-2`, `muted`, `rule`.
- Two inks: **ember** `accent` leads (primary button, the target, warnings, par) and **acid** `accent-2` answers
  (**you**, focus ring, the offset shadow on pressables, your hops). Never a third ink on controls or figures.
- Players are data: server assigns slots `p1`…`p6` in join order; `playerColor(slot, isMe)` in `components/ui.tsx` maps
  them to `--color-p1…p6`; you are always acid.
- Type: **Bungee** (uppercase) only for the wordmark and one display line per screen (`.display.split` = RGB split);
  **Chivo** for everything else (heads 900, sentence case); **Silkscreen Regular** (`.figure`) only for figures at 40px+
  (clock, room code, lobby points; never Bold: its "4" fills in). Hops taken and par are **Chivo 900** tabular (user: pixel digits too hard to read there). Code (the Cypher query) uses `font-code` (system monospace).
- Surfaces: 2px bar rules, 4px radius, square tags and inputs, hard zero-blur offset shadows, never blur or glow.
  Pressables move away from the shadow on hover and slam into it on press (reduced-motion: no movement).
- Floor rules we keep (Hallmark): no colour/font literals outside tokens; no uppercase or letter-spaced labels or
  eyebrows; no middle-dot strings; no em/en dashes in copy; curly apostrophes; `transition` names its properties
  (never `all`); every animation has a reduced-motion fallback; `:focus-visible` on everything interactive.
  Check with `node ~/.claude/skills/hallmark/scripts/sloplint.mjs web/src web/index.html --genre playful --scope app`
  (render tier: set `HALLMARK_PUPPETEER` to a folder with `puppeteer-core`, `CHROME_PATH` to Edge, add `--render --url`).
Show the **Cypher query** on the results screen, so judges can see Relate doing the work.

### Layout (GeoGuessr-inspired structure, our own branding)
We borrow the *structure* of a GeoGuessr round (one full-screen stage, HUD around the edges, a mini-map in a
corner, a results map with a points bar), never its name, logo, colours or art.
- **Landing:** left: "Fewest hops wins" display line, one sentence, and a real sample route (Shah Rukh Khan, owns,
  Kolkata Knight Riders, home ground, Eden Gardens: checked in the graph) as the score line. Right: a well with name,
  "Create room", and join with a 4-character code (`/room/CODE` pre-fills it and makes Join the primary).
- **Lobby:** room code in Silkscreen + copy invite link; "How points work" as a menu (Silkscreen figures on hairlines);
  players as rows (square swatch, host crown, online state), host's Start (ember press button).
- **Race (full viewport; lg+ exactly one screen tall, only the stage shrinks):**
  - Top bar: wordmark, room tag, the clock in Silkscreen (acid; ember from 20 s; a lit ember block for the last 10).
  - **Score line** (the signature): from, each hop with its relationship, to (ember); your hops (acid) vs par (ember).
  - Centre: the entity you're on (Chivo 900), its kind, "Arrived by …", Undo.
  - Bottom: connection strip, search box + horizontally scrolling tiles (kind, name, relationship); the target is the
    one lit ember tile. Search hits `GET /api/node/:id/neighbours?q=` so it covers all neighbours, not just the top 40.
  - Corner: "route so far" mini-graph (SVG) that expands on hover/focus.
  - Right side panel: players (colour, where they are, hops, finished) and the live feed below it.
- **Round result:** large route graph (react-force-graph-2d: shortest route in ember, your route in acid, each other
  player's route in their colour, start pinned left / target right; canvas colours read from the CSS tokens), score-breakdown bar out of 300 (finish / par / speed, penalties),
  the Cypher query with its parameters, the round table, "Next round in 10 s" countdown.
- **Game end:** leaderboard with a top-3 podium + round-by-round table (pair, par, each player's points), host's "Play again".

---

## Hackathon rules we must meet

- Project is **new** (started on/after 11 Nov 2026) and makes **meaningful use of Relate**.
- **Public GitHub repo**, tagged with the topic **`relate`** (required) and `relate-neo4j-hackathon`
  (recommended). Keep it public through judging (until 17 Dec). Add an **MIT** license.
- **README:** what it does and why, setup in ≤ 3 commands, how to play, which Relate features it uses,
  third-party tools, and **AI tools used** (Claude Code, Claude). Include screenshots.
- **LLM:** judges supply **their own** keys. The README must name the provider and model, and say where
  the key goes (`.env`). **Never commit a real key.** The game must work fully **without** a key;
  only the AI opponent needs one.
- **Demo video:** 2 minutes or less, our own footage, no copyrighted music.
- Don't modify the Relate logo or mascot, and don't imply that Neo4j endorses us.
- Content stays clean (no offensive material).

### Judging (100 points)
Relate and connected context **30** (includes: judges can follow the setup and it runs as described) ·
Functionality **25** · Usefulness **20** · Documentation **15** · Creativity **10**.
→ It has to **run first time** from the README. Polish comes after that.

---

## Day plan (solo)

| Day | Build | Done when |
|---|---|---|
| **Dec 7** | Repo + workspaces, `fetch-wikidata.ts`, `data/graph.json`, `graph.ts` (load, neighbours, shortestPath, isValidMove, pickPair) | Tests pass: load completes, a known pair gets the correct par, pickPair returns par 3–5 |
| **Dec 8** | `game.ts` + `rooms.ts` + Socket.IO + REST | A test with 3 fake players plays a full round: invalid moves rejected, scores correct, `round:end` sent |
| **Dec 9** | React: lobby (create/join), race screen | Two browser tabs can race each other |
| **Dec 10** | Results screen (route graph + Cypher), 5-round game, polish. AI opponent **only if on schedule** | Full 5-round game works end to end |
| **Dec 11** | README, screenshots, demo video, Devpost submission | Fresh clone + README steps works on another machine |

Current status: **Day 3 done** (all four screens user-checked). Persistent store + README template done (8 Dec).
Explore mode done (user-checked, 8 Dec). First-time-judge audit fixes done (10 Dec, 5 commits: data, solo wording,
full walk in the results graph, copy, phone); fresh clone checked. 109 tests pass. Next: Day 4 (5-round game end to end, polish, AI opponent only
if on schedule). GitHub topics `relate` + `relate-neo4j-hackathon` set (gh CLI installed via winget, logged in as AviPant).
Workflow per screen: build → start `npm run dev` → give the user exact two-tab test steps → **wait for their OK** →
commit → push → update this status.
- [x] Landing + lobby (user-checked in two tabs). `web/`: Vite 8 + React 19 + Tailwind 4 (`@tailwindcss/vite`),
  `web/src/state.ts` (pure reducer + `screenOf()`, tested in `test/web-state.test.ts`), `web/src/game.tsx`
  (`GameProvider`: one socket, events → reducer, actions with acks, toast, auto-rejoin on every connect),
  `web/src/session.ts` (`sessionStorage` `{code, token, name}`; per tab = per player). Screen is derived from state.
  `npm run dev` = `scripts/dev.mjs` (server :3000 + Vite :5173, proxy `/api` + `/socket.io`); `npm start` builds `web/dist` first.
  `game:end` now carries `rounds: RoundSummary[]` (start/target/par per round).
- [x] Race screen (`web/src/components/race/`: Race.tsx = TopHud, RouteBar, PathTrail, CurrentCard, PlayersPanel, Feed;
  ConnectionStrip.tsx with REST search over all neighbours; MiniRoute.tsx hover-expand SVG). `round:you` now carries
  `links` (relationship per hop, `graph.relsBetween()`). lg+: exactly one screen tall, only the stage shrinks; checked in
  headless Edge at 1024×560 … 1920×1000 (no sideways scroll, labels visible). 74 tests pass.
- [x] Hallmark redesign, theme **Arcade** (see Design reference). Landing, lobby, race rebuilt; wiring untouched.
  `web/src/tokens.css` + `base.css` (Hallmark scaffold) + materials in `index.css` (stamp on line 1). Server now sends
  player colour **slots** `p1`…`p6` (`rooms.ts` COLORS), mapped by `playerColor()`. sloplint (render + kept): 28 FAIL / 4 REFLEX
  → 0 / 0 / 0 WARN; fresh-context finish review: 8 findings, 7 resolved, 1 partial. `.hallmark/` keeps the log + salt
  (screenshots are git-ignored). 74 tests pass. Note: Vite's watcher can miss `sed -i` edits on Windows; use the Edit tool or touch the file.
- [x] Hotter/colder + hint + cooldown + heat bars + partial points (user-checked in two tabs). Follow-ups also checked:
  hint disabled before the first hop (`hint_too_early`), hops/par in Chivo 900, clock in a fixed-height box (sticky top bar),
  offline banner moved to the bottom. Server: `graph.distance()`, `Game` runs track `hops` (taken), `away`, `heat`, `lastStepAt`, `hinted`;
  `heatOf()` / `heatLevel()` in `game.ts`; `round:hint` acks `{away}`; `RoundYou.heat/hint`, `RoundPosition.heat`,
  `RoundScore.away/nearBonus`, `MOVE_COOLDOWN_MS` 1000 / `SERVER_COOLDOWN_MS` 800. Web: feedback word (Bungee, the race
  screen's one display line) + `.fx--hotter/colder/win` (hard edges, <1 s, reduced motion = word and colour only;
  `--color-cold` is a status token), explainer once per game (`state.tip`/`showTip()`), `round:end`/`game:end` held
  1.2 s after your own arrival so the win plays. 83 tests pass. Note: this PC has Windows animation effects off, so
  browsers here report reduced motion (no movement); headless checks force motion on with `Emulation.setEmulatedMedia`.
- [x] Results screen + game-end screen (user-checked). `web/src/components/results/`: Results.tsx (shortest-route band,
  route graph, score bars out of 300 with penalties cut in ember, "N hops away when time ran out", Cypher with real params,
  route text per player), RouteGraph.tsx (react-force-graph-2d, lazy chunk; a fixed "metro map" layout, not a simulation:
  shortest route a straight line, each player's detours on their own lane, shared hops curved apart, labels shortened to
  fit; canvas colours resolved from the tokens via a 1x1 canvas, fresh probe per colour because base.css eases colour),
  Final.tsx (podium, round-by-round table, Play again / Leave), parts.tsx. Server: the last round's results also stay up
  10 s before `game:end`; `round:end` carries `serverNow` (added on every send, resync too), `nextAt` always set, and
  `links` ("from|to" → rels) for every hop on every route. Dev-only `ROUNDS` / `ROUND_SECONDS` env (in `.env.example`).
  Podium totals in Chivo 900. Race test: "play again" from a finished game.
- [x] Audit fixes (10 Dec): solo games read as solo (no podium or ranking, players panel hidden when alone); `round:end`
  carries `walks` (every place stood on), drawn dashed beyond the kept route; `round:you.more` ("All N connections");
  feed cleared per round; on phones the landing form, "This round" and a compact route bar come first. Repo name: six-degrees-race.
  Audit script lives in the scratchpad (headless Edge over CDP); it must kill its server and Edge synchronously.
- [x] Explore mode (user-checked): `/explore?from=Q…&to=Q…`, no game needed, linked from the landing page. No router:
  `web/src/nav.ts` (`navigate()`, `usePath()`); App.tsx renders the lazy `components/explore/Explore.tsx` on that path and
  skips its address-bar sync. `EntityPicker.tsx` = ARIA combobox over `/api/search`. Server: `graph.explore()` =
  shortestPath first, then `CYPHER.allShortestPaths` (`LIMIT $limit`, asks for 26, keeps 25, `more` flag), links per hop,
  timings; type `ExploreResult`. Graph draws route 1 + up to 6 alternative lanes (colours p1…p6); the list has all.
  RouteGraph: labels drawn in `onRenderFramePost` on solid paper boxes (no line runs through text; Results screen too),
  `highlight` prop dims the other routes (key entries and list rows are `.route-pick` toggle buttons: hover/focus
  previews, click pins, click again clears). Example pairs (README + Devpost): Lagaan→Zaheer Khan (Q843949→Q2508461),
  Satyajit Ray→Pataudi (Q8873→Q983454), Aamir Khan→Virat Kohli (Q9557→Q213854). Tests: `test/explore.test.ts`.
  Note: code piped through a bash heredoc into a JS template literal loses regex backslashes; check the result.

Day 2 (server):
- `shared/types.ts`: full Socket.IO contract (`ClientToServerEvents`, `ServerToClientEvents`, acks `{ok, error?}`,
  `RoomState`, `RoundStart` (+`serverNow`, `playing`), `RoundYou`, `RoundPosition`, `RoundEnd` (+`cypher`, `nodes`, `nextAt`),
  `GameEnd`, `RoundScore` breakdown, `ErrorCode`s). Added `room:leave` (approved). `round:hint`/`bot:add` answer `not_implemented`.
- `server/src/game.ts`: `Game` (pure; every call takes `now`) + `scoreRound()`.
- `server/src/rooms.ts`: `Rooms` (codes, join/leave, host handover, reconnect by token, 60 s grace, round + 10 s pause timers)
  with an injectable `Clock`.
- `server/src/index.ts`: `createServer(opts)` → Express REST (`/api/health`, `/api/node/:id/neighbours?q=&limit=`,
  `/api/search?q=`) + Socket.IO + serves `web/dist` (SPA fallback) if it exists. `npm start` / `npm run dev` run it on `PORT` (3000).
- `graph.search(q)` added (Cypher `toLower(n.name) CONTAINS $q`).
- Tests: `scoring`, `game` (fake clock), `race` (3 fake socket.io-client players on the real server; game time is a
  `ManualClock` from `test/harness.ts`, so nothing depends on machine speed), `api` (REST + static serving).
- Deps: express, socket.io; dev: socket.io-client, @types/express. `ws` under engine.io-client pinned ^8.23.1 via `overrides`.
- Stadiums restored (after Day 2): all 14 IPL home grounds are kept, each with a LOCATED_IN city (resolved by climbing Wikidata P131/P36/P276; Arun Jaitley Stadium → New Delhi via overrides). Stadiums are not in the pickPair pool. 65 tests pass.

Day 2 decisions (hops rule replaced on Day 3: hops = hops taken, undo counts; see Game rules). A round ends when all *connected* players finished or time is up.
Pair mix alternates per round from a random first value. Late joiners watch the current round and play from the next.
Host passes to the earliest-joined connected player on `room:leave` or after the 60 s grace; a refresh keeps host.
10 s results pause between rounds, then the next round starts automatically.

Day 1 (done, 6 Dec): 35 tests pass (`npm test`).

What exists, and decisions made on Day 1 that refine the brief above:
- Repo: github.com/AviPant/six-degrees-race (MIT, AviPant). Workspaces `shared` (`@sdr/shared`), `server` (`@sdr/server`), `web` (placeholder).
  The server runs through `tsx`; `tsc` only type-checks (`npm run typecheck`).
- `data/graph.json`: 3,282 nodes, 8,505 edges (re-fetched 10 Dec). `country` = "IN" for Indian cities, citizens (P27 India,
  British Raj, Dominion of India) and Indian-language films; the pickPair pool takes only those (+ IPL/India teams).
  Films carry `year`; names come from the English label, else the `mul` label (Wikidata keeps Sachin, Dhoni… only
  there), films from their English Wikipedia title, "(2008)"/"(film)" stripped. Nodes carry Wikidata `aliases`, stored
  in Relate as one `search` key (`searchKey()`), used by `/api/search` and neighbour search (SRK, Bombay, MSD).
  `data/overrides.json`: hand-checked IPL owner edges, each with a Wikipedia source. `npm run data:report` summarises the graph.
- `server/src/graph.ts`: `GameGraph.load()`, `neighbours()`, `shortestPath()`, `isValidMove()`, `viaHub()`, `pickPair()`,
  plus `CYPHER` (query text for the results screen).
- **Pair pool** (replaces "top ~500 by fame", because fame isn't comparable across kinds): top 180 film people +
  top 120 cricketers + top 120 films + IPL teams and the India national team + top 30 Indian cities, all with degree ≥ 3.
- **Category mix:** `pickPair({ cross })` asks for start and target in different (or the same) categories:
  Film, FilmPerson, Cricketer, Team, City. With no `cross`, a coin flip decides. `game.ts` should alternate it.
- **Hub rule:** a pair is rejected if *any* of its shortest routes passes through a node with degree > 150
  (Mumbai, India national cricket team). Checked with `allShortestPaths`.
- Wikidata IDs used: IPL `Q396412`, India national cricket team `Q1143793` (both looked up, not guessed).
