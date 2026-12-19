// A small CSV reader (RFC 4180 with the usual spreadsheet habits): quoted cells with doubled quotes, line breaks inside quotes,
// a byte order mark, and a comma, semicolon or tab delimiter chosen from the header line. A blank line is kept as a row with one
// empty cell, so every row keeps the number the spreadsheet shows beside it.

function delimiterOf(text: string): string {
  const head = text.slice(0, text.search(/\r\n|\n|\r|$/));
  let best = ",";
  let n = -1;
  for (const d of [",", ";", "\t"]) {
    // Count outside quotes.
    let count = 0;
    let q = false;
    for (const c of head) {
      if (c === '"') q = !q;
      else if (c === d && !q) count++;
    }
    if (count > n) {
      n = count;
      best = d;
    }
  }
  return best;
}

export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delim = delimiterOf(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let i = 0;
  const endCell = (): void => {
    row.push(cell);
    cell = "";
  };
  const endRow = (): void => {
    endCell();
    rows.push(row);
    row = [];
  };
  while (i < text.length) {
    const c = text[i] as string;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else cell += c;
      i++;
      continue;
    }
    if (c === '"' && cell === "") quoted = true;
    else if (c === delim) endCell();
    else if (c === "\r") {
      if (text[i + 1] === "\n") i++;
      endRow();
    } else if (c === "\n") endRow();
    else cell += c;
    i++;
  }
  if (cell !== "" || row.length > 0) endRow();
  return rows;
}
