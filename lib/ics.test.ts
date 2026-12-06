import { describe, expect, it } from "vitest";
import { buildIcs, escapeIcsText, foldIcsLine, MAX_PLAN_REMINDERS, planReminders } from "./ics";

const now = new Date("2026-12-05T08:30:00.000Z");
const plan = (tranches: number) =>
  planReminders({ symbol: "QI", mint: "Mint111", tranches, participation: 0.1, planUrl: "https://example.test/w/W1?plan=Mint111", blinkUrl: "https://dial.to/?action=x", now });

describe("iCalendar text", () => {
  it("escapes backslashes, separators and line breaks", () => {
    expect(escapeIcsText("a,b;c\\d\ne")).toBe("a\\,b\\;c\\\\d\\ne");
  });
  it("folds lines longer than 75 octets and keeps short ones", () => {
    expect(foldIcsLine("SUMMARY:short")).toBe("SUMMARY:short");
    const folded = foldIcsLine("DESCRIPTION:" + "x".repeat(200));
    const parts = folded.split("\r\n");
    expect(parts.length).toBe(3);
    expect(parts[0].length).toBe(75);
    for (const p of parts.slice(1)) expect(p.startsWith(" ")).toBe(true);
    for (const p of parts) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(75);
    // Unfolding gives the original line back.
    expect(folded.replace(/\r\n /g, "")).toBe("DESCRIPTION:" + "x".repeat(200));
  });
  it("counts octets, not characters, when folding", () => {
    for (const p of foldIcsLine("SUMMARY:" + "é".repeat(100)).split("\r\n")) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(75);
  });
});

describe("planReminders", () => {
  it("starts tomorrow with tranche 2 and ends with the last tranche", () => {
    const ev = plan(4);
    expect(ev.map((e) => e.summary)).toEqual(["Sell QI: tranche 2 of 4", "Sell QI: tranche 3 of 4", "Sell QI: tranche 4 of 4"]);
    expect(ev[0].start.toISOString()).toBe("2026-12-06T08:30:00.000Z");
    expect(ev[2].start.toISOString()).toBe("2026-12-08T08:30:00.000Z");
    expect(ev[0].description).toContain("10% of the token's 24h trading volume");
    expect(new Set(ev.map((e) => e.uid)).size).toBe(3);
  });
  it("has nothing to schedule for a one-tranche plan", () => {
    expect(plan(1)).toEqual([]);
  });
  it("caps a long plan and says so in the last reminder", () => {
    const ev = plan(200);
    expect(ev.length).toBe(MAX_PLAN_REMINDERS);
    expect(ev.at(-1)!.description).toContain("the plan runs 200 days");
    expect(ev[0].description).not.toContain("the plan runs");
  });
});

describe("buildIcs", () => {
  const ics = buildIcs(plan(3), now);
  it("is a calendar with one event and one alarm per reminder, CRLF separated", () => {
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.match(/BEGIN:VEVENT/g)!.length).toBe(2);
    expect(ics.match(/BEGIN:VALARM/g)!.length).toBe(2);
    expect(ics).toContain("DTSTAMP:20261205T083000Z");
    expect(ics).toContain("DTSTART:20261206T083000Z");
    expect(ics).toContain("DURATION:PT15M");
    expect(ics.replace(/\r\n/g, "")).not.toContain("\n");
  });
  it("keeps every line within 75 octets", () => {
    for (const line of ics.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
});
