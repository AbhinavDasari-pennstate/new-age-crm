import { appName } from "@newage/core";
import type { MetadataRoute } from "next";
import { appCopy } from "../lib/app-copy";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: appName,
    short_name: appName,
    start_url: "/",
    display: "standalone",
    theme_color: "#702846",
    background_color: "#fcfbf8",
    icons: [
      { src: "/icons/192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: appCopy.day[0], url: "/staff/my-day" },
      { name: appCopy.leads[0], url: "/staff/leads" },
      { name: appCopy.inbox[0], url: "/staff/inbox" },
      { name: appCopy.account[0], url: "/account" },
    ],
  };
}
