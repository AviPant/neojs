import type { NeighbourRel, RelType } from "@sdr/shared/types";

/** How a relationship reads from where you stand: [outgoing, incoming]. */
const PHRASES: Record<RelType, [string, string]> = {
  ACTED_IN: ["acted in", "cast"],
  DIRECTED: ["directed", "directed by"],
  BORN_IN: ["born in", "birthplace of"],
  STUDIED_AT: ["studied at", "alumni"],
  SPOUSE_OF: ["married to", "married to"],
  PLAYS_FOR: ["played for", "player"],
  CAPTAIN_OF: ["captained", "captain"],
  OWNS: ["owns", "owned by"],
  HOME_GROUND: ["home ground", "home of"],
  LOCATED_IN: ["located in", "home to"],
  BASED_IN: ["based in", "home of"],
  PLAYS_IN: ["plays in", "team"],
  FOUNDED: ["founded", "founded by"],
  WORKED_AT: ["worked at", "employee"],
};

export function relPhrase(r: NeighbourRel): string {
  const p = PHRASES[r.type];
  return p ? p[r.outgoing ? 0 : 1] : r.type.toLowerCase().replace(/_/g, " ");
}

/** All relationships on one link, e.g. "acted in · directed". */
export function relsPhrase(rels: NeighbourRel[] | undefined): string {
  if (!rels?.length) return "";
  return [...new Set(rels.map(relPhrase))].join(" · ");
}
