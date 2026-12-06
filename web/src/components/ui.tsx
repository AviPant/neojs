// Shared pieces in the Arcade system: wordmark, press buttons, wells, player swatches, tags.
import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { Kind } from "@sdr/shared/types";

/** The colour a player is drawn in. You are always the acid ink; others use their server-assigned slot (p1…p6). */
export function playerColor(slot: string, isMe: boolean): string {
  if (isMe) return "var(--color-accent-2)";
  return /^p[1-6]$/.test(slot) ? `var(--color-${slot})` : "var(--color-muted)";
}

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 32 32" fill="none" strokeWidth="2.5" strokeLinecap="square">
      <path d="M7 23 L16 9 L25 23" className="stroke-accent-2" />
      <rect x="3" y="19" width="8" height="8" className="fill-paper stroke-accent-2" />
      <rect x="12" y="5" width="8" height="8" className="fill-paper stroke-accent" />
      <rect x="21" y="19" width="8" height="8" className="fill-accent stroke-accent" />
    </svg>
  );
}

/** The wordmark: Bungee capitals (a wordmark may be uppercase). */
export function Brand() {
  return (
    <span className="flex items-center gap-3">
      <Logo />
      <span className="display text-lg">Six Degrees Race</span>
    </span>
  );
}

type Variant = "primary" | "quiet";

export function Button({
  variant = "quiet",
  size = "md",
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "md" | "sm" }) {
  const cls = ["press", variant === "quiet" ? "press--quiet" : "", size === "sm" ? "press--small" : "", className].filter(Boolean).join(" ");
  return <button type="button" {...rest} className={cls} />;
}

/** A well: one ground step with a bar rule. Never nest one inside another. */
export function Well({ children, className = "", label }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <section aria-label={label} className={`well ${className}`}>
      {children}
    </section>
  );
}

/** A square swatch with the player's initial, in their colour. */
export function Swatch({ name, color, size = 32 }: { name: string; color: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center rounded-card font-black text-accent-ink"
      style={{ width: size, height: size, background: color, fontSize: size * 0.45 }}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

export function Crown({ className = "" }: { className?: string }) {
  return (
    <svg role="img" aria-label="Host" viewBox="0 0 24 24" width="18" height="18" className={`shrink-0 stroke-accent ${className}`} fill="none" strokeWidth="2" strokeLinejoin="miter">
      <path d="M3 8 L7.5 12 L12 5 L16.5 12 L21 8 L19 18 H5 Z" />
    </svg>
  );
}

export function KindBadge({ kind }: { kind: Kind }) {
  return <span className="tag">{kind}</span>;
}
