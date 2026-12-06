"use client";

import Image from "next/image";
import { useState } from "react";

/**
 * A token's icon from CoinGecko, resized by the image optimizer, or its first letter in a circle
 * when CoinGecko has none or the image does not load. Decorative: the symbol is always next to it.
 */
export function TokenIcon({ src, symbol, size = 24, className = "" }: { src?: string | null; symbol: string; size?: number; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const box = { width: size, height: size };
  if (!src || failed === src) {
    const letter = [...(symbol.trim() || "?")][0].toUpperCase();
    return (
      <span
        aria-hidden="true"
        data-token-monogram=""
        className={`inline-grid shrink-0 place-items-center rounded-full bg-sheet-2 font-mono font-semibold leading-none text-ink-3 ring-1 ring-inset ring-rule ${className}`}
        style={{ ...box, fontSize: Math.round(size * 0.46) }}
      >
        {letter}
      </span>
    );
  }
  return (
    <Image
      src={src}
      alt=""
      width={size}
      height={size}
      sizes={`${size}px`}
      onError={() => setFailed(src)}
      className={`inline-block shrink-0 rounded-full bg-sheet-2 object-cover ring-1 ring-rule ${className}`}
      style={box}
    />
  );
}
