import { cn } from "../../lib/cn";

// One stroke icon set, drawn on a 24px grid. Icons are decoration beside a text label, so they are
// hidden from assistive technology; an icon-only control carries its own aria-label.
const paths = {
  phone: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z",
  chat: "M21 12a8 8 0 0 1-11.8 7L4 20l1.2-4.6A8 8 0 1 1 21 12z",
  mail: "M3 6h18v12H3zM3 7l9 6 9-6",
  plus: "M12 5v14M5 12h14",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5",
  ask: "M4 5h16v11H10l-5 4v-4H4zM9 9h6M9 12h4",
  chevron: "M9 6l6 6-6 6",
  doc: "M7 3h7l4 4v14H7zM14 3v4h4",
  template: "M4 4h16v7H4zM4 15h16M4 19h10",
  user: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21a8 8 0 0 1 16 0",
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  rupee: "M7 5h10M7 9h10M8 5c6 0 6 8 0 8H7l7 7",
  help: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  inbox: "M4 13l3-8h10l3 8v6H4zM4 13h5l1 3h4l1-3h5",
  calendar: "M5 6h14v14H5zM5 10h14M9 4v4M15 4v4",
  flag: "M6 21V4h11l-2 4 2 4H6",
  lock: "M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3",
  bell: "M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 21h4",
  matrix: "M3 4h18v16H3zM3 10h18M3 15h18M10 4v16M16 4v16",
  margin: "M8 3v18M12 8h8M12 12h8M12 16h5",
} as const;

export const marginMark = paths.margin;
export type IconName = keyof typeof paths;

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className={cn("size-[18px] flex-none fill-none stroke-current", className)}
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
