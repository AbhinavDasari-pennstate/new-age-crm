// Second line of defence for the few places that hold text we did not write: an engine's error message, an address, a line
// from the Supabase log drain. The first line is that nothing here is free text at all (logger.ts takes ids and numbers
// only; sentry.ts withholds messages it cannot vouch for). This file removes what a pattern can find. It cannot find a name,
// which is why a message from an unknown class of error is withheld rather than cleaned.

const UUID_TEXT = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

const RULES: { re: RegExp; to: string }[] = [
  // Order matters: the wider and more certain shapes first.
  { re: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, to: "[token]" },
  { re: /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, to: "[token]" },
  { re: /\b(token|code|key|secret|password|passwd|otp|apikey|api_key|access_token|refresh_token|authorization)=[^&\s"']+/gi, to: "$1=[redacted]" },
  { re: /[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, to: "[email]" },
  { re: new RegExp(`\\b${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{2,4}\\b`, "gi"), to: "[date]" },
  { re: new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}\\.?,?\\s+\\d{2,4}\\b`, "gi"), to: "[date]" },
  { re: /\b\d{4}[/.-]\d{1,2}[/.-]\d{1,2}\b/g, to: "[date]" },
  { re: /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g, to: "[date]" },
  { re: /\b\d{1,3}(?:\.\d{1,3}){3}\b/g, to: "[ip]" },
  // Eight or more digits, with at most two separator characters between digits: a phone, an Aadhaar, a compact date.
  { re: /\+?\d(?:[\s().-]{0,2}\d){7,}/g, to: "[number]" },
  // A long opaque string (keys, hashes, tokens). A UUID is an id and stays.
  { re: new RegExp(`\\b(?!${UUID_TEXT}\\b)[A-Za-z0-9_-]{32,}\\b`, "g"), to: "[token]" },
];

const MAX_TEXT = 240;

/** The text with every pattern we know removed, cut to a short length. Names are not found by any pattern. */
export function redactText(text: string): string {
  let out = String(text);
  for (const { re, to } of RULES) out = out.replace(re, to);
  return out.length > MAX_TEXT ? `${out.slice(0, MAX_TEXT - 1)}~` : out;
}

const ID_SEGMENT = new RegExp(`^(?:${UUID_TEXT}|\\d{3,}|[0-9a-f]{16,}|[A-Za-z0-9_-]{24,})$`, "i");

/**
 * An address as it may appear in an error event or a log: no query string, no fragment, and any part of the path that looks
 * like an id, a number or a token turned into :id. Anything that is not an address becomes a marker.
 */
export function redactUrl(input: string): string {
  let url: URL;
  let relative = false;
  try {
    if (input.startsWith("/")) {
      relative = true;
      url = new URL(input, "http://placeholder.invalid");
    } else {
      url = new URL(input);
    }
  } catch {
    return "[address withheld]";
  }
  const path = url.pathname
    .split("/")
    .map((seg) => {
      let decoded: string;
      try {
        decoded = decodeURIComponent(seg);
      } catch {
        return ":id";
      }
      // A part that holds an address or any digits long enough to be a phone is a person, not a route.
      if (ID_SEGMENT.test(decoded) || /[@\s]/.test(decoded) || /\d(?:[\s().+-]?\d){5,}/.test(decoded)) return ":id";
      return seg;
    })
    .join("/");
  return relative ? path : `${url.protocol}//${url.host}${path === "/" ? "" : path}`;
}
