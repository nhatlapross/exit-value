import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans, Instrument_Serif } from "next/font/google";
import { MotionProvider } from "./components/MotionProvider";
import "./globals.css";

// The receipt's three voices: a serif for what is said, a sans for what is explained, a mono for every figure.
const plexSans = IBM_Plex_Sans({ variable: "--font-plex-sans", subsets: ["latin"], weight: ["400", "500", "600"] });
const plexMono = IBM_Plex_Mono({ variable: "--font-plex-mono", subsets: ["latin"], weight: ["400", "500", "600"] });
const displaySerif = Instrument_Serif({ variable: "--font-display-serif", subsets: ["latin"], weight: "400", style: ["normal", "italic"] });

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ||
      (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000"),
  ),
  title: { default: "Exit Value: what your Solana wallet really sells for", template: "%s · Exit Value" },
  description: "Paste a Solana wallet and see its paper value next to what it can actually be sold for, token by token, with live Jupiter quotes.",
  applicationName: "Exit Value",
  openGraph: { siteName: "Exit Value", type: "website" },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = { themeColor: "#f3efe6" };

/**
 * Runs before the first paint: marks browsers that will get the landing's 3D printer, so the 2D
 * stand-ins are never flashed at them. The scene removes the mark again if it cannot start.
 */
const STAGE_CHECK = `try{if(window.WebGL2RenderingContext&&!matchMedia("(prefers-reduced-motion: reduce)").matches)document.documentElement.classList.add("stage-3d")}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The class list changes before hydration (STAGE_CHECK), hence suppressHydrationWarning on this element only.
    <html lang="en" className={`${plexSans.variable} ${plexMono.variable} ${displaySerif.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: STAGE_CHECK }} />
      </head>
      <body className="flex min-h-full flex-col bg-paper text-ink">
        <MotionProvider>{children}</MotionProvider>
      </body>
    </html>
  );
}
