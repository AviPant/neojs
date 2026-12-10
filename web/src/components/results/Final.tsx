// Final standings: the top three on a podium, every round's points in one table, and the host's "Play again".
import { useState } from "react";
import { useGame } from "../../game";
import { Button, Swatch } from "../ui";
import { ScreenBar, whoIs } from "./parts";

const PLACE = ["1st", "2nd", "3rd"];

export default function Final() {
  const { state, actions } = useGame();
  const room = state.room!;
  const final = state.final!;
  const meId = state.me!.playerId;
  const isHost = room.hostId === meId;
  const [starting, setStarting] = useState(false);

  const board = final.leaderboard.map((e) => ({ ...e, who: whoIs(e.playerId, room.players, meId, e.name) }));
  // equal totals share a place
  const place = board.map((e) => board.findIndex((x) => x.total === e.total));
  const top = board[0];
  const tie = board.length > 1 && board[1]!.total === top?.total;
  const headline = !top ? "Game over" : board.length === 1 ? `You scored ${top.total}` : tie ? "A tie at the top" : top.who.me ? "You win" : `${top.who.name} wins`;
  const host = room.players.find((p) => p.id === room.hostId);

  // podium order on wide screens: 2nd, 1st, 3rd
  const podium = board.slice(0, 3).map((e, i) => ({ ...e, place: place[i]! }));
  const order = podium.length === 3 ? [podium[1]!, podium[0]!, podium[2]!] : podium.length === 2 ? [podium[1]!, podium[0]!] : podium;
  const height = ["sm:min-h-64", "sm:min-h-52", "sm:min-h-44"];

  const best = final.rounds.map((_, r) => Math.max(...board.map((e) => e.rounds[r] ?? -1)));
  // alone: no podium, no "best this round" (it would just mark your own scores)
  const solo = board.length === 1;
  const me = board[0];
  const bestRound = me ? Math.max(0, ...me.rounds.map((v) => v ?? 0)) : 0;

  const again = async () => {
    setStarting(true);
    const r = await actions.start();
    setStarting(false);
    actions.toastError(r);
  };

  return (
    <div className="flex min-h-full flex-col">
      <ScreenBar code={room.code} right="Final standings" />

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-4 py-8 sm:px-8">
        <h1 className="display split text-display">{headline}</h1>

        {solo && me && (
          <section aria-label="Your game" className="well crt flex flex-wrap items-end gap-x-10 gap-y-4 border-t-8 border-t-accent-2 p-5">
            <p className="flex items-end gap-2">
              <span className="text-[3.5rem] leading-none font-black tabular-nums text-accent-2">{me.total}</span>
              <span className="pb-1 text-sm font-bold text-ink-2">
                points from {final.rounds.length} {final.rounds.length === 1 ? "round" : "rounds"}
              </span>
            </p>
            <p className="flex items-end gap-2">
              <span className="text-3xl leading-none font-black tabular-nums">{bestRound}</span>
              <span className="pb-0.5 text-sm font-bold text-ink-2">best round, out of 300</span>
            </p>
          </section>
        )}

        {!solo && podium.length > 0 && (
          <ol aria-label="Podium" className={`grid items-end gap-4 ${["", "sm:grid-cols-1", "sm:grid-cols-2", "sm:grid-cols-3"][podium.length]}`}>
            {order.map((e) => (
              <li
                key={e.playerId}
                className={`well crt flex flex-col justify-end gap-3 border-t-8 p-5 ${height[e.place] ?? ""} ${e.place === 0 ? "order-first sm:order-none" : ""}`}
                style={{ borderTopColor: e.who.color }}
              >
                <p className="text-lg font-black text-ink-2">{PLACE[e.place]}</p>
                <div className="flex min-w-0 items-center gap-3">
                  <Swatch name={e.who.initial} color={e.who.color} size={36} />
                  <p className="min-w-0 truncate text-xl font-black">{e.who.name}</p>
                </div>
                <p className="flex items-end gap-2">
                  <span className={`text-[3.5rem] leading-none font-black tabular-nums ${e.place === 0 ? "text-accent-2" : "text-ink"}`}>{e.total}</span>
                  <span className="pb-1 text-sm font-bold text-ink-2">points</span>
                </p>
              </li>
            ))}
          </ol>
        )}

        <section aria-labelledby="rounds-head" className="well flex min-w-0 flex-col">
          <div className="border-b-2 border-rule px-4 py-3">
            <h2 id="rounds-head" className="text-lg">
              Round by round
            </h2>
          </div>
          <div className="scroll-thin relative overflow-x-auto">
            {/* room for round, pair and par, then about 5rem per player: one or two players fit a phone, more scroll */}
            <table className="w-full text-left text-sm" style={{ minWidth: `${15 + board.length * 5}rem` }}>
              <thead>
                <tr className="border-b-2 border-rule text-ink-2">
                  <th scope="col" className="px-4 py-2 font-bold">
                    Round
                  </th>
                  <th scope="col" className="px-4 py-2 font-bold">
                    From, to
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-bold">
                    Par
                  </th>
                  {board.map((e) => (
                    <th key={e.playerId} scope="col" className="px-4 py-2 text-right font-bold">
                      <span className="inline-flex items-center gap-2">
                        <span aria-hidden="true" className="size-3 shrink-0" style={{ background: e.who.color }} />
                        {e.who.name}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {final.rounds.map((r, i) => (
                  <tr key={r.round} className="border-b border-rule">
                    <td className="px-4 py-2 font-black tabular-nums">{r.round}</td>
                    <td className="px-4 py-2">
                      <span className="font-bold">{r.start.name}</span> <span className="text-muted">to</span>{" "}
                      <span className="font-bold">{r.target.name}</span>
                    </td>
                    <td className="px-4 py-2 text-right font-bold text-ink-2 tabular-nums">{r.par}</td>
                    {board.map((e) => {
                      const v = e.rounds[i];
                      const top = !solo && v !== null && v !== undefined && v === best[i] && v > 0;
                      return (
                        <td key={e.playerId} className={`px-4 py-2 text-right tabular-nums ${top ? "font-black text-accent" : "text-ink"}`}>
                          {v === null || v === undefined ? <span className="text-muted">didn’t play</span> : v}
                          {top && <span className="sr-only"> (best this round)</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={3} className="px-4 py-3 text-right font-black">
                    Total
                  </th>
                  {board.map((e) => (
                    <td key={e.playerId} className="px-4 py-3 text-right text-lg font-black tabular-nums">
                      {e.total}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
          {!solo && <p className="border-t-2 border-rule px-4 py-3 text-xs text-muted">Each round’s best score is in orange.</p>}
        </section>

        <div className="flex flex-wrap items-center gap-4">
          {isHost ? (
            <Button variant="primary" onClick={() => void again()} aria-busy={starting || undefined}>
              {starting ? "Starting…" : "Play again"}
            </Button>
          ) : (
            <p className="font-bold text-ink-2">Waiting for {host?.name ?? "the host"} to start a new game.</p>
          )}
          <Button onClick={() => void actions.leave()}>Leave room</Button>
        </div>
      </main>
    </div>
  );
}
