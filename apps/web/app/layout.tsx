import { appName } from "@newage/core";
import { browserConfigContent, META_NAME } from "@newage/core/observability-browser-config";
import type { Metadata } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { fontVariables } from "./fonts";
import "./globals.css";

export const metadata: Metadata = { title: appName };

// The error tracking address of this college, for the browser. It is read from the server's environment on each request, not
// at build time, because one image serves every college.
export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection();
  const errorTracking = browserConfigContent(process.env);
  return (
    <html lang="en" className={fontVariables}>
      <head>{errorTracking ? <meta name={META_NAME} content={errorTracking} /> : null}</head>
      <body>{children}</body>
    </html>
  );
}
