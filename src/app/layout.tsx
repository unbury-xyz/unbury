import type { Metadata } from "next";
import { Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-space-grotesk",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Unbury — Find Forgotten Crypto, Unclaimed Airdrops, Stuck Bridges & Solana Rent",
  description:
    "Open-source, read-only crypto excavation tool across 100+ EVM chains, Solana, Bitcoin, Starknet, Sui, Aptos, and Cosmos. Unbury unclaimed airdrops, stuck bridges, Safes, native stakes, NFT escrows, and empty Solana rent.",
  openGraph: {
    title: "Unbury — Unbury Forgotten Crypto Across 7 Chains",
    description:
      "Find unclaimed airdrops, stuck bridges, forgotten Safes, native stakes, Blur/ME/Tensor escrows, and Solana rent in seconds. Read-only, 0 private keys.",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Unbury — Unbury Forgotten Crypto",
    description:
      "Open-source scanner & non-custodial recovery tool for forgotten airdrops, stuck bridges, Safes, stakes & Solana rent across 7 ecosystems.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${spaceGrotesk.variable} ${jetbrainsMono.variable} dark`}
    >
      <body className="font-sans bg-[#070709] text-zinc-100 antialiased selection:bg-white/15 selection:text-white">
        {children}
      </body>
    </html>
  );
}
