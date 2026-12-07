/**
 * Prints the accuracy summary of one or more study datasets for every model version, by replaying
 * the models over the recorded inputs.
 * Usage: npm run script scripts/accuracy-report.ts data/study/validation.json [more.json…]
 */
import { readFileSync } from "node:fs";
import { replay, summarize, type AccuracyDataset, type ErrorStats } from "../lib/engine/accuracy";
import { MODEL_V1, MODEL_V2, MODEL_V3, MODEL_V4, MODEL_V5, MODEL_V6, MODEL_V7, MODEL_V8, MODEL_V9, MODEL_V10 } from "../lib/engine/models";

const pct = (x: number | null) => (x === null ? "—" : (x * 100).toFixed(1) + "%");
const line = (name: string, s: ErrorStats) =>
  console.log(
    `  ${name.padEnd(52)} n ${String(s.n).padStart(3)}  median ${pct(s.medianAbs).padStart(7)}  p75 ${pct(s.p75Abs).padStart(7)}  p90 ${pct(s.p90Abs).padStart(8)}  bias ${pct(s.medianSigned).padStart(7)}  within 10% ${pct(s.within10).padStart(6)}  within 20% ${pct(s.within20).padStart(6)}`,
  );

for (const file of process.argv.slice(2)) {
  const ds = JSON.parse(readFileSync(file, "utf8")) as AccuracyDataset;
  if (ds.version !== 2) {
    console.log(`\n${file}: not a version 2 dataset (no recorded inputs), skipped`);
    continue;
  }
  console.log(`\n=== ${file}  (${ds.startedAt} to ${ds.finishedAt})`);
  let first = true;
  for (const model of [MODEL_V1, MODEL_V2, MODEL_V3, MODEL_V4, MODEL_V5, MODEL_V6, MODEL_V7, MODEL_V8, MODEL_V9, MODEL_V10]) {
    const s = summarize(replay(ds.observations, model));
    if (first) {
      console.log(`positions ${s.positions}, quoted ${s.quoted}, no route ${s.noRoute}, failed ${s.failed}, wallets ${s.wallets}, tokens ${s.tokens}`);
      line("Paper value", s.paper);
      first = false;
    }
    console.log(`-- ${model.label}`);
    line("All quoted positions", s.model);
    console.log(
      `  no route: valued above $0 in ${s.unsellable.modelAboveZero} of ${s.unsellable.n}, $${s.unsellable.modelUsd.toFixed(0)} in total (paper $${s.unsellable.paperUsd.toFixed(0)}); quoted positions counted as $0: ${s.quotedAtZero}`,
    );
    for (const g of [...s.bySize, ...s.byLevel, ...s.byPoolType, ...s.byActivity]) if (g.n) line(g.label, g.model);
    if (s.best.partsQuoted) {
      const b = s.best;
      console.log(
        `  best single order: parts quoted for ${b.partsQuoted}; a part paid as much or more than the full balance in ${b.partBeatFull}; ${b.soldInPart} of ${b.noRouteAtFullSize} with no route at full size sold in part; nothing sold of ${b.unsellable.n} (model gave them $${b.unsellable.modelUsd.toFixed(0)}, ${b.unsellable.modelAboveZero} above $0)`,
      );
      line("Against the best single order, all sellable", b.model);
      line("  paper value, same positions", b.paper);
      line("Positions with parts quoted, vs best order", b.partsModel);
      line("  the same, vs the full-balance quote", b.partsModelVsFull);
    }
  }
}
