"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from "react";

const REDUCED = "(prefers-reduced-motion: reduce)";

/** True when the visitor asked for less motion: every scroll effect then shows its end state. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const mq = window.matchMedia(REDUCED);
      mq.addEventListener("change", notify);
      return () => mq.removeEventListener("change", notify);
    },
    () => window.matchMedia(REDUCED).matches,
    () => false,
  );
}

/**
 * Progress of a pinned scene, 0 to 1: how far a tall element has been scrolled past while its
 * sticky child fills the screen. Read once per animation frame.
 */
export function usePinnedProgress<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const rect = el.getBoundingClientRect();
      const span = rect.height - window.innerHeight;
      const value = span > 0 ? Math.min(1, Math.max(0, -rect.top / span)) : rect.top < window.innerHeight / 2 ? 1 : 0;
      setProgress((before) => (Math.abs(before - value) >= 0.002 || value === 0 || value === 1 ? value : before));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return [ref, progress];
}

/** 0 before `from`, 1 after `to`, linear in between. */
export const span = (p: number, from: number, to: number) => Math.min(1, Math.max(0, (p - from) / (to - from)));

/** Fades and lifts its children into place the first time they scroll into view. */
export function Reveal({ children, delay = 0, className = "", as: Tag = "div" }: { children: ReactNode; delay?: number; className?: string; as?: "div" | "li" | "section" | "p" }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          el.dataset.in = "true";
          io.disconnect();
        }
      },
      { threshold: 0.2, rootMargin: "0px 0px -8% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    // The ref is typed loosely because the tag varies; every allowed tag is an HTMLElement.
    <Tag ref={ref as never} className={`reveal ${className}`} style={{ "--delay": `${delay}ms` } as CSSProperties}>
      {children}
    </Tag>
  );
}

/**
 * A figure that counts up to its value when it scrolls into view. The server renders the final
 * value, so the page reads the same without scripts.
 */
export function CountUp({ value, format, duration = 1100, className = "" }: { value: number; format: "pct1" | "int"; duration?: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();
  const show = (n: number) => (format === "pct1" ? `${n.toFixed(1)}%` : Math.round(n).toLocaleString("en-US"));
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced) return;
    let frame = 0;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        const start = performance.now();
        const tick = (now: number) => {
          const t = Math.min(1, (now - start) / duration);
          el.textContent = show(value * (1 - (1 - t) ** 3));
          if (t < 1) frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
    // `show` only depends on `format`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, format, duration, reduced]);
  return (
    <span ref={ref} className={`tabular ${className}`}>
      {show(value)}
    </span>
  );
}
