# Six Degrees Race

A multiplayer race to connect two famous things (for example *Shah Rukh Khan → Satyajit Ray*)
by hopping along real relationships in a graph, built on [Relate](https://github.com/relatedb/relate).

> Work in progress for the Relate by Neo4j Hackathon. Setup, how to play and screenshots will follow.

## Data

The game graph lives in `data/graph.json` and is committed, so the game runs without internet access.
It has about 3,100 entities (people, films, IPL teams, cities, colleges) and 8,000 relationships.

- **Source:** [Wikidata](https://www.wikidata.org/), which is CC0 (public domain). Thank you to its editors.
- **Rebuild it:** `npm run data` runs `scripts/fetch-wikidata.ts`: one SPARQL query per category
  (Indian films with cast and directors, cricketers, IPL teams and their owners, home grounds and captains,
  people's birthplaces, colleges and spouses). Only well-known entities are kept (filtered on Wikipedia sitelinks),
  entities without an English name are dropped, and only the largest connected group is kept.
  `npm run data:report` prints a summary and some sample routes.
- **Hand-checked additions:** `data/overrides.json` adds relationships that are missing from Wikidata
  (IPL team owners, and the city of one stadium). Every line cites the English Wikipedia page that confirms it and the date it was checked.
  The fetch script applies these after the Wikidata queries.

## License

MIT, see [LICENSE](LICENSE).
