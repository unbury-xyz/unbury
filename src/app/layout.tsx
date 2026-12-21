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

const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL || "https://unbury-xyz.vercel.app";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Unbury — Find Forgotten Crypto, Unclaimed Airdrops, Stuck Bridges & Solana Rent",
  description:
    "Open-source, read-only crypto excavation tool across 100+ EVM chains, Solana, Bitcoin, Starknet, Sui, Aptos, and Cosmos. Unbury unclaimed airdrops, stuck bridges, Safes, native stakes, NFT escrows, and empty Solana rent.",
  openGraph: {
    title: "Unbury — Find Forgotten Crypto Across 7 Ecosystems",
    description:
      "Open-source on-chain radar & AI audit across 100+ EVM chains, Solana, Bitcoin, Starknet, Sui, Aptos, and Cosmos. Recover unclaimed airdrops, stuck bridges, Safes, native stakes, NFT bids, and Solana rent.",
    url: SITE_URL,
    siteName: "Unbury",
    type: "website",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "Unbury — Find forgotten crypto across 7 ecosystems",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Unbury — Find Forgotten Crypto Across 7 Ecosystems",
    description:
      "Open-source on-chain radar & AI recovery tool for forgotten airdrops, stuck bridges, Safes, stakes & Solana rent across 7 ecosystems.",
    images: ["/og-image.png"],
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
      <body className="font-sans bg-[#050714] text-slate-100 antialiased selection:bg-sky-400/25 selection:text-white">
        {children}
      </body>
    </html>
  );
}
