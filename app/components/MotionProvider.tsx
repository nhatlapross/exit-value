"use client";

import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";

/**
 * Global Motion configuration: respects the user's OS `prefers-reduced-motion` setting across
 * every animated loading indicator, receipt transition, and live-quote reveal.
 */
export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
