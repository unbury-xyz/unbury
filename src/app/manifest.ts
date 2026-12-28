import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Unbury — On-Chain Asset Radar",
    short_name: "Unbury",
    description:
      "Open-source, read-only radar across EVM, Solana, Bitcoin, Starknet, Sui, Aptos & Cosmos. Find unclaimed airdrops, stuck bridges & Solana rent.",
    start_url: "/",
    display: "standalone",
    background_color: "#101112",
    theme_color: "#101112",
    icons: [
      {
        src: "/icon.png",
        sizes: "128x128",
        type: "image/png",
      },
    ],
  };
}
