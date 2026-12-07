import { isSolanaAddress } from "./address";

export interface SampleWallet {
  address: string;
  shortLabel: string;
  label: string;
  description: string;
}

/**
 * Curated public Solana wallets for clients to test different exit-value scenarios.
 * Used as defaults whenever NEXT_PUBLIC_SAMPLE_WALLETS is not explicitly set.
 */
export const DEFAULT_SAMPLE_WALLETS: readonly SampleWallet[] = [
  {
    address: "HhmZp65YmWSddyumkFcHDzaykYKCDeLMTSwJqnw9sbtH",
    shortLabel: "Long-tail & stocks",
    label: "Long-tail tokens and tokenized stocks",
    description: "Mixed portfolio of long-tail tokens and tokenized equities.",
  },
  {
    address: "CHUPgnMpDtLumrhgHHxgkkHk34pki5HsVpQQAojY4Y2u",
    shortLabel: "Memecoin pull",
    label: "Memecoin bag with a recent liquidity pull",
    description: "Memecoin holdings with recent pool liquidity removals.",
  },
  {
    address: "GPWitdZ5AUmQdqs89C424GmewkWvC4zWDwKLu7mt22xf",
    shortLabel: "Thin long-tail",
    label: "Many thin long-tail tokens",
    description: "Wide spread of shallow-liquidity long-tail positions.",
  },
  {
    address: "CP1HhGWsBU8YD6fB3XQ1HgQhzC1iGWEXd6D8h9pK6JwM",
    shortLabel: "No-route & thin pools",
    label: "Heavy haircut with unroutable tokens",
    description: "Mix of thin pools and positions with no live Jupiter route.",
  },
  {
    address: "GgbCFRHHAPv5i1fqt1D1buf8FPNA31oKrkZvXDyZymsT",
    shortLabel: "10-token mid-cap",
    label: "10-token active long-tail bag",
    description: "Multiple quoted tokens with moderate-to-steep pool impact.",
  },
  {
    address: "5YRgrP3mjGzrzirYYN5HAQH19cTYREYwGxW6XRJQUzij",
    shortLabel: "Mixed small-cap",
    label: "Diversified small-cap wallet",
    description: "Smaller positions across several Solana DEX pools.",
  },
];

const BY_ADDRESS = new Map(DEFAULT_SAMPLE_WALLETS.map((w) => [w.address, w]));

/**
 * Resolve sample wallets from NEXT_PUBLIC_SAMPLE_WALLETS (comma-separated) if configured,
 * falling back to DEFAULT_SAMPLE_WALLETS so clients always have test addresses available.
 */
export function getSampleWallets(raw: string | undefined = process.env.NEXT_PUBLIC_SAMPLE_WALLETS): SampleWallet[] {
  const configured = (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => isSolanaAddress(s));

  if (configured.length === 0) {
    return [...DEFAULT_SAMPLE_WALLETS];
  }

  const seen = new Set<string>();
  const out: SampleWallet[] = [];
  for (const address of configured) {
    if (seen.has(address)) continue;
    seen.add(address);
    const known = BY_ADDRESS.get(address);
    if (known) {
      out.push(known);
    } else {
      const n = out.length + 1;
      out.push({
        address,
        shortLabel: `Sample ${n}`,
        label: `Sample wallet ${n}`,
        description: "Public Solana wallet for testing.",
      });
    }
  }
  return out;
}
