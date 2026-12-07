"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ReceiptScene } from "./ReceiptScene";
import type { LandingSample } from "./ReceiptPaper";
import { Tape, type TapeData } from "./Tape";

export type StageMode = "2d" | "3d";

/** The 3D section's progress as the scene shows it (eased), shared with the page around the printer. */
function createProgress() {
  let value = 0;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: number) => {
      value = next;
      listeners.forEach((l) => l());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
export type ProgressStore = ReturnType<typeof createProgress>;

/** Set on <html> before the first paint (app/layout.tsx) when the browser can run the 3D scene and motion is welcome. */
const CAPABLE = "stage-3d";

/**
 * The hero and the print section, with one 3D printer behind both. The canvas sticks to the
 * screen while the page scrolls around it. With the 3D scene the receipt is then cut down to its
 * totals and the tape of real quotes unrolls from them; without WebGL, or with reduced motion, the
 * 2D receipt stays and the tape follows it on its own. The 2D versions are what the server renders.
 */
export function Stage({ sample, tape, children }: { sample: LandingSample; tape: TapeData; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [progress] = useState(createProgress);
  const [mode, setMode] = useState<StageMode>("2d");

  // The canvas layer reaches up over the header, so it is stuck to the screen from the first pixel
  // of scrolling (otherwise it would ride up with the page for the header's height, then stop). It
  // ends with this element, so it lets go exactly when the print section does.
  useLayoutEffect(() => {
    const rootEl = root.current;
    const layerEl = layer.current;
    if (!rootEl || !layerEl) return;
    const place = () => {
      layerEl.style.top = `${-(rootEl.getBoundingClientRect().top + window.scrollY)}px`;
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(rootEl);
    const header = document.querySelector("header");
    if (header) ro.observe(header);
    window.addEventListener("resize", place);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", place);
    };
  }, []);

  useEffect(() => {
    const html = document.documentElement;
    if (!html.classList.contains(CAPABLE) || !root.current || !canvas.current) return;
    let dispose: (() => void) | undefined;
    let cancelled = false;
    const fallBack = () => {
      html.classList.remove(CAPABLE);
      setMode("2d");
      dispose?.();
      dispose = undefined;
    };
    const el = { root: root.current, canvas: canvas.current };
    import("./printer3d")
      .then(({ mountStage }) => mountStage({ ...el, sample, onProgress: progress.set, onReady: () => setMode("3d"), onLost: fallBack }))
      .then((d) => {
        if (cancelled) d();
        else dispose = d;
      })
      .catch((error: unknown) => {
        console.warn("3D stage unavailable, showing the 2D version.", error);
        if (!cancelled) fallBack();
      });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [sample, progress]);

  return (
    <>
      <div ref={root} className="relative">
        <div ref={layer} aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0">
          <div className={`sticky top-0 h-svh transition-opacity duration-1000 ${mode === "3d" ? "opacity-100" : "opacity-0"}`}>
            <canvas ref={canvas} className="block h-full w-full" />
          </div>
        </div>
        <div className="relative">{children}</div>
        <ReceiptScene sample={sample} stage={{ mode, progress }} tape={tape} />
      </div>
      {mode !== "3d" && <Tape data={tape} />}
    </>
  );
}
