"use client";

import { useRef, type CSSProperties, type ReactNode } from "react";
import { useReducedMotion, useScrollProgress } from "./motion";

type Part = { text: string; accent?: boolean };

/**
 * One statement, set large on a pinned screen, revealed like a title card: each word rises into
 * full ink as the page scrolls, the camera eases back a little, a red rule is drawn under the
 * accent, and the card dims as the next scene arrives. The script only sets one number on the
 * scene (`--q`, 0 to 1); every word works out its own state from it in CSS. With reduced motion,
 * CSS renders a plain paragraph in full ink with no sticky height.
 */
export function Statement({ parts, className = "" }: { parts: Part[]; className?: string }) {
  const ref = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();
  const words = parts.flatMap((part) => part.text.split(" ").map((word) => ({ word, accent: part.accent })));

  useScrollProgress(
    ref,
    (q) => {
      ref.current?.style.setProperty("--q", q.toFixed(4));
    },
    { enabled: !reduced },
  );

  let accent: ReactNode[] = [];
  const out: ReactNode[] = [];
  const flush = () => {
    if (accent.length)
      out.push(
        <em key={`em${out.length}`} className="statement-accent text-loss">
          {accent}
        </em>,
        " ",
      );
    accent = [];
  };
  words.forEach(({ word, accent: isAccent }, i) => {
    const node = (
      <span key={i} className="lit-word" style={{ "--i": i } as CSSProperties}>
        {word}
      </span>
    );
    if (isAccent) accent.push(node, i < words.length - 1 && words[i + 1].accent ? " " : null);
    else {
      flush();
      out.push(node, " ");
    }
  });
  flush();

  return (
    <section ref={ref} aria-label="What Exit Value does" className="statement-scene relative" style={{ "--n": words.length } as CSSProperties}>
      <div className="statement-pin flex items-center">
        <div className="mx-auto w-full max-w-6xl px-5 sm:px-8">
          <p className={`statement-card ${className}`}>{out}</p>
        </div>
      </div>
    </section>
  );
}
