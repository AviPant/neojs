import { describe, expect, it } from "vitest";
import { heatLevel, heatOf, scoreRound } from "../server/src/game";

const R = 90_000;
const base = { finished: true, par: 4, roundMs: R, hints: 0 };

describe("scoreRound", () => {
  it("at par with the whole clock left: 100 + 100 + 100", () => {
    expect(scoreRound({ ...base, hops: 4, msLeft: R })).toEqual({
      finished: true, hops: 4, par: 4, base: 100, parBonus: 100, overPar: 0, speedBonus: 100, hints: 0, away: 0, nearBonus: 0, total: 300,
    });
  });

  it("speed bonus is in proportion to time left", () => {
    expect(scoreRound({ ...base, hops: 4, msLeft: R / 2 }).speedBonus).toBe(50);
    expect(scoreRound({ ...base, hops: 4, msLeft: R / 3 }).speedBonus).toBe(33);
    expect(scoreRound({ ...base, hops: 4, msLeft: 0 }).speedBonus).toBe(0);
  });

  it("speed bonus stays within 0-100", () => {
    expect(scoreRound({ ...base, hops: 4, msLeft: R * 2 }).speedBonus).toBe(100);
    expect(scoreRound({ ...base, hops: 4, msLeft: -5000 }).speedBonus).toBe(0);
  });

  it("2 hops over par: no par bonus, -40", () => {
    const s = scoreRound({ ...base, hops: 6, msLeft: 0 });
    expect(s).toMatchObject({ parBonus: 0, overPar: -40, total: 60 });
  });

  it("each hint costs 20", () => {
    expect(scoreRound({ ...base, hops: 4, msLeft: 0, hints: 2 })).toMatchObject({ hints: -40, total: 160 });
  });

  it("never goes below 0", () => {
    const s = scoreRound({ ...base, hops: 12, msLeft: 0, hints: 2 }); // 100 - 160 - 40
    expect(s.total).toBe(0);
    expect(s.overPar).toBe(-160);
  });
});

describe("scoreRound: not finished (time ran out)", () => {
  const dnf = { ...base, finished: false, hops: 3, msLeft: 0 };

  it("1 hop away: 40, 2 hops away: 20, further: 0", () => {
    expect(scoreRound({ ...dnf, away: 1 })).toMatchObject({ finished: false, away: 1, nearBonus: 40, base: 0, speedBonus: 0, total: 40 });
    expect(scoreRound({ ...dnf, away: 2 })).toMatchObject({ away: 2, nearBonus: 20, total: 20 });
    expect(scoreRound({ ...dnf, away: 3 })).toMatchObject({ away: 3, nearBonus: 0, total: 0 });
    expect(scoreRound({ ...dnf, away: null })).toMatchObject({ away: null, nearBonus: 0, total: 0 }); // further than 6
  });

  it("hints still cost 20 each, and the total never goes below 0", () => {
    expect(scoreRound({ ...dnf, away: 1, hints: 1 })).toMatchObject({ nearBonus: 40, hints: -20, total: 20 });
    expect(scoreRound({ ...dnf, away: 2, hints: 2 })).toMatchObject({ nearBonus: 20, hints: -40, total: 0 });
  });

  it("no distance given: 0", () => {
    expect(scoreRound({ ...dnf }).total).toBe(0);
  });
});

describe("heat", () => {
  it("heatOf compares the distance before and after a step (null = far)", () => {
    expect(heatOf(3, 2)).toBe("hotter");
    expect(heatOf(2, 3)).toBe("colder");
    expect(heatOf(2, 2)).toBe("same");
    expect(heatOf(1, 0)).toBe("arrived");
    expect(heatOf(null, 6)).toBe("hotter");
    expect(heatOf(6, null)).toBe("colder");
    expect(heatOf(null, null)).toBe("same");
  });

  it("heatLevel: 5 when finished, 4 at 1 hop away, down to 0 at 5+ hops or far", () => {
    expect(heatLevel(0, true)).toBe(5);
    expect(heatLevel(1, false)).toBe(4);
    expect(heatLevel(2, false)).toBe(3);
    expect(heatLevel(4, false)).toBe(1);
    expect(heatLevel(5, false)).toBe(0);
    expect(heatLevel(6, false)).toBe(0);
    expect(heatLevel(null, false)).toBe(0);
  });
});
