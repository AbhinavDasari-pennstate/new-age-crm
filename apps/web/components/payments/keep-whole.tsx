import type { ReactNode } from "react";

/** A sentence with an application number in it: the number never breaks over two lines. */
export function keepWhole(text: string, number: string): ReactNode {
  const at = number ? text.indexOf(number) : -1;
  return at < 0 ? text : (
    <>
      {text.slice(0, at)}
      <span className="whitespace-nowrap">{number}</span>
      {text.slice(at + number.length)}
    </>
  );
}
