import { describe, expect, it } from "vitest";
import { counted, errorPct, haircutPct, signedUsd, usd } from "./format";

describe("usd", () => {
  it("keeps the usual precision for ordinary amounts", () => {
    expect(usd(215060.96)).toBe("$215,061");
    expect(usd(18.31)).toBe("$18.31");
    expect(usd(0.0017)).toBe("$0.0017");
    expect(usd(0)).toBe("$0.00");
    expect(usd(null)).toBe("—");
  });
  it("formats compact values for large amounts and preserves exact below threshold", () => {
    expect(usd(215060.96, { compact: true })).toBe("$215.1K");
    expect(usd(1_250_000, { compact: true })).toBe("$1.3M");
    expect(usd(9_500, { compact: true })).toBe("$9,500");
    expect(signedUsd(-42500, { compact: true })).toBe("−$42.5K");
  });
  it("shows two significant digits for sub-cent dust instead of $0.0000", () => {
    expect(usd(0.00002493)).toBe("$0.000025");
    expect(usd(0.0000000312)).toBe("$0.000000031");
    expect(usd(-0.00002493)).toBe("-$0.000025");
  });
});

describe("haircutPct", () => {
  it("shows a loss as a plain percentage", () => {
    expect(haircutPct(0.234)).toBe("23.4%");
    expect(haircutPct(0)).toBe("0.0%");
  });
  it("shows a quote above paper value as a gain, never as a negative haircut", () => {
    expect(haircutPct(-0.639)).toBe("+63.9%");
    expect(haircutPct(-0.0002)).toBe("0.0%");
    expect(haircutPct(null)).toBe("—");
  });
});

describe("errorPct", () => {
  it("is a signed percentage, capped where the exact figure stops meaning anything", () => {
    expect(errorPct(0.152)).toBe("+15.2%");
    expect(errorPct(-0.097)).toBe("-9.7%");
    expect(errorPct(4.09)).toBe("+409.0%");
    expect(errorPct(156840890715.18)).toBe("over +1,000%");
    expect(errorPct(null)).toBe("—");
  });
});

describe("counted", () => {
  it("puts the noun in the singular for one and in the plural otherwise", () => {
    expect(counted(1, "day")).toBe("1 day");
    expect(counted(2, "day")).toBe("2 days");
    expect(counted(0, "daily reminder")).toBe("0 daily reminders");
    expect(counted(21, "daily reminder")).toBe("21 daily reminders");
  });
});
