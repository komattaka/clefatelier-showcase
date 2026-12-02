"use client";

import React from "react";

interface ClefAtelierLogoProps {
  size?: number;
}

export default function ClefAtelierLogo({ size = 38 }: ClefAtelierLogoProps) {
  return (
    <svg
      id="clefatelier-logo-svg"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      role="img"
      aria-label="ClefAtelier Logo"
      style={{
        display: "block",
        flexShrink: 0,
        filter: "drop-shadow(0 2px 6px rgba(49, 46, 129, 0.25))",
      }}
    >
      <defs>
        <linearGradient id="clefAtelierBg" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#312E81" />
          <stop offset="52%" stopColor="#4338CA" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
        <linearGradient id="clefAtelierSky" x1="20" y1="8" x2="44" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E0F2FE" />
          <stop offset="55%" stopColor="#BAE6FD" />
          <stop offset="100%" stopColor="#7DD3FC" />
        </linearGradient>
      </defs>
      <rect x="3" y="3" width="58" height="58" rx="15" fill="url(#clefAtelierBg)" />
      <rect x="4" y="4" width="56" height="56" rx="14" stroke="rgba(255,255,255,0.22)" strokeWidth="1.4" />
      <g stroke="rgba(186, 230, 253, 0.34)" strokeWidth="1.4" strokeLinecap="round">
        <line x1="12" y1="21" x2="52" y2="21" />
        <line x1="12" y1="26.5" x2="52" y2="26.5" />
        <line x1="12" y1="32" x2="52" y2="32" />
        <line x1="12" y1="37.5" x2="52" y2="37.5" />
        <line x1="12" y1="43" x2="52" y2="43" />
      </g>
      <path d="M32 9L27.5 17.5L32 22.5L36.5 17.5L32 9Z" fill="url(#clefAtelierSky)" />
      <line x1="32" y1="9" x2="32" y2="16.5" stroke="#1E1B4B" strokeWidth="1.3" strokeLinecap="round" />
      <circle cx="32" cy="17.2" r="1.2" fill="#1E1B4B" />
      <path
        d="M32 21.5C36.8 23.8 39.2 27.3 36.2 31.2C32.7 35.6 23.4 33.8 23.8 40.6C24.1 45.8 29.4 48.2 35.1 47.4C40.5 46.6 43.2 42.3 41.8 37.8C40.4 33.6 35.4 31.9 31.2 33.2C27.9 34.2 26.3 37.1 27.6 39.8C28.8 42.1 31.8 42.8 34.1 41.5M32 21.5L30.8 50.4C30.6 53.3 28.4 54.8 26.3 54.2C24.5 53.7 23.8 51.8 24.8 50.3C25.7 49.1 27.5 49.3 28 50.7"
        stroke="url(#clefAtelierSky)"
        strokeWidth="2.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
