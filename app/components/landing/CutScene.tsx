"use client";

import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { CUT, cutOf, cutStrip, phase, printOf, RECEIPT_W, type ReceiptLayout } from "./receipt-layout";
import type { LandingSample } from "./ReceiptPaper";
import type { ProgressStore } from "./Stage";
import { TAPE_LABEL, TapeCaption, TapeRun, type TapeData } from "./Tape";

const smooth = (t: number) => t * t * (3 - 2 * t);
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const damp = (from: number, to: number, seconds: number, dt: number) => to + (from - to) * Math.exp(-dt / seconds);
const mod = (n: number, m: number) => ((n % m) + m) % m;
/** How fast the tape runs, in CSS pixels a second. */
const SPEED = 42;
/** Where the print's text sits above the printer instead of beside it (Tailwind's lg breakpoint). */
const STACKED = "(width < 64rem)";

type Point = [x: number, y: number];

/** A cut along y, in receipt pixels, left to right: teeth `tooth` wide, their tips on y, their roots half a tooth `inward`. */
function teeth(y: number, tooth: number, inward: 1 | -1): Point[] {
  const points: Point[] = [];
  for (let k = 0; (k * tooth) / 2 <= RECEIPT_W; k++) points.push([(k * tooth) / 2, y + (k % 2 ? (inward * tooth) / 2 : 0)]);
  return points;
}

/**
 * The second half of the 3D section: the page takes the finished receipt over from the 3D scene
 * and cuts it down to its totals. Two blades cross it, above and below the totals; the head of the
 * receipt flies up and its foot drops away; the strip that is left moves to the middle of the
 * screen and the tape unrolls on both sides of it, the strip now its first item, and starts to run.
 * Everything follows the section's progress (the same eased value the 3D scene uses), so scrolling
 * back plays it backwards. The script writes styles directly, once a frame, instead of rendering.
 */
export const CutScene = memo(function CutScene({ sample, layout, tape, store }: { sample: LandingSample; layout: ReceiptLayout; tape: TapeData; store: ProgressStore }) {
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const pieces = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const lines = useRef<(SVGPolylineElement | null)[]>([]);
  const blades = useRef<(HTMLDivElement | null)[]>([]);
  const band = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const words = useRef<(HTMLDivElement | null)[]>([]);
  const held = useRef(false);
  const wakeRef = useRef<(() => void) | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [paused, setPaused] = useState(false);

  const cut = useMemo(() => {
    const s = cutStrip(layout);
    const h = layout.height;
    const upper = teeth(s.top, s.tooth, 1);
    const lower = teeth(s.bottom, s.tooth, -1);
    const at = ([x, y]: Point) => `${((x / RECEIPT_W) * 100).toFixed(3)}% ${((y / h) * 100).toFixed(3)}%`;
    const polygon = (points: string[]) => `polygon(${points.join(", ")})`;
    return {
      top: s.top / h,
      bottom: s.bottom / h,
      clips: {
        head: polygon(["0% 0%", "100% 0%", ...[...upper].reverse().map(at)]),
        strip: polygon([...upper.map(at), ...[...lower].reverse().map(at)]),
        foot: polygon([...lower.map(at), "100% 100%", "0% 100%"]),
      },
      lines: [upper, lower].map((points) => points.map(([x, y]) => `${x},${y}`).join(" ")),
    };
  }, [layout]);

  // Defer drawing the finished receipt until the print section approaches the viewport so hero load stays snappy.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let url = "";
    let cancelled = false;
    let started = false;
    let idleId = 0;
    let timerId = 0;

    const run = () => {
      if (cancelled) return;
      import("./receipt-canvas")
        .then(async ({ drawPrint, loadFonts, readFonts }) => {
          const fonts = readFonts();
          await loadFonts(fonts);
          if (cancelled) return;
          drawPrint(sample, layout, fonts).toBlob((blob) => {
            if (!blob || cancelled) return;
            url = URL.createObjectURL(blob);
            setSrc(url);
          });
        })
        .catch((error: unknown) => console.warn("The receipt picture for the cut could not be drawn.", error));
    };

    const trigger = () => {
      if (started || cancelled) return;
      started = true;
      observer.disconnect();
      if (store.get() >= 0.45) {
        run();
      } else if (typeof window.requestIdleCallback === "function") {
        idleId = window.requestIdleCallback(run, { timeout: 1200 });
      } else {
        timerId = window.setTimeout(run, 100);
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) trigger();
      },
      { rootMargin: "120% 0px" },
    );
    observer.observe(el);
    if (store.get() > 0.1) trigger();

    return () => {
      cancelled = true;
      observer.disconnect();
      if (idleId && typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idleId);
      if (timerId) window.clearTimeout(timerId);
      if (url) URL.revokeObjectURL(url);
    };
  }, [sample, layout, store]);

  useEffect(() => {
    held.current = paused;
    if (!paused) wakeRef.current?.();
  }, [paused]);

  useEffect(() => {
    const el = root.current;
    const pin = el?.parentElement;
    const tapeBand = band.current;
    if (!el || !pin || !tapeBand) return;
    const fade = pin.querySelector<HTMLElement>(".cut-fade");
    const stacked = window.matchMedia(STACKED);
    let frame = 0;
    let visible = false;
    let last = performance.now();
    let offset = 0;
    let hover = false;
    let focus = false;
    let shown = "";
    let applied = -1;
    let dirty = true;
    let faded = -1;

    // Cached layout metrics — updated on ResizeObserver / resize so apply() and runTape() do zero layout reads.
    const metrics = {
      vh: window.innerHeight,
      box: { left: 0, top: 0, width: 0, height: 0 },
      tape: { left: 0, top: 0, width: 0, height: 0 },
      loopWidth: 0,
      leadWidth: 0,
      tapeClientWidth: 0,
    };

    const measure = () => {
      const pinRect = pin.getBoundingClientRect();
      metrics.vh = window.innerHeight;
      if (box.current) {
        const b = box.current.getBoundingClientRect();
        metrics.box = { left: b.left - pinRect.left, top: b.top - pinRect.top, width: b.width, height: b.height };
      }
      const t = tapeBand.getBoundingClientRect();
      metrics.tape = { left: t.left - pinRect.left, top: t.top - pinRect.top, width: t.width, height: t.height };
      metrics.tapeClientWidth = tapeBand.clientWidth;
      const trackEl = track.current;
      const first = trackEl?.firstElementChild as HTMLElement | null;
      const lead = trackEl?.querySelector<HTMLElement>("[data-lead]");
      metrics.loopWidth = first?.offsetWidth ?? 0;
      metrics.leadWidth = lead?.offsetWidth ?? 0;
      dirty = true;
      faded = -1;
    };

    const wake = () => {
      if (!visible || frame) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };
    wakeRef.current = wake;

    const onResize = () => {
      measure();
      wake();
    };

    const apply = (c: number) => {
      const { vh, box: b, tape: t, leadWidth: leadW } = metrics;
      if (!b.height) return;

      const hand = phase(c, CUT.handoff);
      if (pieces.current) {
        pieces.current.style.opacity = String(hand);
        pieces.current.style.visibility = hand > 0 ? "visible" : "hidden";
      }

      // The blades cross from off the paper's left edge to off its right; the cut follows their tip.
      [CUT.blade1, CUT.blade2].forEach((range, i) => {
        const k = phase(c, range);
        const blade = blades.current[i];
        if (blade) {
          // The blade is 56% of the paper wide with its point at its right end: from just off the left
          // edge (-100%) to just off the right (+190%), the point travels 0.56 × 2.9 paper widths.
          blade.style.transform = `translateX(${(-100 + 290 * k).toFixed(2)}%)`;
          blade.style.opacity = String(Math.min(1, k * 12, (1 - k) * 12));
        }
        const line = lines.current[i];
        if (line) {
          line.style.strokeDashoffset = String(1 - Math.min(1, Math.max(0, 1.624 * k - 0.01)));
          line.style.opacity = String(1 - phase(c, [CUT.split[0], CUT.split[0] + 0.03]));
        }
      });

      // The split: each piece gives a little once its cut is through, then the head flies up out of
      // the screen and the foot drops out of it.
      const s = phase(c, CUT.split);
      const up = smooth(s);
      const down = s * s;
      const give = (range: readonly [number, number]) => 5 * smooth(phase(c, [range[1] - 0.02, range[1] + 0.01]));
      const swing = b.width * 0.2;
      const upDist = b.top + b.height * cut.top + swing + 40;
      const downDist = vh - (b.top + b.height * cut.bottom) + swing + 40;
      if (head.current) {
        head.current.style.transform = `translateY(${(-give(CUT.blade1) - up * upDist).toFixed(1)}px) rotate(${(6 * up).toFixed(2)}deg)`;
        head.current.style.opacity = String(1 - phase(s, [0.75, 1]));
      }
      if (foot.current) {
        foot.current.style.transform = `translateY(${(give(CUT.blade2) + down * downDist).toFixed(1)}px) rotate(${(8 * down).toFixed(2)}deg)`;
        foot.current.style.opacity = String(1 - phase(s, [0.8, 1]));
      }

      // The strip moves to the middle of the tape and takes its height there, then hands over to the
      // tape's first item, which is set on the same grid.
      const m = smooth(phase(c, CUT.bar));
      const stripH = b.height * (cut.bottom - cut.top);
      const scale = t.height / stripH;
      const dx = t.left + t.width / 2 - (b.left + b.width / 2);
      const dy = t.top + t.height / 2 - (b.top + b.height * ((cut.top + cut.bottom) / 2));
      if (strip.current) {
        strip.current.style.transform = `translate(${(dx * m).toFixed(1)}px, ${(dy * m).toFixed(1)}px) scale(${(1 + (scale - 1) * m).toFixed(4)})`;
        strip.current.style.opacity = String(1 - phase(c, CUT.lead));
      }

      // The tape unrolls from under the strip to both edges of the screen.
      const open = easeOut(phase(c, CUT.unroll));
      const inset = Math.max(0, ((t.width - leadW) / 2) * (1 - open));
      tapeBand.style.opacity = c >= CUT.bar[1] ? "1" : "0";
      tapeBand.style.clipPath = open < 1 ? `inset(-2px ${inset.toFixed(1)}px)` : "";
      const say = smooth(phase(c, [CUT.lead[0], CUT.run + 0.04]));
      for (const w of words.current) {
        if (!w) continue;
        w.style.opacity = String(say);
        w.style.transform = `translateY(${((1 - say) * 14).toFixed(1)}px)`;
        w.inert = say < 0.5;
      }
    };

    // The tape: three copies side by side, the second one's first item under the strip. While it
    // runs it moves left; scrolled back, it glides to the nearest copy's first item.
    const runTape = (c: number, dt: number) => {
      const t = track.current;
      const loop = metrics.loopWidth;
      if (!t || !loop) return;
      if (c >= CUT.run) {
        if (!(held.current || hover || focus)) offset = mod(offset + SPEED * dt, loop);
      } else if (offset) {
        const r = mod(offset, loop);
        const target = r > loop / 2 ? loop : 0;
        offset = Math.abs(r - target) < 0.5 ? 0 : damp(r, target, 0.22, dt);
      }
      const x = `translate3d(${(metrics.tapeClientWidth / 2 - metrics.leadWidth / 2 - loop - offset).toFixed(1)}px, 0, 0)`;
      if (x !== shown) {
        t.style.transform = x;
        shown = x;
      }
    };

    // The print's text steps back as the receipt comes up to fill the screen. Where it sits above the
    // printer (phones, tablets) it goes as the camera closes in on the stamp, which the paper then covers.
    const fadeText = (scene: number) => {
      const g = Math.max(smooth(phase(cutOf(scene), CUT.grow)), stacked.matches ? smooth(phase(printOf(scene), [0.8, 0.9])) : 0);
      if (g === faded) return;
      faded = g;
      pin.style.setProperty("--grow", g.toFixed(4));
      if (fade) fade.inert = g > 0.5;
    };

    const tick = (now: number) => {
      frame = 0;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const scene = store.get();
      const c = cutOf(scene);
      fadeText(scene);
      if (c !== applied || dirty) {
        apply(c);
        applied = c;
      }
      if (c >= CUT.bar[0] || offset || dirty) runTape(c, dt);
      dirty = false;
      const tapeMoving = (c >= CUT.run && !(held.current || hover || focus)) || offset > 0;
      if (visible && tapeMoving) frame = requestAnimationFrame(tick);
    };

    const onStore = () => {
      if (!visible) return;
      const scene = store.get();
      const c = cutOf(scene);
      if (c > 0 || applied > 0 || dirty || offset > 0 || faded > 0 || (stacked.matches && printOf(scene) >= 0.78)) {
        wake();
      }
    };

    measure();
    const ro = new ResizeObserver(onResize);
    ro.observe(pin);
    if (box.current) ro.observe(box.current);
    ro.observe(tapeBand);
    if (track.current) ro.observe(track.current);
    void document.fonts?.ready.then(() => {
      measure();
      if (visible) wake();
    });

    const unsub = store.subscribe(onStore);
    const watcher = new IntersectionObserver((entries) => {
      visible = entries.some((e) => e.isIntersecting);
      if (visible) {
        measure();
        wake();
      }
    });
    watcher.observe(el);
    window.addEventListener("resize", onResize);

    const enter = () => (hover = true);
    const leave = () => {
      hover = false;
      wake();
    };
    const focusIn = () => (focus = true);
    const focusOut = () => {
      focus = false;
      wake();
    };
    tapeBand.addEventListener("pointerenter", enter);
    tapeBand.addEventListener("pointerleave", leave);
    tapeBand.addEventListener("focusin", focusIn);
    tapeBand.addEventListener("focusout", focusOut);
    return () => {
      wakeRef.current = null;
      if (frame) cancelAnimationFrame(frame);
      visible = false;
      unsub();
      ro.disconnect();
      watcher.disconnect();
      window.removeEventListener("resize", onResize);
      tapeBand.removeEventListener("pointerenter", enter);
      tapeBand.removeEventListener("pointerleave", leave);
      tapeBand.removeEventListener("focusin", focusIn);
      tapeBand.removeEventListener("focusout", focusOut);
      pin.style.removeProperty("--grow");
      if (fade) fade.inert = false;
    };
  }, [store, cut]);

  const piece = (ref: typeof head, clip: string, origin: string) => (
    <div ref={ref} className="cut-piece" style={{ transformOrigin: origin }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a picture drawn in the browser, served from a blob */}
      <img src={src ?? undefined} alt="" draggable={false} style={{ clipPath: clip }} onLoad={ref === strip ? () => setReady(true) : undefined} />
    </div>
  );

  return (
    <div ref={root} className="cut-scene pointer-events-none absolute inset-0" data-cut-ready={ready || undefined} style={{ "--rh": layout.height, "--mid": (cut.top + cut.bottom) / 2 } as CSSProperties}>
      {/* The tape, centred on the screen, with a line above it and its caption below. */}
      <div className="absolute inset-x-0 top-1/2 -translate-y-1/2">
        <div ref={(el) => void (words.current[0] = el)} className="absolute inset-x-0 bottom-full pb-6 opacity-0 sm:pb-9">
          <p className="font-display mx-auto w-full max-w-6xl px-5 text-3xl leading-[1.05] text-ink sm:px-8 sm:text-5xl">
            The same gap, <em className="text-loss">position by position.</em>
          </p>
        </div>
        <div ref={band} role="region" aria-label={TAPE_LABEL} className="tape-viewport tape-band sheet tear-both pointer-events-auto relative overflow-hidden opacity-0">
          <div ref={track} className="flex h-full w-max will-change-transform">
            <TapeRun data={tape} hidden />
            <TapeRun data={tape} />
            <TapeRun data={tape} hidden />
          </div>
        </div>
        <div ref={(el) => void (words.current[1] = el)} className="pointer-events-auto absolute inset-x-0 top-full opacity-0">
          <TapeCaption caption={tape.caption} paused={paused} onToggle={() => setPaused((p) => !p)} />
        </div>
      </div>

      {/* The receipt, in the box the 3D scene frames it into at the end of its pull: its totals at the middle of the screen. */}
      <div ref={box} data-stage-target="cut" className="cut-box" aria-hidden="true">
        {/* One shadow for all the pieces, so the seams do not show before the cut. */}
        <div ref={pieces} className="cut-pieces absolute inset-0" style={{ opacity: 0, visibility: "hidden" }}>
          {src && (
            <>
              {piece(head, cut.clips.head, `100% ${cut.top * 100}%`)}
              {piece(foot, cut.clips.foot, `0% ${cut.bottom * 100}%`)}
              {piece(strip, cut.clips.strip, `50% ${((cut.top + cut.bottom) / 2) * 100}%`)}
            </>
          )}
          <svg viewBox={`0 0 ${RECEIPT_W} ${layout.height}`} className="absolute inset-0 h-full w-full overflow-visible">
            {cut.lines.map((points, i) => (
              <polyline
                key={i}
                ref={(el) => void (lines.current[i] = el)}
                points={points}
                pathLength={1}
                fill="none"
                stroke="var(--color-loss)"
                strokeWidth={2}
                strokeDasharray="1 1"
                strokeDashoffset={1}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
          {[cut.top, cut.bottom].map((y, i) => (
            <div key={i} ref={(el) => void (blades.current[i] = el)} className="cut-blade" style={{ top: `${y * 100}%`, opacity: 0 }}>
              <svg viewBox="0 0 400 40" preserveAspectRatio="none" className="h-full w-full">
                <defs>
                  <linearGradient id={`cut-steel-${i}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#ece8df" />
                    <stop offset="0.28" stopColor="#a39d92" />
                    <stop offset="0.7" stopColor="#433e35" />
                    <stop offset="1" stopColor="#17140f" />
                  </linearGradient>
                  <linearGradient id={`cut-trail-${i}`} x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0" stopColor="#17140f" stopOpacity="0" />
                    <stop offset="1" stopColor="#17140f" stopOpacity="0.28" />
                  </linearGradient>
                </defs>
                {/* A streak behind the blade, for its speed. */}
                <rect x="0" y="14" width="150" height="14" fill={`url(#cut-trail-${i})`} />
                {/* The blade: a steel bar with a point, its lower edge a row of teeth. */}
                <path
                  d={`M150,4 H372 L400,20 L372,34 ${Array.from({ length: 27 }, (_, k) => `L${368 - k * 8},40 L${364 - k * 8},34`).join(" ")} L150,34 Z`}
                  fill={`url(#cut-steel-${i})`}
                />
                <path d="M150,8 H370" stroke="#fbf8f1" strokeOpacity={0.7} strokeWidth={1.5} />
                <circle cx="398" cy="20" r="3" fill="#fbf8f1" />
              </svg>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
});
