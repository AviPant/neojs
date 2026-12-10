// Search by name or alias (SRK, Shahrukh, Bombay, MS Dhoni), the Indian-only pair pool, and clean film names,
// on the real store.
import { describe, expect, it } from "vitest";
import { GameGraph, normalize, searchKey, squash } from "../server/src/graph";
import { readGraphJson } from "../server/src/store";

const graph = GameGraph.open("data/six-degrees.rl");
const data = readGraphJson();
const first = (q: string) => graph.search(q, 8)[0]?.name;
const names = (q: string) => graph.search(q, 8).map((e) => e.name);

describe("search key", () => {
  it("lower-cases, drops accents and keeps a squeezed copy", () => {
    expect(normalize("  Ráj   KAPOOR ")).toBe("raj kapoor");
    expect(squash("m.s. dhoni")).toBe("msdhoni");
    expect(searchKey("MS Dhoni", ["M.S. Dhoni", "Mahi"])).toBe("|ms dhoni|m.s. dhoni|mahi|msdhoni|mahi|");
  });
});

describe("search by name or alias", () => {
  it("finds people by the names fans use", () => {
    expect(first("srk")).toBe("Shah Rukh Khan");
    expect(first("shahrukh")).toBe("Shah Rukh Khan");
    expect(first("ms dhoni")).toBe("MS Dhoni");
    expect(first("msd")).toBe("MS Dhoni");
    expect(first("sachin")).toBe("Sachin Tendulkar");
    expect(first("khan")).toBe("Shah Rukh Khan");
  });

  it("finds places by their old names", () => {
    expect(names("bombay")).toContain("Mumbai");
    expect(first("bombay")).toBe("Mumbai"); // an exact alias, and far more famous than the film Bombay
  });

  it("searches a node's connections by alias too", () => {
    const kkr = graph.search("kolkata knight riders", 1)[0]!;
    expect(graph.neighbours(kkr.id, { q: "srk" }).map((n) => n.name)).toContain("Shah Rukh Khan");
  });

  it("refuses nothing odd: empty text, pipes", () => {
    expect(graph.search("   ")).toEqual([]);
    expect(graph.search("|")).toEqual([]);
  });
});

describe("the data", () => {
  it("has the most famous Indian film and cricket names", () => {
    const all = new Set(data.nodes.map((n) => n.name));
    for (const name of ["Sachin Tendulkar", "MS Dhoni", "Virat Kohli", "Yuvraj Singh", "Kareena Kapoor", "Ranbir Kapoor", "Shah Rukh Khan", "Amitabh Bachchan"])
      expect(all, name).toContain(name);
  });

  it("shows film titles without a year or (film) suffix, and keeps the year separately", () => {
    const films = data.nodes.filter((n) => n.kind === "Film");
    expect(films.filter((f) => /\(\d{4}|\(film\)/i.test(f.name))).toEqual([]);
    expect(films.filter((f) => f.year).length / films.length).toBeGreaterThan(0.95);
    expect(data.nodes.some((n) => n.name === "Kabhi Khushi Kabhie Gham")).toBe(true); // not its English translation
  });

  it("draws starts and targets only from Indian people, films and cities, and IPL/India teams", () => {
    for (const id of graph.pool) {
      const n = graph.getNode(id)!;
      if (n.kind === "Team") continue; // IPL teams and the India national team, by rule
      expect(n.country, `${n.name} (${n.kind})`).toBe("IN");
    }
    const famousForeigners = ["Barack Obama", "Arnold Schwarzenegger", "Steven Spielberg"];
    for (const id of graph.pool) expect(famousForeigners).not.toContain(graph.getNode(id)!.name);
  });
});
