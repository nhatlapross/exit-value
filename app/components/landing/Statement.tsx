"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

type Part = { text: string; accent?: boolean };

/**
 * One statement, set large on a pinned screen, revealed like a title card: each word comes out of
 * a blur and rises into place as the page scrolls, the camera eases back a little, a red rule is
 * drawn under the accent, and the card dims as the next scene arrives. The script only sets one
 * number on the scene (`--q`, 0 to 1); every word works out its own state from it in CSS. Without
 * scripts, or with reduced motion, it is a plain paragraph in full ink.
 */
export function Statement({ parts, className = "" }: { parts: Part[]; className?: string }) {
  const ref = useRef<HTMLElement>(null);
  const words = parts.flatMap((part) => part.text.split(" ").map((word) => ({ word, accent: part.accent })));

  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const span = r.height - window.innerHeight;
      // While the scene comes up from below, q is still 0, so the first words wait for the pin.
      const q = span > 0 ? Math.min(1, Math.max(0, -r.top / span)) : 1;
      el.style.setProperty("--q", q.toFixed(4));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    el.dataset.scene = "on";
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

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
