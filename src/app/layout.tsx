import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ProofPatch — Evidence-Based JS/TS Debugging",
  description:
    "Analyze JavaScript and TypeScript failures, isolate root causes, generate minimal patches, and produce Vitest regression tests without executing untrusted code.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <body
        className="min-h-full flex flex-col bg-[#0b0f17] text-[#e6edf7]"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
