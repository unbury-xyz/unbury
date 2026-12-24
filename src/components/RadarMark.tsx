// SPDX-License-Identifier: MIT
// Copyright 2026 Unbury

export function RadarMark() {
  return (
    <span aria-hidden="true" className="wordmark-radar">
      <svg viewBox="0 0 48 48" fill="none">
        <circle cx="24" cy="24" r="21" fill="#211915" stroke="#ee754993" />
        <g stroke="#ff98654f" strokeWidth=".8">
          <circle cx="24" cy="24" r="14" />
          <circle cx="24" cy="24" r="7" />
          <path d="M3 24h42M24 3v42" />
        </g>
        <circle cx="24" cy="24" r="19.25" pathLength="32" stroke="#ffad7977" strokeDasharray=".22 .78" />
        <path d="M24 1v5m0 36v5M1 24h5m36 0h5" stroke="#ff9568" strokeWidth="1.5" />
      </svg>
      <span className="radar-sweep" />
      <svg viewBox="0 0 48 48">
        <circle cx="24" cy="24" r="1.75" fill="#ffd2a7" />
        <g className="radar-hit btc" transform="translate(34 14) rotate(14)" fill="#ffb440">
          <path fillRule="evenodd" d="M-2.8-3H.6C3.1-3 3.3-.8 2-.2 3.8.35 3.1 3 .7 3h-3.5V2h.8v-4h-.8ZM-.65-2v1.4H.35c1.4 0 1.4-1.4 0-1.4Zm0 2.4V2H.6C2.1 2 2.1.4.6.4Z" />
          <path stroke="#ffb440" strokeWidth=".8" d="M-1-4v1.5M.55-4v1.5M-1 2.5V4M.55 2.5V4" />
        </g>
        <g className="radar-hit eth" transform="translate(27 35)">
          <path fill="#eef2ff" d="M0-4.6-2.8.1 0 1.6 2.8.1Z" />
          <path fill="#9fafff" d="M0-4.6v6.2L2.8.1ZM-2.8 1 0 4.6 2.8 1 0 2.4Z" />
        </g>
        <g className="radar-hit sol" transform="translate(10 20)">
          <path fill="#77ffd1" d="M-2.5-3h6l-1 1.5h-6Z" />
          <path fill="#8edff4" d="M-3.5-.75h6l1 1.5h-6Z" />
          <path fill="#c697ff" d="M-2.5 1.5h6l-1 1.5h-6Z" />
        </g>
      </svg>
    </span>
  );
}
