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

export interface ScrollMetrics {
  /** Pinned scroll progress, 0 while above the pin, 1 once scrolled past. */
  progress: number;
  /** Entrance progress, 0 when the top enters the bottom of the viewport, 1 when it reaches the top. */
  enter: number;
  /** Cached viewport height used for the calculation. */
  vh: number;
  /** Cached distance from the top of the document to the element. */
  top: number;
  /** Cached height of the element. */
  height: number;
}

export interface ScrollProgressOptions {
  enabled?: boolean;
  rootMargin?: string;
}

/**
 * Ref-based, IntersectionObserver-gated scroll progress hook. Caches section geometry via
 * ResizeObserver and computes progress from `window.scrollY` inside a single rAF — no React
 * setState on scroll, no per-frame getBoundingClientRect, and no off-screen scroll listeners.
 */
export function useScrollProgress<T extends HTMLElement>(
  ref: RefObject<T | null>,
  onProgress: (progress: number, metrics: ScrollMetrics) => void,
  options?: ScrollProgressOptions,
): void {
  const enabled = options?.enabled ?? true;
  const rootMargin = options?.rootMargin ?? "100px 0px 100px 0px";
  const cbRef = useRef(onProgress);
  useEffect(() => {
    cbRef.current = onProgress;
  });

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;

    let top = 0;
    let height = 0;
    let vh = 0;
    let raf = 0;
    let active = false;

    const measureLayout = () => {
      const rect = el.getBoundingClientRect();
      top = rect.top + window.scrollY;
      height = rect.height;
      vh = window.innerHeight;
    };

    const update = () => {
      raf = 0;
      const y = window.scrollY;
      const span = height - vh;
      const progress = span > 0 ? Math.min(1, Math.max(0, (y - top) / span)) : top - y < vh / 2 ? 1 : 0;
      const enter = vh > 0 ? Math.min(1, Math.max(0, 1 - (top - y) / vh)) : 1;
      cbRef.current(progress, { progress, enter, vh, top, height });
    };

    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };

    const onResize = () => {
      measureLayout();
      if (active) schedule();
      else update();
    };

    measureLayout();
    update();

    const io = new IntersectionObserver(
      (entries) => {
        const intersecting = entries.some((e) => e.isIntersecting);
        if (intersecting && !active) {
          active = true;
          measureLayout();
          update();
          window.addEventListener("scroll", schedule, { passive: true });
        } else if (!intersecting && active) {
          active = false;
          window.removeEventListener("scroll", schedule);
          if (raf) {
            cancelAnimationFrame(raf);
            raf = 0;
          }
          // One final clamp to 0 or 1 in case the user scrolled quickly past the section.
          update();
        }
      },
      { rootMargin },
    );
    io.observe(el);

    const ro = new ResizeObserver(onResize);
    ro.observe(el);
    ro.observe(document.documentElement);
    window.addEventListener("resize", onResize, { passive: true });

    return () => {
      io.disconnect();
      ro.disconnect();
      window.removeEventListener("resize", onResize);
      if (active) window.removeEventListener("scroll", schedule);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [ref, enabled, rootMargin]);
}

/**
 * Progress of a pinned scene, 0 to 1: how far a tall element has been scrolled past while its
 * sticky child fills the screen. IntersectionObserver-gated; pass `enabled = false` to disable.
 */
export function usePinnedProgress<T extends HTMLElement>(enabled?: boolean): [RefObject<T | null>, number];
export function usePinnedProgress<T extends HTMLElement>(externalRef: RefObject<T | null>, enabled?: boolean): [RefObject<T | null>, number];
export function usePinnedProgress<T extends HTMLElement>(
  arg1?: boolean | RefObject<T | null>,
  arg2?: boolean,
): [RefObject<T | null>, number] {
  const internalRef = useRef<T>(null);
  const isRef = typeof arg1 === "object" && arg1 !== null;
  const ref = isRef ? arg1 : internalRef;
  const enabled = isRef ? (arg2 ?? true) : (arg1 ?? true);
  const [progress, setProgress] = useState(0);

  useScrollProgress(
    ref,
    (value) => {
      setProgress((before) => (Math.abs(before - value) >= 0.002 || value === 0 || value === 1 ? value : before));
    },
    { enabled },
  );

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
