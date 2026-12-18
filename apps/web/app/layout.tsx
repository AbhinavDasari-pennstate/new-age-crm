import { appName } from "@newage/core";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: appName };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
