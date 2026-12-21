import { appName } from "@newage/core";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { InstallApp } from "../components/install-app";
import { fontVariables } from "./fonts";
import "./globals.css";

export const metadata: Metadata = { title: appName };

// Nothing here reads the request or the server's environment: the root layout stays static, so every public page keeps its
// prerendered HTML. The browser gets the college's error tracking address from /api/v1/error-tracking after its first error.
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={fontVariables}>
      <body>
        <InstallApp />
        {children}
      </body>
    </html>
  );
}
