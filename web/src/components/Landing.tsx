import { useState, type FormEvent } from "react";
import { NAME_MAX } from "@sdr/shared/types";
import { useGame } from "../game";
import { lastName } from "../session";
import { Brand, Button, Card } from "./ui";

/** Code from a /room/4F7K link, if the page was opened from one. */
function codeFromUrl(): string {
  const m = /^\/room\/([A-Za-z0-9]{4})\/?$/.exec(window.location.pathname);
  return m ? m[1]!.toUpperCase() : "";
}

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
      <header className="flex items-center justify-between border-b border-line px-6 py-4">
        <Brand />
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-8 px-4 py-10">
        <div className="text-center">
          <h1 className="font-display text-4xl font-bold leading-tight sm:text-5xl">
            From one famous name to another,
            <br />
            <span className="text-lime">one real connection at a time.</span>
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-soft">
            Everyone gets the same start and target. Hop through films, cricketers, teams and cities. The graph checks every
            move and knows the shortest route. Can you match it?
          </p>
        </div>

        <Card className="p-6 sm:p-8">
          <label htmlFor="name" className="block text-xs tracking-widest text-muted">
            YOUR NAME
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
            placeholder="e.g. Riya"
            aria-invalid={nameError}
            aria-describedby={nameError ? "name-error" : undefined}
            className="mt-2 w-full rounded-xl border border-line bg-night px-4 py-3 text-lg outline-none focus:border-lime"
          />
          {nameError && (
            <p id="name-error" className="mt-2 text-sm text-pink">
              Enter a name first.
            </p>
          )}

          <div className="mt-6 grid gap-6 sm:grid-cols-2">
            <div className={`flex flex-col gap-3 ${invited ? "order-2 sm:order-1" : ""}`}>
              <h2 className="font-display text-lg font-bold">Start a new room</h2>
              <p className="text-sm text-muted">You'll be the host and get a code to share.</p>
              <Button variant={invited ? "ghost" : "primary"} className="mt-auto" onClick={create} disabled={busy !== null}>
                {busy === "create" ? "Creating…" : "Create room"}
              </Button>
            </div>

            <form onSubmit={join} className={`flex flex-col gap-3 ${invited ? "order-1 sm:order-2" : ""}`}>
              <h2 className="font-display text-lg font-bold">Have a code?</h2>
              <label htmlFor="code" className="sr-only">
                Room code
              </label>
              <input
                id="code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4))}
                placeholder="4F7K"
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-xl border border-line bg-night px-4 py-3 text-center font-mono text-2xl tracking-[0.4em] uppercase outline-none focus:border-lime"
              />
              <Button type="submit" variant={invited ? "primary" : "ghost"} disabled={busy !== null || code.length !== 4}>
                {busy === "join" ? "Joining…" : "Join room"}
              </Button>
            </form>
          </div>
        </Card>
      </main>

      <footer className="px-6 py-4 text-center text-xs text-muted">
        Data from Wikidata (CC0). Graph queries by Relate.
      </footer>
    </div>
  );
}
