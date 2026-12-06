import { describe, expect, it } from "vitest";
import { scoreRound } from "../server/src/game";

const R = 90_000;
const base = { finished: true, par: 4, roundMs: R, hints: 0 };

describe("scoreRound", () => {
  it("at par with the whole clock left: 100 + 100 + 100", () => {
    expect(scoreRound({ ...base, hops: 4, msLeft: R })).toEqual({
      finished: true, hops: 4, par: 4, base: 100, parBonus: 100, overPar: 0, speedBonus: 100, hints: 0, total: 300,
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

  it("did not finish: 0", () => {
    expect(scoreRound({ ...base, finished: false, hops: 2, msLeft: R }).total).toBe(0);
  });
});
