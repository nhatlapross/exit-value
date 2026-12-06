"use client";

import Image, { type StaticImageData } from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { shortAddress } from "@/lib/address";
import { useReducedMotion } from "./motion";

export interface TourScreens {
  report: StaticImageData;
  flags: StaticImageData;
  plan: StaticImageData;
}

/** Where to zoom in each screenshot, as [x, y, w, h] shares of the image (scripts/screenshots.ts writes them). */
export interface TourFocus {
  report?: number[] | null;
  flags?: number[] | null;
  plan?: number[] | null;
}

const STEPS = [
  {
    title: "The receipt",
    body: "Paper value next to exit value for the whole wallet and for each of up to 200 holdings, sorted by dollars lost. Every line names its source: a live quote, the token's pools, or the wallet endpoint.",
    tag: "Paper value, struck. Exit value, what the pools pay.",
  },
  {
    title: "The warnings",
    body: "Flags a wallet never shows: liquidity pulled this week, a pool nobody traded in for a day, a token that can be frozen, a balance too large for any single order.",
    tag: "What the wallet does not tell you",
  },
  {
    title: "The exit",
    body: "Connect the wallet to compare selling now with selling over days, see the minimum USDC before signing, and sign the first sale yourself. The other days come as calendar reminders and a Blink.",
    tag: "Sell now, or a little each day",
  },
];

/** Where each step starts, as a share of the pinned scroll. */
const AT = [0, 0.34, 0.67, 1];
/** The screen's shape, width over height. */
const SCREEN = 3 / 2;
/** In the third step the plan opens over the token table, this tall. */
const PLAN_H = 0.92;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const smooth = (t: number) => t * t * (3 - 2 * t);

type Rect = [number, number, number, number];
type Shot = { tx: number; ty: number; s: number; box: Rect };

/** The zoom that brings a box (shares of the screen) to the middle, filling most of it, without showing past the screen's edges. */
function shotFor(box: Rect): Shot {
  const [x, y, w, h] = box;
  const s = clamp(Math.min(0.84 / w, 0.74 / h), 1, 2.8);
  return { s, tx: clamp(0.5 - s * (x + w / 2), 1 - s, 0), ty: clamp(0.52 - s * (y + h / 2), 1 - s, 0), box };
}

/** A focus box given as shares of an image, as shares of the screen the image is placed in. */
function onScreen(focus: number[] | null | undefined, place: { x: number; y: number; w: number; h: number }, fallback: Rect): Rect {
  if (!focus || focus.length !== 4) return fallback;
  return [place.x + focus[0] * place.w, place.y + focus[1] * place.h, focus[2] * place.w, focus[3] * place.h];
}

/**
 * A pinned tour of a real report, one step per part. Each step opens on the whole screen, then the
 * camera pushes in on the part it is about and marks it: the two numbers, the flags column, the two
 * ways to sell. The screens are screenshots of the live report of the landing's sample wallet. With
 * reduced motion nothing is pinned or moves, the steps are tabs and each shows its close-up.
 */
export function ProductTour({ screens, focus, wallet }: { screens: TourScreens; focus: TourFocus; wallet: string }) {
  const ref = useRef<HTMLElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const layers = useRef<(HTMLDivElement | null)[]>([]);
  const reduced = useReducedMotion();
  const [step, setStep] = useState(0);

  // Where each screenshot sits on the screen: the report and the table fill its width from the top;
  // the plan is centred over the table.
  const fill = (img: StaticImageData) => ({ x: 0, y: 0, w: 1, h: SCREEN / (img.width / img.height) });
  const planW = (PLAN_H / SCREEN) * (screens.plan.width / screens.plan.height);
  const planPlace = { x: (1 - planW) / 2, y: (1 - PLAN_H) / 2, w: planW, h: PLAN_H };
  const shots = [
    shotFor(onScreen(focus.report, fill(screens.report), [0.08, 0.17, 0.84, 0.2])),
    shotFor(onScreen(focus.flags, fill(screens.flags), [0.6, 0.1, 0.3, 0.8])),
    shotFor(onScreen(focus.plan, planPlace, [planPlace.x, 0.1, planPlace.w, 0.35])),
  ];

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduced) {
      layers.current.forEach((l) => l?.style.setProperty("--z", "1"));
      return;
    }
    let raf = 0;
    const measure = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      // The screen tilts up while the section comes up; the steps follow the pinned scroll after.
      const enter = clamp(1 - r.top / vh, 0, 1);
      frame.current?.style.setProperty("--tilt", String((1 - enter) ** 2));
      const q = r.height > vh ? clamp(-r.top / (r.height - vh), 0, 1) : 0;
      const next = q >= AT[2] ? 2 : q >= AT[1] ? 1 : 0;
      layers.current.forEach((l, i) => {
        // Each step opens wide, then pushes in; steps already passed stay close, later ones wide.
        const local = clamp((q - AT[i]) / (AT[i + 1] - AT[i]), 0, 1);
        const z = i < next ? 1 : i > next ? 0 : smooth(clamp((local - 0.12) / 0.45, 0, 1));
        l?.style.setProperty("--z", z.toFixed(4));
      });
      setStep((before) => (before === next ? before : next));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [reduced]);

  /** Picking a step scrolls to where its close-up is (or, with reduced motion, just shows it). */
  const go = (i: number) => {
    const el = ref.current;
    if (reduced || !el) {
      setStep(i);
      return;
    }
    const top = el.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: top + (el.offsetHeight - window.innerHeight) * (AT[i] + (AT[i + 1] - AT[i]) * 0.62), behavior: "smooth" });
  };

  const vars = (shot: Shot) =>
    ({ "--s": shot.s, "--tx": shot.tx, "--ty": shot.ty, "--bx": shot.box[0], "--by": shot.box[1], "--bw": shot.box[2], "--bh": shot.box[3] }) as CSSProperties;
  const mark = (i: number) => (
    <div className="tour-mark" aria-hidden="true">
      <span className="tour-tag label">{STEPS[i].tag}</span>
    </div>
  );

  return (
    <section ref={ref} aria-label="What a report holds" className="relative" style={{ height: reduced ? undefined : "360vh" }}>
      <div className={`${reduced ? "py-20 sm:py-28" : "sticky top-0 h-svh"} flex items-center overflow-hidden`}>
        <div className="mx-auto grid w-full max-w-6xl items-center gap-6 px-5 sm:px-8 lg:grid-cols-[minmax(0,0.72fr)_minmax(0,1.28fr)] lg:gap-12">
          <div>
            <h2 className="font-display text-balance text-4xl leading-[1.02] text-ink sm:text-5xl lg:text-[3.4rem]">
              The number, the reasons, <em>and the way out.</em>
            </h2>
            <ol className="mt-6 space-y-1 sm:mt-10 sm:space-y-3">
              {STEPS.map((s, i) => (
                <li key={s.title}>
                  <button
                    type="button"
                    onClick={() => go(i)}
                    aria-current={i === step ? "step" : undefined}
                    className="block w-full border-l-2 py-1 pl-4 text-left transition-[opacity,border-color] duration-500"
                    style={{ opacity: i === step ? 1 : 0.4, borderColor: i === step ? "var(--color-loss)" : "var(--color-rule-2)" }}
                  >
                    <span className="label text-ink-3">0{i + 1}</span>
                    <span className="font-display ml-3 text-2xl leading-tight text-ink sm:text-3xl">{s.title}</span>
                    <span className={`mt-1 text-sm leading-relaxed text-ink-2 ${i === step ? "block" : "hidden lg:block"}`}>{s.body}</span>
                  </button>
                </li>
              ))}
            </ol>
          </div>

          <figure className="tour-stage">
            <div ref={frame} className="tour-frame border border-ink bg-sheet shadow-[0_40px_80px_-40px_rgb(23_20_15/0.55)]" data-step={step}>
              <div className="flex items-center justify-between gap-4 border-b border-ink px-3 py-2">
                <span className="label truncate text-ink-3">/w/{shortAddress(wallet)}</span>
                <span className="label hidden text-ink-3 sm:inline">
                  0{step + 1} · {STEPS[step].title}
                </span>
              </div>
              <div className="relative aspect-[3/2] overflow-hidden bg-paper">
                <div ref={(el) => void (layers.current[0] = el)} className="tour-layer" data-on={step === 0 || undefined} style={vars(shots[0])}>
                  <div className="tour-zoom">
                    <Image src={screens.report} alt="The top of the report: paper value struck through, exit value, the haircut, and where the exit value comes from" placeholder="blur" sizes="(min-width: 1024px) 1400px, 200vw" className="h-auto w-full" />
                  </div>
                  {mark(0)}
                </div>
                <div ref={(el) => void (layers.current[1] = el)} className="tour-layer" data-on={step === 1 || undefined} style={vars(shots[1])}>
                  <div className="tour-zoom">
                    <Image src={screens.flags} alt="The token table: each holding's paper value, exit value, haircut, source, days to exit and flags" sizes="(min-width: 1024px) 1400px, 200vw" className="h-auto w-full" />
                  </div>
                  {mark(1)}
                </div>
                <div ref={(el) => void (layers.current[2] = el)} className="tour-layer" data-on={step === 2 || undefined} style={vars(shots[2])}>
                  <div className="tour-zoom">
                    <Image src={screens.flags} alt="" sizes="(min-width: 1024px) 760px, 100vw" className="h-auto w-full opacity-60 blur-[1px]" />
                    <div className="absolute inset-0 bg-ink/50" />
                    <Image
                      src={screens.plan}
                      alt="The exit plan: selling now against selling over days, with the first tranche to sign"
                      sizes="(min-width: 1024px) 900px, 120vw"
                      className="absolute border border-ink shadow-[0_20px_40px_-12px_rgb(23_20_15/0.7)]"
                      style={{ left: `${planPlace.x * 100}%`, top: `${planPlace.y * 100}%`, width: `${planPlace.w * 100}%`, height: `${planPlace.h * 100}%` }}
                    />
                  </div>
                  {mark(2)}
                </div>
              </div>
            </div>
            <figcaption className="mt-4 flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-ink-3">
              <span>Screens from the live report of the sample wallet.</span>
              <Link href={`/w/${wallet}`} className="text-ink-2 underline decoration-rule-2 underline-offset-4 hover:text-ink hover:decoration-loss">
                Open it
              </Link>
            </figcaption>
          </figure>
        </div>
      </div>
    </section>
  );
}
