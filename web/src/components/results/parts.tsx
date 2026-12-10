// Pieces shared by the round results and the final standings.
import type { ReactNode } from "react";
import type { NeighbourRel, PlayerInfo, RoundScore } from "@sdr/shared/types";
import { relsPhrase } from "../../rels";
import { Brand, Logo, playerColor } from "../ui";

/** The top bar: wordmark and room on the left, one figure in the middle, a label on the right. */
export function ScreenBar({ code, figure, figureLabel, right }: { code: string; figure?: ReactNode; figureLabel?: string; right: ReactNode }) {
  return (
    <header className="sticky top-0 z-30 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 border-b-2 border-rule bg-paper px-4 py-2.5 sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <span className="hidden lg:inline">
          <Brand />
        </span>
        <span className="lg:hidden">
          <Logo />
        </span>
        <span className="tag hidden sm:inline-flex">Room {code}</span>
      </div>
      {figure !== undefined ? (
        <div role="timer" aria-label={figureLabel} className="figure flex h-14 items-center rounded-card px-3 text-5xl text-accent-2">
          {figure}
        </div>
      ) : (
        <span />
      )}
      <div className="text-right text-sm font-bold text-ink-2">{right}</div>
    </header>
  );
}

export interface Who {
  id: string;
  name: string;
  color: string;
  me: boolean;
  /** the real name, for the swatch letter (name is "You" for you) */
  initial: string;
}

/** Name and colour for a player id; someone who left the room keeps a neutral colour. */
export function whoIs(id: string, players: PlayerInfo[], meId: string, fallbackName?: string): Who {
  const p = players.find((x) => x.id === id);
  const real = p?.name ?? fallbackName ?? "A player who left";
  return { id, name: id === meId ? "You" : real, initial: real, color: playerColor(p?.color ?? "", id === meId), me: id === meId };
}

/** A route written out, the way the score line reads: name, how it connects, name… */
export function RouteText({ ids, names, link, className = "" }: { ids: string[]; names: Record<string, string>; link: (a: string, b: string) => NeighbourRel[] | undefined; className?: string }) {
  return (
    <ol className={`flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm ${className}`}>
      {ids.map((id, i) => (
        <li key={`${id}-${i}`} className="flex items-center gap-1.5">
          {i > 0 && <span className="text-xs font-bold text-muted">{relsPhrase(link(ids[i - 1]!, id))}</span>}
          <span className="font-bold text-ink">{names[id] ?? id}</span>
        </li>
      ))}
    </ol>
  );
}

const pct = (v: number) => `${(Math.max(0, v) / 300) * 100}%`;
const signed = (v: number) => (v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : "0");

/** Points out of 300: what was earned, left to right, with what was taken off cut away in ember at the end. */
export function ScoreBar({ s }: { s: RoundScore }) {
  const parts = s.finished
    ? [
        { key: "finish", v: s.base, cls: "bg-ink" },
        { key: "par", v: s.parBonus, cls: "bg-accent-2" },
        { key: "speed", v: s.speedBonus, cls: "bar-speed" },
      ]
    : [{ key: "near", v: s.nearBonus, cls: "bg-ink-2" }];
  const earned = parts.reduce((a, p) => a + p.v, 0);
  let at = 0;
  return (
    <div aria-hidden="true" className="relative h-3 w-full overflow-clip rounded-card border-2 border-rule bg-paper">
      {parts.map((p) => {
        const left = at;
        at += p.v;
        return p.v > 0 ? <span key={p.key} className={`absolute inset-y-0 ${p.cls}`} style={{ left: pct(left), width: pct(p.v) }} /> : null;
      })}
      {earned > s.total && <span className="bar-cut absolute inset-y-0" style={{ left: pct(s.total), width: pct(earned - s.total) }} />}
    </div>
  );
}

/** The same points as words: every part that counted, then the total. */
export function ScoreWords({ s }: { s: RoundScore }) {
  const items: { label: string; v?: string; cut?: boolean }[] = [];
  if (s.finished) {
    items.push({ label: "Finish", v: String(s.base) });
    if (s.parBonus) items.push({ label: "Par", v: signed(s.parBonus) });
    items.push({ label: "Speed", v: signed(s.speedBonus) });
    if (s.overPar) items.push({ label: s.hops - s.par === 1 ? "1 hop over par" : `${s.hops - s.par} hops over par`, v: signed(s.overPar), cut: true });
  } else {
    const where = s.away === null ? "more than 6 hops" : `${s.away} ${s.away === 1 ? "hop" : "hops"}`;
    if (s.nearBonus) items.push({ label: `Out of time, ${where} away`, v: signed(s.nearBonus) });
    else items.push({ label: `Out of time, ${where} away: too far for points (1 hop earns 40, 2 hops 20)` });
  }
  if (s.hints) items.push({ label: s.hints === -20 ? "Hint" : `${Math.abs(s.hints) / 20} hints`, v: signed(s.hints), cut: true });
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-ink-2">
      {items.map((it) => (
        <li key={it.label}>
          {it.label}
          {it.v !== undefined && <> <span className={`font-black tabular-nums ${it.cut ? "text-accent" : "text-ink"}`}>{it.v}</span></>}
        </li>
      ))}
    </ul>
  );
}
