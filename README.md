# Six Degrees Race

A multiplayer race to connect two famous things, for example *Shah Rukh Khan* to *Satyajit Ray*, by hopping along
real relationships in a graph. The graph checks every hop, tells you after each one whether you got hotter or colder,
and at the end of the round shows the shortest route it knew all along. Built on [Relate](https://github.com/relatedb/relate)
for the Relate by Neo4j Hackathon.

**Play online:** [six-degrees-race.onrender.com](https://six-degrees-race.onrender.com) (no install; share the room
link with friends). It runs on a free server that sleeps when nobody is playing, so the first visit can take about
30 to 60 seconds to wake it up. To run it yourself, see [Setup and run](#setup-and-run) below.

## Use case

"Six degrees" is a game people already play in their heads: how is this actor connected to that cricketer? It is
also exactly the question a graph database answers best, and the answer is usually surprising
(Shah Rukh Khan *owns* Kolkata Knight Riders, *based in* Kolkata, the *birthplace of* Satyajit Ray: 3 hops).

Six Degrees Race turns that into a party game for 1 to 6 players in a browser:

- Everyone gets the same start and target. Par is the length of the shortest path between them (3 to 5 hops).
- You hop from entity to entity along real relationships (acted in, directed, born in, owns, plays for, home ground…).
  The server checks every hop against the graph, so nobody can cheat.
- After every hop you hear "hotter", "same" or "colder": the graph measured your distance to the target again.
- After 90 seconds, the results show everyone's route against the shortest one, and the Cypher query that found it.

No second player? **Explore mode** (the "Explore the graph" link on the landing page, or `/explore`) answers the
question directly: pick any two names, and it shows the shortest route, every other route just as short, and the
Cypher that found them. Try:

- [Lagaan to Zaheer Khan](http://localhost:3000/explore?from=Q843949&to=Q2508461): the cricket film's director was
  born in Kolhapur, the birthplace of Sagarika Ghatge, who married Zaheer Khan (4 hops, the only route).
- [Satyajit Ray to Mansoor Ali Khan Pataudi](http://localhost:3000/explore?from=Q8873&to=Q983454): Ray directed
  *Devi*, starring Sharmila Tagore, who married the India captain (3 hops, and 5 routes that short).
- [Aamir Khan to Virat Kohli](http://localhost:3000/explore?from=Q9557&to=Q213854): *PK*, co-starring Anushka Sharma,
  married to Virat Kohli (3 hops).

It is a fun way to explore how connected Indian cinema and cricket are, and it makes graph traversal something
you can feel rather than read about.

## How it uses Relate

### Mode

**Single file, read-only.** The whole graph is one Relate file, [`data/six-degrees.rl`](data/six-degrees.rl), embedded
in the Node.js server through the `@relate/relate` package:

```ts
const db = Database.open("data/six-degrees.rl", { readOnly: true });
```

### Why this mode

- **The graph never changes during play.** Players only read it: neighbours, "is this hop a real edge?",
  and shortest paths. Read-only makes that a guarantee, not a convention (writes are refused; a test checks it).
- **One committed file, nothing to set up.** Judges and players need no database server, no internet and no load step.
  Clone, install, start.
- **Fast start.** Opening the file takes about 60 ms, with the index already in it; loading the same graph from JSON
  into memory took about 1.5 s. The server's whole startup, including choosing which entities can be picked as pairs,
  is now under a second.
- **Any number of readers.** A read-only `.rl` file can be opened by many processes at once, so you can explore it with
  the `relate` CLI (below) while the game is running, and the test workers share it too.

The file is built from `data/graph.json` by `npm run data:build` (`scripts/build-store.ts`): it creates the index,
writes the nodes and typed relationships in `UNWIND` batches, adds a small `:Meta` node with a hash of the source,
then reopens the file read-only in a fresh process to check it. A test fails if `graph.json` changes without the
store being rebuilt.

### What the graph models

```
(:Entity {id, name, kind, fame, country})
```

- `id`: the Wikidata ID (for example `Q9535`), indexed (`CREATE INDEX entity_id FOR (n:Entity) ON (n.id)`).
- `kind`: Person, Film, Team, City, Stadium, League, College or Organisation.
- `fame`: its number of Wikimedia sitelinks (roughly, how many Wikipedias have a page on it), used to pick well-known pairs.
- `country`: `IN` for Indian cities, Indian citizens and Indian-language films (other cities get their own ISO code).
  Only `IN` people, films and cities are picked as a start or target; anyone can appear along a route.
- `year`: a film's release year, to tell apart films with the same title (*Don*, 1978 and 2006).
- `search`: the name and its aliases from Wikidata in lower case (`|shah rukh khan|srk|shahrukh khan|…|`), so
  searching "SRK", "Bombay" or "MS Dhoni" finds what people mean.

Relationship types: `ACTED_IN`, `DIRECTED`, `BORN_IN`, `STUDIED_AT`, `SPOUSE_OF`, `PLAYS_FOR`, `CAPTAIN_OF`, `OWNS`,
`HOME_GROUND`, `LOCATED_IN`, `BASED_IN`, `PLAYS_IN`, `FOUNDED`, `WORKED_AT`. Each is stored once and traversed in
either direction. 3,282 entities and 8,505 relationships, Indian films, actors, directors, cricketers, IPL teams,
their owners and home grounds, cities and colleges.

What the game asks Relate (all plain Cypher, in [`server/src/graph.ts`](server/src/graph.ts)):

| Question | Cypher |
|---|---|
| What can I hop to from here? | `MATCH (n:Entity {id: $id})-[r]-(m:Entity) RETURN m…, type(r), startNode(r) = n` |
| Is this hop real? (every move) | `MATCH (a:Entity {id: $from})-[r]-(b:Entity {id: $to}) RETURN count(r) > 0` |
| Par, and hotter/colder after every hop | `MATCH p = shortestPath((a:Entity {id: $from})-[*..6]-(b:Entity {id: $to})) RETURN …, length(p)` |
| Explore mode: every route as short as the shortest | `MATCH p = allShortestPaths((a:Entity {id: $from})-[*..6]-(b:Entity {id: $to})) RETURN [n IN nodes(p) \| n.id] LIMIT $limit` |
| Is this a fair pair? (no route through a giant hub) | `allShortestPaths(…)` with `any(n IN nodes(p) WHERE n.id IN $hubs)` |
| Which entities can be picked? | `COUNT { (n)--() }` degree filters, per category |

The results screen and Explore mode show the queries with their real parameters (Explore also shows how many
milliseconds Relate took), so you can see Relate doing the work.

## Setup and run

Needs [Node.js](https://nodejs.org/) 20.19 or newer (22 LTS recommended). Nothing else: Relate is embedded and the
graph is in the repository.

```
git clone https://github.com/AviPant/six-degrees-race.git && cd six-degrees-race
npm install
npm start
```

Newer npm versions may warn that an install script for `koffi` (the native bridge Relate's Node package uses) was
skipped. You can ignore it: its native files ship prebuilt, and the game and all tests run without that script.

`npm start` builds the web app and starts the server. Open **http://localhost:3000**, type a name, create a room
and share the link (or open a second tab to race yourself). To use another port, copy `.env.example` to `.env` and
set `PORT`.

Other commands:

| Command | What it does |
|---|---|
| `npm test` | All tests: graph queries on the real store, scoring, full races with fake players |
| `npm run dev` | Server and web app with hot reload (open http://localhost:5173) |
| `npm run data` | Re-fetch the graph from Wikidata, then rebuild the store (needs internet) |
| `npm run data:build` | Rebuild `data/six-degrees.rl` from `data/graph.json` (skips when it is up to date) |

## Where the data lives

- **`data/six-degrees.rl`**: the Relate store the game runs on (single file, about 2.2 MB, committed).
  The server opens it read-only at startup.
- **`data/graph.json`**: the same graph as plain JSON, the source the store is built from.
- **`data/overrides.json`**: a few hand-checked relationships missing from Wikidata (IPL team owners and one
  stadium's city). Each cites the English Wikipedia page that confirms it and the date it was checked.
  `npm run data` merges them into `graph.json`; the build step checks that every one of them is in the store.
- **Source:** [Wikidata](https://www.wikidata.org/), CC0 (public domain). Thank you to its editors.
  `scripts/fetch-wikidata.ts` sends one SPARQL query per category, keeps only well-known entities (filtered on
  Wikipedia sitelinks) and the largest connected group. `npm run data:report` prints a summary and sample routes.
- **Game state** (rooms, players, scores) lives in the server's memory only and is gone when it stops.

## Explore the graph yourself

Install the Relate CLI ([install guide](https://relatedb.ai/docs/get-started/install)):

```
# Windows (PowerShell)
irm https://relatedb.ai/install.ps1 | iex

# macOS and Linux
curl -sSfL https://relatedb.ai/install.sh | bash
```

The installer adds `relate` to your PATH, but a terminal that was already open won't see it: open a new one (in
VS Code, restart VS Code itself; a new terminal tab inside it still has the old PATH). Then run these from the
repository folder. They work the same in PowerShell and bash, and they
are safe to run while the game is running. Always pass `--read-only`: a `.rl` file can't be opened for writing
while the game server has it open.

**What's in the store** (no open needed: 3,283 nodes are the 3,282 entities plus the one `:Meta` node):

```
relate info --database data/six-degrees.rl
```

**A shortest path**, the same query the game uses for par:

```
relate query --read-only --mode table -d data/six-degrees.rl "MATCH p = shortestPath((a:Entity {name: 'Shah Rukh Khan'})-[*..6]-(b:Entity {name: 'Satyajit Ray'})) RETURN [n IN nodes(p) | n.name] AS route, [r IN relationships(p) | type(r)] AS links, length(p) AS hops"
```

```
| ["Shah Rukh Khan", "Kolkata Knight Riders", "Kolkata", "Satyajit Ray"] | ["OWNS", "BASED_IN", "BORN_IN"] | 3 |
```

**The most connected entities** (the game keeps routes away from the top two, so rounds stay fair):

```
relate query --read-only --mode table -d data/six-degrees.rl "MATCH (n:Entity) RETURN n.name AS name, n.kind AS kind, COUNT { (n)--() } AS links ORDER BY links DESC LIMIT 10"
```

**What kinds of things are in the graph:**

```
relate query --read-only --mode table -d data/six-degrees.rl "MATCH (n:Entity) RETURN n.kind AS kind, count(*) AS entities ORDER BY entities DESC"
```

**Everything one hop from a place** (swap in any name):

```
relate query --read-only --mode table -d data/six-degrees.rl "MATCH (n:Entity {name: 'Eden Gardens'})-[r]-(m:Entity) RETURN type(r) AS relationship, m.name AS name, m.kind AS kind"
```

Tested with Relate CLI 1.5.0 (the same version as the `@relate/relate` package the game uses), in Windows PowerShell
5.1 and Git Bash. The CLI collects anonymous usage metrics; `relate telemetry off` turns that off.

## How to play

1. One player creates a room and shares the link or the 4-character code. Up to 6 players join, then the host starts.
2. Each of the 5 rounds lasts 90 seconds. Everyone gets the same start and target.
3. Pick a connection to hop to (or search all of them). After each hop you see hotter, same or colder.
   Undo goes back one hop, and it counts as a hop. A hint (−20) tells you your exact distance.
4. Points per round: finishing 100, matching par +100, speed up to +100, −20 per hop over par, −20 per hint.
   Not finished: 1 hop away earns 40, 2 hops away 20.
5. Between rounds you see everyone's route on one graph against the shortest one. Most points after 5 rounds wins.

Explore mode needs no room: open "Explore the graph" on the landing page, type two names (suggestions appear after
two letters; arrow keys and Enter work), or press "Surprise me" for a fair pair from the game's own picker. The
address bar keeps the pair, so you can share a result.

## Third-party tools and data

- [Relate](https://github.com/relatedb/relate) (`@relate/relate`, Apache 2.0): the embedded graph database.
- [Wikidata](https://www.wikidata.org/) (CC0): all entities and relationships.
- [Express](https://expressjs.com/) and [Socket.IO](https://socket.io/): the server and real-time play.
- [React](https://react.dev/), [Vite](https://vite.dev/), [Tailwind CSS](https://tailwindcss.com/),
  [react-force-graph-2d](https://github.com/vasturiano/react-force-graph): the web app and the results graph.
- [Vitest](https://vitest.dev/) and [tsx](https://tsx.is/): tests and running TypeScript.
- Fonts from [Google Fonts](https://fonts.google.com/) (Open Font License): Bungee, Chivo, Silkscreen.

No API key is needed: the game works fully offline once installed.

## AI tools used

Built with **Claude Code** (Anthropic's coding agent) and **Claude**: planning, code, tests and this README, with every
step reviewed and play-tested by the author.

## License

MIT, see [LICENSE](LICENSE). Not affiliated with or endorsed by Neo4j.
