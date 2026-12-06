import { describe, expect, it } from "vitest";
import { Database } from "@relate/relate";

describe("setup", () => {
  it("opens an in-memory Relate database and runs Cypher", () => {
    const conn = Database.open(":memory:").connect();
    conn.query("CREATE (:Entity {id: 'Q1'})-[:ACTED_IN]->(:Entity {id: 'Q2'})");
    const row = conn.query("MATCH (a:Entity {id: $id})-[r]-(b) RETURN b.id AS b, type(r) AS t", { id: "Q1" }).single();
    expect(row).toEqual({ b: "Q2", t: "ACTED_IN" });
  });
});
