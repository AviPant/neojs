# Ideas (not in scope yet)

Ideas noted here instead of being built. Pick up only after the day plan is on track.

- **Wikimedia pictures for entities.** Show a photo/poster on entity cards using each item's Wikidata image (P18) /
  film poster, served from Wikimedia Commons (check the licence per file and credit it). Fetch at data-build time and
  store the file name in `graph.json` so the game still runs offline (fall back to the coloured kind badge).
- **Duels mode.** Two players head-to-head over several rounds with a shared "health" bar: each round the slower or
  longer route loses points from their bar; the first to 0 loses. Needs a mode switch in the lobby and a different
  scoring/end condition in `game.ts`.
