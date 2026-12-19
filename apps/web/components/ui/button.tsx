import { Slot } from "@radix-ui/react-slot";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Icon, type IconName } from "./icon";

type Variant = "primary" | "secondary" | "quiet";

const base =
  "inline-flex items-center gap-2 rounded-na font-semibold whitespace-nowrap select-none " +
  "transition-shadow duration-[var(--na-fast)] ease-na disabled:cursor-not-allowed disabled:opacity-55";

// Phones get 48px controls, desks 44px. Nothing is ever smaller than a 44px tap target.
const sized = "h-12 min-w-11 justify-center px-[18px] text-control md:h-11 md:px-3.5 md:text-small";

const variants: Record<Variant, string> = {
  primary: cn(sized, "border border-pri bg-pri text-pri-ink hover-edge"),
  secondary: cn(sized, "border border-line2 bg-paper text-ink hover-edge"),
  // Quiet is a text action: no box, mulberry ink, underline on hover.
  quiet: "min-h-11 min-w-11 justify-start px-0 text-body text-pri hover:underline underline-offset-4",
};

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  icon?: IconName;
  wide?: boolean;
  // A long label wraps onto a second line instead of running out of its column (the widest fallback font on a phone).
  wrap?: boolean;
  // Render the child element (a link, for example) with the button look.
  asChild?: boolean;
  children: ReactNode;
};

export function Button({ variant = "secondary", icon, wide, wrap, asChild, className, children, ...rest }: ButtonProps) {
  const classes = cn(base, variants[variant], wide && "w-full", wrap && (variant === "quiet" ? "whitespace-normal!" : "h-auto! min-h-12 whitespace-normal! py-2 text-center md:min-h-11"), className);
  if (asChild) {
    return (
      <Slot className={classes} {...rest}>
        {children}
      </Slot>
    );
  }
  return (
    <button type="button" className={classes} {...rest}>
      {icon ? <Icon name={icon} /> : null}
      {children}
    </button>
  );
}

// The same look for a link that goes somewhere (the phone top bar's search and Add lead).
export function IconLink({ icon, label, href, className }: { icon: IconName; label: string; href: string; className?: string }) {
  return (
    <a
      href={href}
      aria-label={label}
      title={label}
      className={cn(
        "inline-grid size-11 flex-none place-items-center rounded-na border border-line2 bg-paper text-ink hover-edge",
        "transition-shadow duration-[var(--na-fast)] ease-na",
        className,
      )}
    >
      <Icon name={icon} />
    </a>
  );
}

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children"> & {
  icon: IconName;
  // The accessible name. An icon-only control always needs one.
  label: string;
};

export function IconButton({ icon, label, className, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        "inline-grid size-11 flex-none place-items-center rounded-na border border-line2 bg-paper text-ink hover-edge",
        "transition-shadow duration-[var(--na-fast)] ease-na",
        className,
      )}
      {...rest}
    >
      <Icon name={icon} />
    </button>
  );
}
