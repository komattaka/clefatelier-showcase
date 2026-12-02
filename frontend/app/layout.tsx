import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ClefAtelier | Audio-to-Score & Interactive Arrangement Atelier",
  description:
    "Audio-to-Score transcription, ergonomic fretboard fingering optimization, and interactive arrangement atelier for guitar and piano.",
};

const THEME_INIT_SCRIPT = `(function(){try{var k="autotranscribe-theme";var s=localStorage.getItem(k);var t=(s==="light"||s==="dark")?s:(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t;}catch(e){document.documentElement.dataset.theme="light";}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
