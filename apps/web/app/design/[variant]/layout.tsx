import type { Metadata } from "next";
import type { ReactNode } from "react";
import { variants } from "../content";

// The gallery is for reviewers and automated checks. It is not linked from the app and asks
// search engines to stay away.
export const metadata: Metadata = { title: "New Age design gallery", robots: { index: false, follow: false } };

export const dynamicParams = false;

export function generateStaticParams() {
  return variants.map((variant) => ({ variant }));
}

export default function GalleryLayout({ children }: { children: ReactNode }) {
  return children;
}
