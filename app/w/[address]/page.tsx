import type { Metadata } from "next";
import { connection } from "next/server";
import Link from "next/link";
import { Suspense } from "react";
import { isSolanaAddress, shortAddress } from "@/lib/address";
import { usd } from "@/lib/format";
import { buildReport } from "@/lib/server/report";
import { Attribution, Wordmark } from "../../components/ui";
import { WalletInput } from "../../components/WalletInput";
import { WalletProviders } from "../../components/WalletProviders";
import { Report } from "./Report";

export async function generateMetadata({ params }: PageProps<"/w/[address]">): Promise<Metadata> {
  const { address } = await params;
  if (!isSolanaAddress(address)) return { title: "Invalid wallet" };
  // The report reads the clock and live APIs, so it must run at request time.
  await connection();
  const title = `Exit value of ${shortAddress(address)}`;
  try {
    const r = await buildReport(address);
    const description = `Paper value ${usd(r.totals.paperValue)}. Exit value ${usd(r.totals.exitValue)} (${(r.totals.haircut * 100).toFixed(1)}% haircut). Data by CoinGecko API.`;
    return { title, description, openGraph: { title, description }, twitter: { card: "summary_large_image", title, description } };
  } catch {
    return { title };
  }
}

/**
 * The title and description above are computed per request, while everything this page renders on
 * the server is a static shell (the report loads in the browser). Next.js asks for that
 * combination to be stated on purpose: this component renders nothing and marks the page as having
 * request-time content, so the metadata streams in after the shell.
 */
async function Connection() {
  await connection();
  return null;
}

function DynamicMarker() {
  return (
    <Suspense>
      <Connection />
    </Suspense>
  );
}

export default function WalletPage({ params }: PageProps<"/w/[address]">) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b border-rule">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-5">
            <Link href="/" aria-label="Exit Value, home">
              <Wordmark />
            </Link>
            <Link
              href="/accuracy"
              className="font-mono text-xs uppercase tracking-wider text-ink-2 underline decoration-rule-2 underline-offset-4 transition hover:text-ink hover:decoration-ink"
            >
              Accuracy study
            </Link>
          </div>
          <div className="order-3 w-full sm:order-2 sm:max-w-sm sm:flex-1">
            <WalletInput compact placeholder="Switch wallet address…" submitLabel="Check" />
          </div>
          <div className="order-2 hidden lg:order-3 lg:block">
            <Attribution />
          </div>
        </div>
      </header>
      <WalletProviders>
        <Suspense fallback={<ReportSkeleton />}>
          {params.then(({ address }) => (
            <Report key={address} address={address} />
          ))}
        </Suspense>
      </WalletProviders>
      <DynamicMarker />
    </div>
  );
}

function ReportSkeleton() {
  return (
    <div className="mx-auto w-full max-w-6xl animate-pulse px-4 py-10 sm:px-6">
      <div className="h-6 w-64 rounded bg-sheet-2" />
      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        <div className="h-36 rounded-[3px] bg-sheet" />
        <div className="h-36 rounded-[3px] bg-sheet" />
      </div>
    </div>
  );
}
