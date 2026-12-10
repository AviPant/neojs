import { useState, type FormEvent } from "react";
import { NAME_MAX } from "@sdr/shared/types";
import { useGame } from "../game";
import { navigate } from "../nav";
import { lastName } from "../session";
import { Brand, Button } from "./ui";

/** Code from a /room/4F7K link, if the page was opened from one. */
function codeFromUrl(): string {
  const m = /^\/room\/([A-Za-z0-9]{4})\/?$/.exec(window.location.pathname);
  return m ? m[1]!.toUpperCase() : "";
}

/** A real route from data/graph.json (checked against the API), shown as the game's score line. */
const SAMPLE = [
  { name: "Shah Rukh Khan", via: null },
  { name: "Kolkata Knight Riders", via: "owns" },
  { name: "Eden Gardens", via: "home ground" },
] as const;

export function Landing() {
  const { actions } = useGame();
  const [name, setName] = useState(lastName);
  const [code, setCode] = useState(codeFromUrl);
  const [busy, setBusy] = useState<"create" | "join" | null>(null);
  const [nameError, setNameError] = useState(false);
  const invited = codeFromUrl() !== "";

  const cleanName = name.trim();
  const needName = () => {
    if (cleanName) return false;
    setNameError(true);
    document.getElementById("name")?.focus();
    return true;
  };

  const create = async () => {
    if (needName()) return;
    setBusy("create");
    const r = await actions.create(cleanName);
    setBusy(null);
    actions.toastError(r);
  };

  const join = async (e: FormEvent) => {
    e.preventDefault();
    if (needName()) return;
    setBusy("join");
    const r = await actions.join(code.trim(), cleanName);
    setBusy(null);
    actions.toastError(r);
  };

  return (
    <div className="flex min-h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-rule px-4 py-4 sm:px-8">
        <Brand />
        <a
          href="/explore"
          className="link text-sm font-bold"
          onClick={(e) => {
            e.preventDefault();
            navigate("/explore");
          }}
        >
          Explore the graph
        </a>
      </header>

      {/* source order: intro, form, sample route (so phones reach "Create room" first); lg puts the sample back under the intro */}
      <main className="mx-auto grid w-full max-w-6xl flex-1 content-center gap-8 px-4 py-10 sm:px-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-x-16 lg:gap-y-8">
        <div className="flex min-w-0 flex-col gap-6 lg:col-start-1 lg:row-start-1 lg:self-end">
          <h1 className="display split max-w-none text-4xl sm:text-5xl">Fewest hops wins</h1>
          <p className="max-w-[44ch] text-lg text-ink-2">
            Race between two famous names through films, cricketers and cities, alone or with friends. The graph knows the shortest route. Can you match it?
          </p>
        </div>

        <section aria-label="Play" className="well flex min-w-0 flex-col gap-6 p-6 sm:p-8 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-center">
          <div className="flex flex-col gap-2">
            <label htmlFor="name" className="text-sm font-bold">
              Your name
            </label>
            <input
              id="name"
              value={name}
              maxLength={NAME_MAX}
              autoComplete="nickname"
              onChange={(e) => {
                setName(e.target.value);
                setNameError(false);
              }}
              placeholder="What should others call you?"
              aria-invalid={nameError}
              aria-describedby={nameError ? "name-error" : undefined}
              className="field min-h-11 w-full text-lg"
            />
            {nameError && (
              <p id="name-error" className="text-sm font-bold text-error">
                Enter a name first.
              </p>
            )}
          </div>

          <div className={`flex flex-col gap-3 border-t border-rule pt-6 ${invited ? "order-2" : ""}`}>
            <h2 className="text-xl">Start a new room</h2>
            <p className="text-sm text-ink-2">Play solo right away, or share the code so friends can join.</p>
            <Button variant={invited ? "quiet" : "primary"} className="min-h-11 self-start" onClick={create} disabled={busy !== null}>
              {busy === "create" ? "Creating…" : "Create room"}
            </Button>
          </div>

          <form onSubmit={join} className={`flex flex-col gap-3 border-t border-rule pt-6 ${invited ? "order-1" : ""}`}>
            <h2 className="text-xl">Join with a code</h2>
            <div className="flex gap-3">
              <label htmlFor="code" className="sr-only">
                Room code
              </label>
              <input
                id="code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4))}
                placeholder="Code"
                autoComplete="off"
                spellCheck={false}
                className="field min-h-11 w-32 min-w-0 text-center text-xl font-black uppercase placeholder:font-normal placeholder:normal-case"
              />
              <Button type="submit" variant={invited ? "primary" : "quiet"} className="min-h-11" disabled={busy !== null || code.length !== 4}>
                {busy === "join" ? "Joining…" : "Join room"}
              </Button>
            </div>
          </form>
        </section>

        {/* the signature: one real route, drawn the way the race draws yours */}
        <figure className="well crt flex min-w-0 flex-col gap-4 p-5 lg:col-start-1 lg:row-start-2 lg:self-start">
          <ol className="flex flex-wrap items-center gap-x-2 gap-y-3">
            {SAMPLE.map((s, i) => (
              <li key={s.name} className="flex items-center gap-2">
                {s.via && <span className="text-sm font-bold text-ink-2">{s.via}</span>}
                <span
                  className={`rounded-card border-2 px-2.5 py-1 font-bold whitespace-nowrap ${
                    i === 0 ? "border-accent-2" : i === SAMPLE.length - 1 ? "border-accent bg-accent text-accent-ink" : "border-rule bg-paper-3"
                  }`}
                >
                  {s.name}
                </span>
              </li>
            ))}
          </ol>
          <figcaption className="flex items-end gap-3">
            <span className="figure text-figure text-accent-2">2</span>
            <span className="pb-1 text-sm font-bold">hops</span>
            <a
              href="/explore"
              className="link ml-auto pb-1 text-sm"
              onClick={(e) => {
                e.preventDefault();
                navigate("/explore");
              }}
            >
              Find a route between any two names
            </a>
          </figcaption>
        </figure>
      </main>

      <footer className="border-t-2 border-rule px-4 py-4 text-sm text-muted sm:px-8">
        Data from Wikidata (CC0). Graph queries by Relate.
      </footer>
    </div>
  );
}
