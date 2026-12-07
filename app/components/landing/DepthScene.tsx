"use client";

import { useCallback, useEffect, useRef } from "react";
import { pct, usd } from "@/lib/format";
import { span, useReducedMotion, useScrollProgress } from "./motion";

// A worked example of the formula, not a measurement: one pool, this deep.
const DEPTH = 50_000;
const MAX_MULTIPLE = 3;
const MAX_SALE = DEPTH * MAX_MULTIPLE;
/** The sale is drawn as steps of this many dollars at the paper price. */
const STEP = 5_000;
const STEPS = MAX_SALE / STEP;

// Plot geometry (SVG user units).
const W = 640;
const H = 400;
const LEFT = 56;
const RIGHT = 18;
const TOP = 34;
const BOTTOM = 46;
const x = (dollars: number) => LEFT + (dollars / MAX_SALE) * (W - LEFT - RIGHT);
const y = (share: number) => TOP + (1 - share) * (H - TOP - BOTTOM);
/** Share of paper value a constant-product pool pays for a sale of V dollars, before the fee. */
const paid = (v: number) => DEPTH / (DEPTH + v);
/**
 * What one step of the sale, from a to b dollars, is paid per dollar of paper value: the pool's
 * price falls with every token, so each step sells lower than the one before. The steps' areas add
 * up exactly to V · D ÷ (D + V).
 */
const stepPrice = (a: number, b: number) => (DEPTH * DEPTH) / ((DEPTH + a) * (DEPTH + b));
const k = (n: number) => (n >= 1000 ? `$${Math.round(n / 1000)}k` : usd(n));
// SVG text is sized in the drawing's own units; on a phone the drawing is about half as wide.
const TEXT = "text-[20px] sm:text-[11px]";

const BAR_INDICES = Array.from({ length: STEPS }, (_, i) => i);

function stateFor(t: number) {
  // Gentle curve: gives immediate visual response on scroll while still spending more scroll on small sales.
  const sold = Math.max(STEP * 0.2, Math.pow(t, 1.35) * MAX_SALE);
  const share = paid(sold);
  const lost = 1 - share;
  const marginal = stepPrice(sold, sold);
  const front = x(sold);
  return { sold, share, lost, marginal, front };
}

function buildLostPath(sold: number, front: number) {
  let d = `M${x(0)},${y(1)}`;
  for (let i = 0; i < STEPS; i++) {
    const a = i * STEP;
    if (sold <= a) break;
    const end = Math.min(a + STEP, sold);
    const py = y(stepPrice(a, end));
    d += ` L${x(a)},${py} L${x(end)},${py}`;
  }
  return `${d} L${front},${y(1)} Z`;
}

/**
 * A pinned scene: the sale grows with the scroll and walks down the pool one step at a time. Each
 * bar is what a slice of the sale is paid; the hatched red space above the bars, up to the paper
 * price, is the haircut. Driven via direct DOM/SVG refs inside useScrollProgress (zero React
 * re-renders on scroll).
 */
export function DepthScene() {
  const sectionRef = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();

  const formulaSold1Ref = useRef<HTMLSpanElement>(null);
  const formulaSold2Ref = useRef<HTMLSpanElement>(null);
  const formulaPaidRef = useRef<HTMLSpanElement>(null);
  const youSellRef = useRef<HTMLElement>(null);
  const poolPaysRef = useRef<HTMLElement>(null);
  const haircutRef = useRef<HTMLElement>(null);
  const cardSoldRef = useRef<HTMLSpanElement>(null);
  const cardPaidRef = useRef<HTMLSpanElement>(null);
  const bigHaircutRef = useRef<HTMLParagraphElement>(null);
  const lostPathRef = useRef<SVGPathElement>(null);
  const barRefs = useRef<(SVGRectElement | null)[]>([]);
  const prevGrownRef = useRef<number[]>(BAR_INDICES.map(() => -1));
  const frontLineRef = useRef<SVGLineElement>(null);
  const frontDotRef = useRef<SVGCircleElement>(null);
  const frontTextRef = useRef<SVGTextElement>(null);

  const apply = useCallback((t: number) => {
    const { sold, share, lost, marginal, front } = stateFor(t);
    const soldK = k(sold);
    const soldUsd = usd(sold);
    const paidUsd = usd(sold * share);

    if (formulaSold1Ref.current) formulaSold1Ref.current.textContent = soldK;
    if (formulaSold2Ref.current) formulaSold2Ref.current.textContent = soldK;
    if (formulaPaidRef.current) formulaPaidRef.current.textContent = paidUsd;
    if (youSellRef.current) youSellRef.current.textContent = soldUsd;
    if (poolPaysRef.current) poolPaysRef.current.textContent = paidUsd;
    if (haircutRef.current) haircutRef.current.textContent = `−${pct(lost)}`;
    if (cardSoldRef.current) cardSoldRef.current.textContent = soldUsd;
    if (cardPaidRef.current) cardPaidRef.current.textContent = paidUsd;
    if (bigHaircutRef.current) bigHaircutRef.current.textContent = `−${pct(lost, lost < 0.1 ? 1 : 0)}`;

    if (lostPathRef.current) {
      lostPathRef.current.setAttribute("d", buildLostPath(sold, front));
    }

    const prevGrown = prevGrownRef.current;
    for (let i = 0; i < STEPS; i++) {
      const rect = barRefs.current[i];
      if (!rect) continue;
      const a = i * STEP;
      const b = a + STEP;
      const grown = Math.min(1, Math.max(0, (sold - a) / STEP));
      if (grown === prevGrown[i]) continue;
      prevGrown[i] = grown;
      if (grown > 0) {
        const end = Math.min(b, sold);
        const price = stepPrice(a, Math.max(a, end));
        const topY = y(price);
        rect.setAttribute("width", String(Math.max(0.5, x(end) - x(a) - 2)));
        rect.setAttribute("y", String(topY));
        rect.setAttribute("height", String(y(0) - topY));
        rect.setAttribute("fill", grown < 1 ? "var(--color-paper)" : "url(#depth-bar)");
        rect.style.display = "";
      } else {
        rect.style.display = "none";
      }
    }

    const frontStr = String(front);
    if (frontLineRef.current) {
      frontLineRef.current.setAttribute("x1", frontStr);
      frontLineRef.current.setAttribute("x2", frontStr);
    }
    const yMarg = y(marginal);
    if (frontDotRef.current) {
      frontDotRef.current.setAttribute("cx", frontStr);
      frontDotRef.current.setAttribute("cy", String(yMarg));
    }
    if (frontTextRef.current) {
      const flip = front > W * 0.62;
      frontTextRef.current.setAttribute("x", String(front + (flip ? -12 : 12)));
      frontTextRef.current.setAttribute("y", String(yMarg < TOP + 40 ? yMarg + 26 : Math.min(yMarg - 12, y(0) - 30)));
      frontTextRef.current.setAttribute("text-anchor", flip ? "end" : "start");
      frontTextRef.current.textContent = `next token: ${pct(marginal, 0)} of paper price`;
    }
  }, []);

  useScrollProgress(
    sectionRef,
    (q) => {
      apply(span(q, 0.01, 0.96));
    },
    { enabled: !reduced },
  );

  useEffect(() => {
    if (reduced) apply(1 / 3);
  }, [reduced, apply]);

  // Initial SSR values (reduced-motion shows the mid-example; interactive starts at t = 0).
  const initial = stateFor(reduced ? 1 / 3 : 0);

  return (
    <section ref={sectionRef} aria-label="Why a pool cannot pay the paper price" className="relative" style={{ height: reduced ? undefined : "190svh" }}>
      <div className={`${reduced ? "py-16" : "sticky top-0 h-svh"} flex items-center overflow-hidden`}>
        <div className="mx-auto grid w-full max-w-6xl items-center gap-5 px-5 sm:gap-8 sm:px-8 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-14">
          <div>
            <p className="label text-ink-3">Why the two numbers differ</p>
            <h2 className="font-display mt-2 text-balance text-3xl leading-[1.02] text-ink sm:mt-3 sm:text-5xl lg:text-[3.4rem]">
              A price is for one token. <em className="lg:block">A sale walks down the pool.</em>
            </h2>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-ink-2 sm:mt-5 sm:text-base">
              A pool holds two piles. Every token you bring pushes the price of the next one down, so each slice of a sale is paid less than the one before. Sell{" "}
              <span className="tabular text-ink">V</span> dollars into a pool <span className="tabular text-ink">D</span> dollars deep and it pays
            </p>
            <div className="tabular mt-3 inline-block border border-ink bg-sheet px-3 py-2 text-sm text-ink">
              <p>V · D ÷ (D + V), less the pool&apos;s fee</p>
              <p className="mt-1 hidden text-ink-3 sm:block">
                <span ref={formulaSold1Ref}>{k(initial.sold)}</span> · {k(DEPTH)} ÷ ({k(DEPTH)} + <span ref={formulaSold2Ref}>{k(initial.sold)}</span>) ={" "}
                <span ref={formulaPaidRef} className="font-semibold text-ink">
                  {usd(initial.sold * initial.share)}
                </span>
              </p>
            </div>
            <dl className="tabular mt-4 grid max-w-md grid-cols-3 gap-4 border-t border-rule pt-4 sm:mt-6 sm:pt-5">
              <div>
                <dt className="label text-ink-3">You sell</dt>
                <dd ref={youSellRef} className="mt-1 text-xl font-medium text-ink sm:text-2xl">
                  {usd(initial.sold)}
                </dd>
              </div>
              <div>
                <dt className="label text-ink-3">Pool pays</dt>
                <dd ref={poolPaysRef} className="mt-1 text-xl font-semibold text-ink sm:text-2xl">
                  {usd(initial.sold * initial.share)}
                </dd>
              </div>
              <div>
                <dt className="label text-loss">Haircut</dt>
                <dd ref={haircutRef} className="mt-1 text-xl font-semibold text-loss sm:text-2xl">
                  −{pct(initial.lost)}
                </dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-ink-3">An example pool {usd(DEPTH)} deep, before its fee. In a report, D is measured for each token from CoinGecko pool data.</p>
          </div>

          <figure className="depth-card relative overflow-hidden bg-ink p-3 text-paper sm:p-6">
            <div className="flex items-start justify-between gap-4 px-1">
              <div>
                <p className="label text-paper/60">Selling into a {k(DEPTH)} pool</p>
                <p className="tabular mt-1 text-sm text-paper/80 sm:text-base">
                  <span ref={cardSoldRef}>{usd(initial.sold)}</span> on paper,{" "}
                  <span ref={cardPaidRef} className="font-semibold text-paper">
                    {usd(initial.sold * initial.share)}
                  </span>{" "}
                  paid
                </p>
              </div>
              <p ref={bigHaircutRef} className="tabular text-right text-4xl font-semibold leading-none text-loss sm:text-6xl" aria-hidden="true">
                −{pct(initial.lost, initial.lost < 0.1 ? 1 : 0)}
              </p>
            </div>
            <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`How selling into a pool ${usd(DEPTH)} deep reduces the payout below paper value`} className="mt-2 h-auto w-full">
              <defs>
                <pattern id="depth-lost" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <line x1="0" y1="0" x2="0" y2="8" stroke="var(--color-loss)" strokeWidth="2.2" />
                </pattern>
                <linearGradient id="depth-bar" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="var(--color-paper)" />
                  <stop offset="1" stopColor="var(--color-paper)" stopOpacity="0.55" />
                </linearGradient>
              </defs>

              {[0.25, 0.5, 0.75].map((s) => (
                <g key={s}>
                  <line x1={LEFT} x2={W - RIGHT} y1={y(s)} y2={y(s)} stroke="currentColor" strokeOpacity={0.12} strokeWidth={1} />
                  <text x={LEFT - 10} y={y(s) + 4} textAnchor="end" fill="currentColor" fillOpacity={0.5} className={`tabular ${TEXT}`}>
                    {s * 100}%
                  </text>
                </g>
              ))}
              <text x={LEFT - 10} y={y(1) + 4} textAnchor="end" fill="currentColor" fillOpacity={0.7} className={`tabular ${TEXT}`}>
                100%
              </text>
              {[0, 1, 2, 3].map((m) => (
                <text key={m} x={x(m * DEPTH)} y={H - BOTTOM + 24} textAnchor={m === 3 ? "end" : m === 0 ? "start" : "middle"} fill="currentColor" fillOpacity={0.5} className={`tabular ${TEXT}`}>
                  {m === 0 ? "$0" : `${k(m * DEPTH)}${m === 1 ? " = D" : ""}`}
                </text>
              ))}

              {/* What is lost: everything between the paper price and the steps, so far. */}
              <path ref={lostPathRef} d={buildLostPath(initial.sold, initial.front)} fill="url(#depth-lost)" opacity={0.9} />
              {/* The steps: each slice of the sale at what the pool pays for it. */}
              {BAR_INDICES.map((i) => {
                const a = i * STEP;
                const b = a + STEP;
                const grown = Math.min(1, Math.max(0, (initial.sold - a) / STEP));
                const end = Math.min(b, Math.max(a, initial.sold));
                const price = stepPrice(a, end);
                return (
                  <rect
                    key={a}
                    ref={(el) => void (barRefs.current[i] = el)}
                    x={x(a) + 1}
                    width={grown > 0 ? Math.max(0.5, x(end) - x(a) - 2) : 0}
                    y={y(price)}
                    height={y(0) - y(price)}
                    fill={grown < 1 ? "var(--color-paper)" : "url(#depth-bar)"}
                    rx={1.5}
                    style={{ display: grown > 0 ? undefined : "none" }}
                  />
                );
              })}
              <line x1={LEFT} x2={W - RIGHT} y1={y(1)} y2={y(1)} stroke="currentColor" strokeOpacity={0.75} strokeWidth={1.5} strokeDasharray="6 5" />
              <text x={W - RIGHT} y={y(1) - 10} textAnchor="end" fill="currentColor" fillOpacity={0.7} className={`label ${TEXT}`}>
                Paper price
              </text>
              <line x1={LEFT} x2={W - RIGHT} y1={y(0)} y2={y(0)} stroke="currentColor" strokeOpacity={0.4} strokeWidth={1} />

              {/* The front of the sale: what the next token would be paid now. */}
              <line ref={frontLineRef} x1={initial.front} x2={initial.front} y1={y(1)} y2={y(0)} stroke="var(--color-loss)" strokeWidth={2} />
              <circle ref={frontDotRef} cx={initial.front} cy={y(initial.marginal)} r={6.5} fill="var(--color-loss)" stroke="var(--color-ink)" strokeWidth={2.5} />
              {/* Beside the dot, below it while it is still near the paper price; a halo keeps it clear of the bars. */}
              <text
                ref={frontTextRef}
                x={initial.front + (initial.front > W * 0.62 ? -12 : 12)}
                y={y(initial.marginal) < TOP + 40 ? y(initial.marginal) + 26 : Math.min(y(initial.marginal) - 12, y(0) - 30)}
                textAnchor={initial.front > W * 0.62 ? "end" : "start"}
                fill="currentColor"
                stroke="var(--color-ink)"
                strokeWidth={5}
                strokeLinejoin="round"
                paintOrder="stroke"
                className={`tabular ${TEXT}`}
              >
                next token: {pct(initial.marginal, 0)} of paper price
              </text>
              <text x={x(MAX_SALE / 2)} y={H - 4} textAnchor="middle" fill="currentColor" fillOpacity={0.5} className={`label ${TEXT}`}>
                Dollars sold, at the paper price
              </text>
            </svg>
            <figcaption className="label mt-1 hidden px-1 text-paper/50 sm:block">Each bar is one {k(STEP)} slice of the sale at what the pool pays for it</figcaption>
          </figure>
        </div>
      </div>
    </section>
  );
}
