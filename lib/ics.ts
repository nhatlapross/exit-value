/** Minimal iCalendar (RFC 5545) writer for exit-plan reminders. Pure, no dependencies. */

export interface IcsEvent {
  uid: string;
  start: Date;
  durationMinutes: number;
  summary: string;
  description: string;
  url?: string;
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");

/** TEXT values: backslash, semicolon, comma and line breaks are escaped. */
export const escapeIcsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Content lines are at most 75 octets; longer ones continue on lines that start with a space. */
export function foldIcsLine(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    // Continuation lines spend one octet on the leading space.
    if (bytes + n > (out.length === 0 ? 75 : 74)) {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

export function buildIcs(events: IcsEvent[], now: Date): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Exit Value//Exit plan//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  for (const e of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.uid}`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART:${stamp(e.start)}`,
      `DURATION:PT${Math.max(1, Math.round(e.durationMinutes))}M`,
      `SUMMARY:${escapeIcsText(e.summary)}`,
      `DESCRIPTION:${escapeIcsText(e.description)}`,
      ...(e.url ? [`URL:${e.url}`] : []),
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeIcsText(e.summary)}`,
      "TRIGGER:PT0M",
      "END:VALARM",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}

/** Most reminders one file will hold; longer plans say so in the last one. */
export const MAX_PLAN_REMINDERS = 30;

/**
 * One reminder per remaining day of a gradual exit plan. Tranche 1 is today's (sold from the app),
 * so reminders start tomorrow with tranche 2, at the same time of day.
 */
export function planReminders(input: { symbol: string; mint: string; tranches: number; participation: number; planUrl: string; blinkUrl: string; now: Date }): IcsEvent[] {
  const total = Math.max(0, Math.floor(input.tranches) - 1);
  const count = Math.min(total, MAX_PLAN_REMINDERS);
  const share = `${Math.round(input.participation * 100)}%`;
  return Array.from({ length: count }, (_, i) => {
    const k = i + 2;
    const last = i === count - 1 && total > count;
    return {
      uid: `exit-plan-${input.mint}-${input.now.getTime()}-${k}@exitvalue`,
      start: new Date(input.now.getTime() + (i + 1) * 86_400_000),
      durationMinutes: 15,
      summary: `Sell ${input.symbol}: tranche ${k} of ${input.tranches}`,
      description: [
        `Today's tranche of your ${input.symbol} exit plan: ${share} of the token's 24h trading volume, or what is left if that is smaller.`,
        `Open the plan and sign in your wallet: ${input.planUrl}`,
        `Or use the Blink ("Sell today's tranche"): ${input.blinkUrl}`,
        "The tranche is sized from that day's volume, so it can differ from the estimate made when the plan was created. You see the minimum USDC before signing.",
        ...(last ? [`This file holds ${count} reminders; the plan runs ${input.tranches} days. Create new reminders from the plan when these run out.`] : []),
        "Exit Value never holds keys or funds. Not financial advice.",
      ].join("\n"),
      url: input.planUrl,
    };
  });
}
