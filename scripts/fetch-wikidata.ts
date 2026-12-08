/**
 * Builds data/graph.json from Wikidata (CC0).
 *
 *   npm run data            uses cached responses in scripts/.cache when present
 *   npm run data -- --fresh ignores the cache
 *
 * One SPARQL query per category, each with a LIMIT, one request at a time.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isRelType, type Entity, type GraphEdge, type GraphJson, type Kind, type RelType } from "../shared/types";

// ---------- settings ----------
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "data", "graph.json");
const CACHE = join(ROOT, "scripts", ".cache");
const ENDPOINT = "https://query.wikidata.org/sparql";
const USER_AGENT = "SixDegreesRace/0.1 (https://github.com/AviPant/six-degrees-race; Relate hackathon game)";
const FRESH = process.argv.includes("--fresh");

/** Minimum Wikipedia sitelinks ("fame") per category. Tuned for ~3,000–6,000 nodes. */
const MIN = {
  film: 12,
  actor: 10,
  director: 5,
  cricketer: 7, // Indian cricketers
  iplPlayer: 10, // any nationality, played for an IPL team
  team: 3,
  iplTeam: 10, // drops "2025 season" style items
  person: 10, // owners, captains, founders
  city: 20,
  college: 10,
  org: 5,
};

// Wikidata IDs, each checked with wbgetentities / wbsearchentities on 2026-12-06.
const WD = {
  human: "Q5",
  film: "Q11424",
  india: "Q668",
  cricketer: "Q12299841",
  ipl: "Q396412", // Indian Premier League
  humanSettlement: "Q486972",
  /** A "City" that is an instance of one of these (and not a settlement) is a region: dropped. */
  regions: [
    "Q10864048", // first-level administrative division (states)
    "Q13220204", // second-level administrative division
    "Q1149652", // district of India
    "Q6256", // country
    "Q3624078", // sovereign state
  ],
};

// ---------- SPARQL client ----------
type Row = Record<string, string | undefined>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sparql(name: string, query: string): Promise<Row[]> {
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, `${createHash("sha1").update(query).digest("hex").slice(0, 16)}.json`);
  if (!FRESH && existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as Row[];

  for (let attempt = 1; ; attempt++) {
    const t0 = Date.now();
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/sparql-results+json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "query=" + encodeURIComponent(query),
      signal: AbortSignal.timeout(90_000),
    }).catch((e: Error) => ({ ok: false, status: 0, statusText: e.message, headers: new Headers() }) as Response);

    if (res.ok) {
      const json = (await res.json()) as { results: { bindings: Record<string, { value: string }>[] } };
      const rows = json.results.bindings.map((b) => {
        const r: Row = {};
        for (const [k, v] of Object.entries(b)) r[k] = v.value.replace("http://www.wikidata.org/entity/", "");
        return r;
      });
      writeFileSync(file, JSON.stringify(rows));
      console.log(`  ${name}: ${rows.length} rows (${Date.now() - t0} ms)`);
      await sleep(1000); // be polite
      return rows;
    }
    const retryable = res.status === 0 || res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= 4) throw new Error(`${name}: HTTP ${res.status} ${res.statusText}`);
    const wait = Number(res.headers.get("retry-after")) * 1000 || 5000 * attempt;
    console.log(`  ${name}: HTTP ${res.status}, retrying in ${wait / 1000}s`);
    await sleep(wait);
  }
}

/** English label (or nothing) for ?x as ?xLabel, sitelinks as ?xLinks. */
const meta = (x: string) => `
  ?${x} wikibase:sitelinks ?${x}Links.
  OPTIONAL { ?${x} rdfs:label ?${x}Label. FILTER(LANG(?${x}Label) = "en") }`;
const values = (ids: Iterable<string>) => [...ids].map((id) => `wd:${id}`).join(" ");
function chunks<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

// ---------- graph builder ----------
const nodes = new Map<string, Entity>();
const edges = new Map<string, GraphEdge>();
let droppedNoLabel = 0;

/** Add a node from row fields ?x, ?xLabel, ?xLinks. Returns false if it was dropped. */
function addNode(r: Row, x: string, kind: Kind): boolean {
  const id = r[x];
  if (!id || !/^Q\d+$/.test(id)) return false;
  if (nodes.has(id)) {
    if (kind === "Person") nodes.get(id)!.kind = "Person"; // a person always wins
    return true;
  }
  const name = r[`${x}Label`]?.trim();
  if (!name || name === id || /^Q\d+$/.test(name)) {
    droppedNoLabel++;
    return false;
  }
  nodes.set(id, { id, name, kind, fame: Number(r[`${x}Links`] ?? 0) });
  return true;
}

function addEdge(s: string | undefined, t: string | undefined, type: RelType): void {
  if (!s || !t || s === t || !nodes.has(s) || !nodes.has(t)) return;
  if (type === "SPOUSE_OF" && t < s) [s, t] = [t, s]; // symmetric: store once
  edges.set(`${s}|${type}|${t}`, { s, t, type });
}

const idsOfKind = (k: Kind) => [...nodes.values()].filter((n) => n.kind === k).map((n) => n.id);

// ---------- categories ----------
async function films(): Promise<void> {
  const filmFilter = `?film wdt:P31 wd:${WD.film}; wdt:P495 wd:${WD.india}; wikibase:sitelinks ?fl. FILTER(?fl >= ${MIN.film})`;

  const directed = await sparql(
    "films + directors",
    `SELECT ?film ?filmLabel ?filmLinks ?dir ?dirLabel ?dirLinks WHERE {
       ${filmFilter} ${meta("film")}
       ?film wdt:P57 ?dir. ?dir wdt:P31 wd:${WD.human}. ${meta("dir")}
       FILTER(?dirLinks >= ${MIN.director})
     } LIMIT 8000`,
  );
  for (const r of directed) if (addNode(r, "film", "Film") && addNode(r, "dir", "Person")) addEdge(r.dir, r.film, "DIRECTED");

  const cast = await sparql(
    "film cast",
    `SELECT ?film ?filmLabel ?filmLinks ?actor ?actorLabel ?actorLinks WHERE {
       ${filmFilter} ${meta("film")}
       ?film wdt:P161 ?actor. ?actor wdt:P31 wd:${WD.human}. ${meta("actor")}
       FILTER(?actorLinks >= ${MIN.actor})
     } LIMIT 20000`,
  );
  for (const r of cast) if (addNode(r, "film", "Film") && addNode(r, "actor", "Person")) addEdge(r.actor, r.film, "ACTED_IN");
}

async function cricket(): Promise<void> {
  const rows = await sparql(
    "Indian cricketers + teams",
    `SELECT ?p ?pLabel ?pLinks ?team ?teamLabel ?teamLinks WHERE {
       ?p wdt:P106 wd:${WD.cricketer}; wdt:P27 wd:${WD.india}. ${meta("p")}
       FILTER(?pLinks >= ${MIN.cricketer})
       ?p wdt:P54 ?team. ${meta("team")}
       FILTER(?teamLinks >= ${MIN.team})
     } LIMIT 10000`,
  );
  for (const r of rows) if (addNode(r, "p", "Person") && addNode(r, "team", "Team")) addEdge(r.p, r.team, "PLAYS_FOR");

  const iplTeam = `?team wdt:P118 wd:${WD.ipl}; wikibase:sitelinks ?tl. FILTER(?tl >= ${MIN.iplTeam})`;

  const players = await sparql(
    "IPL players (all nationalities)",
    `SELECT ?p ?pLabel ?pLinks ?team ?teamLabel ?teamLinks WHERE {
       ${iplTeam} ${meta("team")}
       ?p wdt:P54 ?team; wdt:P31 wd:${WD.human}. ${meta("p")}
       FILTER(?pLinks >= ${MIN.iplPlayer})
     } LIMIT 10000`,
  );
  for (const r of players) if (addNode(r, "p", "Person") && addNode(r, "team", "Team")) addEdge(r.p, r.team, "PLAYS_FOR");

  // League node + PLAYS_IN, then owner / home ground / headquarters city / captain.
  const league = await sparql(
    "IPL league",
    `SELECT ?l ?lLabel ?lLinks ?team ?teamLabel ?teamLinks WHERE {
       VALUES ?l { wd:${WD.ipl} } ${meta("l")}
       ${iplTeam} ${meta("team")}
     } LIMIT 100`,
  );
  for (const r of league) if (addNode(r, "l", "League") && addNode(r, "team", "Team")) addEdge(r.team, r.l, "PLAYS_IN");

  const props = await sparql(
    "IPL team owners, grounds, cities, captains",
    `SELECT ?team ?teamLabel ?teamLinks ?prop ?v ?vLabel ?vLinks ?vHuman WHERE {
       ${iplTeam} ${meta("team")}
       VALUES ?prop { wdt:P127 wdt:P115 wdt:P159 wdt:P634 }
       ?team ?prop ?v. ${meta("v")}
       BIND(EXISTS { ?v wdt:P31 wd:${WD.human} } AS ?vHuman)
     } LIMIT 1000`,
  );
  for (const r of props) {
    if (!addNode(r, "team", "Team")) continue;
    const human = r.vHuman === "true";
    const links = Number(r.vLinks ?? 0);
    const prop = r.prop!.replace("http://www.wikidata.org/prop/direct/", "");
    if (prop === "P127") {
      if (links >= (human ? MIN.person : MIN.org) && addNode(r, "v", human ? "Person" : "Organisation")) addEdge(r.v, r.team, "OWNS");
    } else if (prop === "P115") {
      if (addNode(r, "v", "Stadium")) addEdge(r.team, r.v, "HOME_GROUND");
    } else if (prop === "P159") {
      if (links >= MIN.city && addNode(r, "v", "City")) addEdge(r.team, r.v, "BASED_IN");
    } else if (prop === "P634") {
      if (human && links >= MIN.person && addNode(r, "v", "Person")) addEdge(r.v, r.team, "CAPTAIN_OF");
    }
  }

  // Founders of the organisations that own teams (e.g. a production company → its founders).
  const orgs = idsOfKind("Organisation");
  if (orgs.length) {
    const founders = await sparql(
      "owner organisation founders",
      `SELECT ?org ?orgLabel ?orgLinks ?f ?fLabel ?fLinks WHERE {
         VALUES ?org { ${values(orgs)} } ${meta("org")}
         ?org wdt:P112 ?f. ?f wdt:P31 wd:${WD.human}. ${meta("f")}
         FILTER(?fLinks >= ${MIN.person})
       } LIMIT 500`,
    );
    for (const r of founders) if (addNode(r, "org", "Organisation") && addNode(r, "f", "Person")) addEdge(r.f, r.org, "FOUNDED");
  }
}

/** Birthplace, education and spouse for every person collected so far. */
async function people(): Promise<void> {
  const persons = idsOfKind("Person");
  const batches = chunks(persons, 250);
  for (const [i, batch] of batches.entries()) {
    const rows = await sparql(
      `people ${i + 1}/${batches.length}`,
      `SELECT ?p ?prop ?v ?vLabel ?vLinks WHERE {
         VALUES ?p { ${values(batch)} }
         VALUES ?prop { wdt:P19 wdt:P69 wdt:P26 }
         ?p ?prop ?v. ${meta("v")}
       } LIMIT 5000`,
    );
    for (const r of rows) {
      const prop = r.prop!.replace("http://www.wikidata.org/prop/direct/", "");
      const links = Number(r.vLinks ?? 0);
      if (prop === "P19" && links >= MIN.city) {
        if (addNode(r, "v", "City")) addEdge(r.p, r.v, "BORN_IN");
      } else if (prop === "P69" && links >= MIN.college) {
        if (addNode(r, "v", "College")) addEdge(r.p, r.v, "STUDIED_AT");
      } else if (prop === "P26") {
        addEdge(r.p, r.v, "SPOUSE_OF"); // only between people already in the graph
      }
    }
  }
}

/**
 * Birthplaces are sometimes a state or country ("Gujarat", "Barbados"): drop those "cities".
 * Then record each real city's country (ISO code) so the pair picker can prefer Indian cities.
 */
async function cleanCities(): Promise<void> {
  const cities = idsOfKind("City");
  const regions = new Set<string>();
  for (const [i, batch] of chunks(cities, 300).entries()) {
    const rows = await sparql(
      `non-city regions ${i + 1}`,
      `SELECT DISTINCT ?v WHERE {
         VALUES ?v { ${values(batch)} }
         FILTER NOT EXISTS { ?v wdt:P31/wdt:P279* wd:${WD.humanSettlement} }
         VALUES ?region { ${values(WD.regions)} }
         ?v wdt:P31/wdt:P279* ?region.
       } LIMIT 1000`,
    );
    for (const r of rows) regions.add(r.v!);
  }
  if (regions.size) console.log(`  dropping ${regions.size} regions labelled as cities: ` +
    [...regions].map((id) => nodes.get(id)!.name).join(", "));
  removeNodes(regions);

  for (const [i, batch] of chunks(idsOfKind("City"), 300).entries()) {
    const rows = await sparql(
      `city countries ${i + 1}`,
      `SELECT ?v ?iso WHERE { VALUES ?v { ${values(batch)} } ?v wdt:P17 ?c. ?c wdt:P297 ?iso. } LIMIT 3000`,
    );
    for (const r of rows) {
      const n = nodes.get(r.v!);
      // A city can list several countries (historic ones too); India wins if present.
      if (n && (!n.country || r.iso === "IN")) n.country = r.iso;
    }
  }
}

/**
 * Every stadium (they're all IPL home grounds) → its city. Wikidata often gives a district, tehsil
 * or ward instead, so climb "located in" (P131) up to 3 levels, also try each level's capital (P36)
 * and "location" (P276), and take the nearest real settlement. Two small queries: candidates, then
 * their details (one combined query times out). Stadiums that already have a city (from overrides) are skipped.
 */
async function stadiumCities(): Promise<void> {
  const hasCity = new Set([...edges.values()].filter((e) => e.type === "LOCATED_IN").map((e) => e.s));
  const ids = idsOfKind("Stadium").filter((id) => !hasCity.has(id));
  if (!ids.length) return;

  const cand = await sparql(
    "stadium city candidates",
    `SELECT ?s ?c ?depth WHERE {
       VALUES ?s { ${values(ids)} }
       { ?s wdt:P131 ?c. BIND(1 AS ?depth) } UNION { ?s wdt:P276 ?c. BIND(1 AS ?depth) }
       UNION { ?s wdt:P131/wdt:P131 ?c. BIND(2 AS ?depth) } UNION { ?s wdt:P131/wdt:P36 ?c. BIND(2 AS ?depth) }
       UNION { ?s wdt:P131/wdt:P131/wdt:P131 ?c. BIND(3 AS ?depth) } UNION { ?s wdt:P131/wdt:P131/wdt:P36 ?c. BIND(3 AS ?depth) }
     } LIMIT 2000`,
  );
  const cids = [...new Set(cand.map((r) => r.c!).filter((c) => /^Q\d+$/.test(c)))];
  if (!cids.length) return;
  const details = await sparql(
    "stadium city details",
    `SELECT ?c ?cLabel ?cLinks ?settlement WHERE {
       VALUES ?c { ${values(cids)} } ${meta("c")}
       BIND(EXISTS { ?c wdt:P31/wdt:P279* wd:${WD.humanSettlement} } AS ?settlement)
     } LIMIT 2000`,
  );
  const info = new Map(details.map((r) => [r.c!, r]));

  for (const s of ids) {
    const options = cand
      .filter((r) => r.s === s && info.get(r.c!)?.settlement === "true" && Number(info.get(r.c!)?.cLinks) >= MIN.city)
      .sort(
        (a, b) =>
          Number(a.depth) - Number(b.depth) ||
          Number(nodes.get(b.c!)?.kind === "City") - Number(nodes.get(a.c!)?.kind === "City") ||
          Number(info.get(b.c!)!.cLinks) - Number(info.get(a.c!)!.cLinks),
      );
    const best = options[0];
    if (best && addNode(info.get(best.c!)!, "c", "City")) addEdge(s, best.c, "LOCATED_IN");
    else console.warn(`  no city found for ${nodes.get(s)?.name} (${s}); add one to data/overrides.json`);
  }
}

/** Colleges → the city they're in (only cities already in the graph). */
async function places(): Promise<void> {
  const ids = idsOfKind("College");
  for (const [i, batch] of chunks(ids, 300).entries()) {
    const rows = await sparql(
      `places ${i + 1}`,
      `SELECT ?x ?v WHERE { VALUES ?x { ${values(batch)} } ?x wdt:P131 ?v. } LIMIT 3000`,
    );
    for (const r of rows) if (nodes.get(r.v!)?.kind === "City") addEdge(r.x, r.v, "LOCATED_IN");
  }
}

/** Nodes named in data/overrides.json: hand-checked, so never pruned as dead ends. */
const pinned = new Set<string>();

interface Override {
  s: string;
  sName: string;
  type: RelType;
  t: string;
  tName: string;
  source: string;
  checked: string;
}

/** Hand-checked edges missing from Wikidata (each with a Wikipedia source). */
async function overrides(): Promise<void> {
  const file = join(ROOT, "data", "overrides.json");
  if (!existsSync(file)) return;
  const list = (JSON.parse(readFileSync(file, "utf8")) as { edges: Override[] }).edges;
  for (const o of list) {
    if (!/^Q\d+$/.test(o.s) || !/^Q\d+$/.test(o.t)) throw new Error(`overrides: bad QID in ${JSON.stringify(o)}`);
    if (!isRelType(o.type)) throw new Error(`overrides: unknown type ${o.type}`);
    if (!o.source?.startsWith("https://en.wikipedia.org/wiki/")) throw new Error(`overrides: ${o.sName} needs a Wikipedia source URL`);
  }

  const missing = [...new Set(list.flatMap((o) => [o.s, o.t]))].filter((id) => !nodes.has(id));
  if (missing.length) {
    const rows = await sparql(
      "override entities",
      `SELECT ?x ?xLabel ?xLinks ?xHuman WHERE {
         VALUES ?x { ${values(missing)} } ${meta("x")}
         BIND(EXISTS { ?x wdt:P31 wd:${WD.human} } AS ?xHuman)
       } LIMIT 500`,
    );
    for (const r of rows) {
      if (list.some((o) => o.t === r.x)) throw new Error(`overrides: target ${r.x} is not in the graph`);
      addNode(r, "x", r.xHuman === "true" ? "Person" : "Organisation");
    }
  }

  let added = 0;
  for (const o of list) {
    for (const [id, name] of [[o.s, o.sName], [o.t, o.tName]] as const) {
      const n = nodes.get(id);
      if (!n) throw new Error(`overrides: ${name} (${id}) could not be added`);
      if (n.name !== name) console.warn(`  overrides: ${id} is "${n.name}" on Wikidata, file says "${name}"`);
      pinned.add(id);
    }
    const before = edges.size;
    addEdge(o.s, o.t, o.type);
    if (edges.size > before) added++;
  }
  console.log(`  overrides: ${added} of ${list.length} edges added (others already on Wikidata)`);
}

/** Films with the same English name get their year appended, e.g. "Don (1978)". */
async function disambiguateFilms(): Promise<void> {
  const byName = new Map<string, Entity[]>();
  for (const n of nodes.values()) {
    if (n.kind !== "Film") continue;
    const l = byName.get(n.name) ?? [];
    l.push(n);
    byName.set(n.name, l);
  }
  const dupes = [...byName.values()].filter((l) => l.length > 1).flat();
  if (!dupes.length) return;
  const rows = await sparql(
    "film years",
    `SELECT ?f (MIN(YEAR(?d)) AS ?year) WHERE { VALUES ?f { ${values(dupes.map((d) => d.id))} } ?f wdt:P577 ?d. }
     GROUP BY ?f LIMIT 2000`,
  );
  const year = new Map(rows.map((r) => [r.f!, r.year]));
  for (const n of dupes) if (year.get(n.id)) n.name = `${n.name} (${year.get(n.id)})`;
}

// ---------- clean-up ----------
function degrees(): Map<string, number> {
  const d = new Map<string, number>();
  for (const e of edges.values()) {
    d.set(e.s, (d.get(e.s) ?? 0) + 1);
    d.set(e.t, (d.get(e.t) ?? 0) + 1);
  }
  return d;
}

function removeNodes(drop: Set<string>): void {
  for (const id of drop) nodes.delete(id);
  for (const [k, e] of edges) if (drop.has(e.s) || drop.has(e.t)) edges.delete(k);
}

/**
 * Places and organisations with a single link are dead ends that add nothing: remove them.
 * Kept anyway: hand-checked override nodes, stadiums that are a team's home ground, and those stadiums' cities.
 */
function pruneDeadEnds(): number {
  const prunable = new Set<Kind>(["City", "College", "Stadium", "Organisation"]);
  const homeGrounds = new Set([...edges.values()].filter((e) => e.type === "HOME_GROUND").map((e) => e.t));
  const groundCities = new Set([...edges.values()].filter((e) => e.type === "LOCATED_IN" && homeGrounds.has(e.s)).map((e) => e.t));
  const keep = (id: string) => pinned.has(id) || homeGrounds.has(id) || groundCities.has(id);
  let total = 0;
  for (;;) {
    const d = degrees();
    const drop = new Set(
      [...nodes.values()]
        .filter((n) => prunable.has(n.kind) && !keep(n.id) && (d.get(n.id) ?? 0) <= 1)
        .map((n) => n.id),
    );
    if (!drop.size) return total;
    total += drop.size;
    removeNodes(drop);
  }
}

/** Keep only the largest connected group, so every pair of nodes has a path. */
function keepLargestComponent(): number {
  const adj = new Map<string, string[]>();
  for (const e of edges.values()) {
    (adj.get(e.s) ?? adj.set(e.s, []).get(e.s)!).push(e.t);
    (adj.get(e.t) ?? adj.set(e.t, []).get(e.t)!).push(e.s);
  }
  const seen = new Set<string>();
  let best: string[] = [];
  for (const id of nodes.keys()) {
    if (seen.has(id)) continue;
    const comp = [id];
    seen.add(id);
    for (let i = 0; i < comp.length; i++)
      for (const nb of adj.get(comp[i]!) ?? []) if (!seen.has(nb)) (seen.add(nb), comp.push(nb));
    if (comp.length > best.length) best = comp;
  }
  const keep = new Set(best);
  const drop = new Set([...nodes.keys()].filter((id) => !keep.has(id)));
  removeNodes(drop);
  return drop.size;
}

// ---------- main ----------
async function main(): Promise<void> {
  console.log(`Fetching from Wikidata${FRESH ? " (fresh)" : " (cache allowed)"}...`);
  await films();
  await cricket();
  await people();
  await places();
  await overrides();
  await stadiumCities();
  await cleanCities(); // after every city is in: drop regions, set countries
  await disambiguateFilms();

  const before = nodes.size;
  const pruned = pruneDeadEnds();
  const offMain = keepLargestComponent();

  const graph: GraphJson = {
    nodes: [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id)),
    edges: [...edges.values()].sort((a, b) => (a.s + a.type + a.t).localeCompare(b.s + b.type + b.t)),
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(graph, null, 0).replace(/\},\{/g, "},\n{"));

  console.log(`\nCollected ${before} nodes; dropped ${droppedNoLabel} without an English label, ` +
    `${pruned} dead-end places/orgs, ${offMain} outside the main group.`);
  console.log(`Wrote ${OUT}: ${graph.nodes.length} nodes, ${graph.edges.length} edges.`);
  if (graph.nodes.length < 3000 || graph.nodes.length > 6000)
    console.warn(`WARNING: ${graph.nodes.length} nodes is outside the 3,000-6,000 target; adjust MIN.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
