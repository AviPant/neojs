// Small shared pieces: logo, buttons, player dot, kind badge.
import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { Kind } from "@sdr/shared/types";

export const YOU_COLOR = "#C6F432";

export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 30 30" fill="none" strokeWidth="2.5" strokeLinecap="round">
      <path d="M6 22 L15 8 L24 22" stroke="#C6F432" />
      <circle cx="6" cy="22" r="4" fill="#0D1330" stroke="#C6F432" />
      <circle cx="15" cy="8" r="4" fill="#0D1330" stroke="#45D3FF" />
      <circle cx="24" cy="22" r="4" fill="#0D1330" stroke="#FF6FA8" />
    </svg>
  );
}

export function Brand() {
  return (
    <div className="flex items-center gap-3">
      <Logo />
      <span className="font-display text-xl font-bold tracking-wide">Six Degrees Race</span>
    </div>
  );
}

type Variant = "primary" | "ghost" | "danger";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-lime text-night font-bold hover:bg-[#d7ff5a] disabled:bg-line disabled:text-muted",
  ghost: "border border-line text-ink hover:border-line2 hover:bg-card2 disabled:text-muted",
  danger: "border border-line text-muted hover:border-pink hover:text-pink",
};

const SIZES = { md: "min-h-11 px-5 py-2.5", sm: "min-h-9 px-4 py-1.5 text-sm" };

export function Button({
  variant = "ghost",
  size = "md",
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: keyof typeof SIZES }) {
  return (
    <button
      type="button"
      {...rest}
      className={`rounded-xl transition-colors disabled:cursor-not-allowed ${SIZES[size]} ${VARIANTS[variant]} ${className}`}
    />
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-line bg-card ${className}`}>{children}</section>;
}

/** A coloured circle with the player's initial. */
export function Avatar({ name, color, size = 36 }: { name: string; color: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center rounded-full font-bold text-night"
      style={{ width: size, height: size, background: color, fontSize: size * 0.42 }}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

export function Crown({ className = "" }: { className?: string }) {
  return (
    <svg role="img" aria-label="Host" viewBox="0 0 24 24" width="18" height="18" className={className} fill="none" stroke="#FFB547" strokeWidth="2" strokeLinejoin="round">
      <path d="M3 8 L7.5 12 L12 5 L16.5 12 L21 8 L19 18 H5 Z" />
    </svg>
  );
}

const KIND_LABEL: Record<Kind, string> = {
  Person: "Person",
  Film: "Film",
  Team: "Team",
  City: "City",
  Stadium: "Stadium",
  League: "League",
  College: "College",
  Organisation: "Organisation",
};

export function KindBadge({ kind }: { kind: Kind }) {
  return <span className="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted">{KIND_LABEL[kind] ?? kind}</span>;
}
