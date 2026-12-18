#!/usr/bin/env bash
# Roadmap R1-M4: a database dump must hold no plaintext contact data.
#   ci/scan-dump.sh <plain pg_dump file> <needles file, one value per line>
# Looks for each needle as text and as the hex that a bytea column is dumped as (case-insensitive). A needle is data, never a
# pattern, and its value is never printed: the report gives its line number in the needles file and the line in the dump.
# Exit 0 clean, 1 a needle found, 2 it cannot say (no needles, no lead_contact rows to look at, unreadable or not a plain dump).
set -u

dump="${1:-}"
needles="${2:-}"
if [ -z "$dump" ] || [ -z "$needles" ] || [ ! -r "$dump" ] || [ ! -r "$needles" ]; then
  echo "usage: scan-dump.sh <plain pg_dump file> <needles file>  (both must be readable files)" >&2
  exit 2
fi
if [ "$(head -c 5 "$dump")" = "PGDMP" ]; then
  echo "scan-dump: $dump is a custom-format dump; dump with --format=plain so it can be read" >&2
  exit 2
fi
# A dump with no contact rows would pass trivially. COPY and INSERT forms both count; the table may be schema-qualified.
if ! grep -Eq '^(COPY|INSERT INTO) ("?app"?\.)?"?lead_contact"? ' "$dump"; then
  echo "scan-dump: the dump has no lead_contact rows, so a clean result would mean nothing" >&2
  exit 2
fi
# lead_contact must have at least one row: a COPY block with a line before its terminator, or an INSERT.
if ! awk '/^COPY ("?app"?\.)?"?lead_contact"? /{c=1;next} c&&/^\\\.$/{exit} c{f=1;exit} /^INSERT INTO ("?app"?\.)?"?lead_contact"? /{f=1;exit} END{exit f?0:1}' "$dump"; then
  echo "scan-dump: lead_contact has no rows in the dump, so a clean result would mean nothing" >&2
  exit 2
fi

count=0
bad=0
lineno=0
while IFS= read -r needle || [ -n "$needle" ]; do
  lineno=$((lineno + 1))
  needle="${needle%$'\r'}"
  [ -z "$needle" ] && continue
  count=$((count + 1))
  hit="$(grep -n -F -m1 -- "$needle" "$dump" | cut -d: -f1)"
  if [ -n "$hit" ]; then
    echo "$dump:$hit: [plaintext-in-dump] needle $lineno (text) at dump line $hit"
    bad=$((bad + 1))
  fi
  hex="$(printf '%s' "$needle" | od -An -v -tx1 | tr -d ' \n')"
  # Hex digits hold no pattern characters, so -i alone is exact (grep 3.0 aborts on -F with -i).
  hit="$(grep -n -i -m1 -- "$hex" "$dump" | cut -d: -f1)"
  if [ -n "$hit" ]; then
    echo "$dump:$hit: [plaintext-in-dump] needle $lineno (hex) at dump line $hit"
    bad=$((bad + 1))
  fi
done < "$needles"

if [ "$count" -eq 0 ]; then
  echo "scan-dump: no needles in $needles, so nothing was checked" >&2
  exit 2
fi
if [ "$bad" -gt 0 ]; then
  echo "FAIL: $bad plaintext hit(s) in the dump"
  exit 1
fi
echo "OK: $count needles, none in the dump as text or as hex"
