import type { CSSProperties, ReactNode } from "react";

// No visual direction is chosen yet: plain controls, but the touch size and the labels are already right.
export const tap: CSSProperties = { minHeight: 44, minWidth: 44, fontSize: "1rem", padding: "0 12px", boxSizing: "border-box" };

export function Notice({ children }: { children: ReactNode }) {
  return <p role="status">{children}</p>;
}

export function Field({ id, label, ...rest }: { id: string; label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <p>
      <label htmlFor={id}>{label}</label>
      <br />
      <input id={id} name={id} style={{ ...tap, width: "100%", maxWidth: 360 }} {...rest} />
    </p>
  );
}

export const Button = ({ children, ...rest }: { children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button type="submit" style={tap} {...rest}>
    {children}
  </button>
);

export function LogOut() {
  return (
    <form method="post" action="/sign-out">
      <Button>Log out on this device</Button>
    </form>
  );
}
