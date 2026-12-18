"use client";

import type { SVGProps } from "react";

export function EthIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path d="M12 2.2 6.3 12 12 15.4V2.2Z" fill="#8EA2FF" />
      <path d="M12 2.2 17.7 12 12 15.4V2.2Z" fill="#627EEA" />
      <path d="M12 16.6 6.3 13.2 12 21.8v-5.2Z" fill="#8EA2FF" />
      <path d="M12 16.6 17.7 13.2 12 21.8v-5.2Z" fill="#4D68D6" />
    </svg>
  );
}

export function SolIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <defs>
        <linearGradient id="dz-sol-grad" x1="3" y1="19" x2="21" y2="5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#9945FF" />
          <stop offset="52%" stopColor="#19FB9B" />
          <stop offset="100%" stopColor="#00FFA3" />
        </linearGradient>
      </defs>
      <path
        d="M5.6 6.2a.8.8 0 0 1 .57-.24h13.1a.4.4 0 0 1 .28.68l-2.15 2.12a.8.8 0 0 1-.56.24H3.74a.4.4 0 0 1-.28-.68L5.6 6.2Zm12.8 4.92a.8.8 0 0 0-.56-.24H4.74a.4.4 0 0 0-.28.68l2.15 2.12c.15.15.35.24.56.24h13.1a.4.4 0 0 0 .28-.68l-2.15-2.12Zm-12.8 4.4a.8.8 0 0 1 .57-.24h13.1a.4.4 0 0 1 .28.68l-2.15 2.12a.8.8 0 0 1-.56.24H3.74a.4.4 0 0 1-.28-.68l2.14-2.12Z"
        fill="url(#dz-sol-grad)"
      />
    </svg>
  );
}

export function BtcIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <circle cx="12" cy="12" r="9.5" fill="#F7931A" />
      <path
        d="M13.2 6.2v1.6h1.1V6.2h1v1.7c1.2.3 1.9 1 1.9 2.1 0 .9-.4 1.5-1.2 1.8 1 .3 1.6 1 1.6 2.1 0 1.5-1 2.4-2.8 2.6V18h-1v-1.5h-1.1V18h-1v-1.5H9.1v-1.2h.9c.3 0 .4-.15.4-.45V9.2c0-.3-.15-.45-.45-.45h-.9V7.6h2.7V6.2h1Zm-.8 2.9v2.4h1.6c.85 0 1.4-.4 1.4-1.2s-.55-1.2-1.4-1.2h-1.6Zm0 3.5v2.7h1.9c1 0 1.6-.5 1.6-1.35s-.6-1.35-1.6-1.35h-1.9Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

export function StarknetIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <circle cx="12" cy="12" r="9" fill="#1E1E5A" stroke="#EC796B" strokeWidth="1.4" />
      <path d="M7.6 15.1c2.2-3.5 5.3-5.6 8.8-6" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" />
      <circle cx="8.6" cy="9.1" r="1.4" fill="#EC796B" />
      <circle cx="15.8" cy="15.1" r="1.2" fill="#FFFFFF" />
    </svg>
  );
}

export function SuiIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M12 2.8c.32 0 .62.16.8.42l5 7.1a7.1 7.1 0 1 1-11.6 0l5-7.1c.18-.26.48-.42.8-.42Zm0 2.7-3.5 5a5.1 5.1 0 1 0 7 0l-3.5-5Z"
        fill="#4DA2FF"
      />
    </svg>
  );
}

export function AptosIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M4.5 7.2h10.8l1.6-1.9h2.6v1.9h-1.8l-1.6 1.9H4.5V7.2Zm0 4.1h8l1.6-1.9h5.4v1.9h-4.6l-1.6 1.9H4.5v-1.9Zm0 4.1h5.3l1.6-1.9h8.1v1.9h-7.3l-1.6 1.9H4.5v-1.9Z"
        fill="#F4F4F5"
      />
    </svg>
  );
}

export function CosmosIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <circle cx="12" cy="12" r="2.2" fill="#FFFFFF" />
      <ellipse cx="12" cy="12" rx="8.8" ry="3.4" stroke="#8B93FF" strokeWidth="1.5" />
      <ellipse cx="12" cy="12" rx="8.8" ry="3.4" stroke="#6F7390" strokeWidth="1.5" transform="rotate(60 12 12)" />
      <ellipse cx="12" cy="12" rx="8.8" ry="3.4" stroke="#8B93FF" strokeWidth="1.5" transform="rotate(120 12 12)" />
    </svg>
  );
}
