import { MAX_BYTES } from "@newage/core/documents-client";
import { encodeWithin, fitWithin, isPdf, type SendDeps } from "../../../lib/upload";

// The parts of the upload that only a browser can do: read the chosen file, draw a photo again, and talk to the server.
// The file's name is never read.

export type Ready = { blob: Blob; contentType: "application/pdf" | "image/jpeg"; sha256: string };

/** A photo drawn again as a JPEG: right way up, smaller, and without the place and device notes the camera wrote into it. */
async function redraw(file: Blob): Promise<Blob | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return null;
  }
  const canvas = document.createElement("canvas");
  Object.assign(canvas, fitWithin(bitmap.width, bitmap.height));
  const g = canvas.getContext("2d");
  if (!g) return null;
  // A see-through picture becomes white paper, not black.
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  try {
    return await encodeWithin((quality) => new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no picture"))), "image/jpeg", quality)));
  } catch {
    return null;
  }
}

export async function prepare(file: File): Promise<Ready | "tooBig" | "cannotRead"> {
  try {
    const pdf = isPdf(new Uint8Array(await file.slice(0, 1028).arrayBuffer()));
    const blob = pdf ? file : await redraw(file);
    if (!blob) return "cannotRead";
    if (blob.size > MAX_BYTES) return "tooBig";
    if (blob.size === 0) return "cannotRead";
    const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    return { blob, contentType: pdf ? "application/pdf" : "image/jpeg", sha256: Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("") };
  } catch {
    return "cannotRead";
  }
}

/** A part that moves nothing for this long is given up, so a connection that silently died is tried again. */
const STALL_MS = 30_000;

function put(url: string, part: Blob, loaded: (bytes: number) => void): Promise<number> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    let stall = 0;
    const drop = (): void => x.abort();
    const arm = (): void => {
      clearTimeout(stall);
      stall = window.setTimeout(drop, STALL_MS);
    };
    const done = (): void => {
      clearTimeout(stall);
      window.removeEventListener("offline", drop);
    };
    x.upload.onprogress = (e) => {
      arm();
      loaded(e.loaded);
    };
    x.onload = () => {
      done();
      resolve(x.status);
    };
    x.onerror = x.onabort = () => {
      done();
      reject(new TypeError("network"));
    };
    window.addEventListener("offline", drop);
    x.open("PUT", url);
    x.send(part);
    arm();
  });
}

export const browserDeps: SendDeps = {
  async post(path, body) {
    const res = await fetch(`/api/v1/documents/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(STALL_MS) });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  },
  put,
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  online: () => navigator.onLine,
  backOnline: () => new Promise((resolve) => (navigator.onLine ? resolve() : window.addEventListener("online", () => resolve(), { once: true }))),
  // Loading the page passes the session guard, which refreshes a token that ran out.
  renew: async () => {
    await fetch("/account/documents", { cache: "no-store", redirect: "manual" }).catch(() => undefined);
  },
};
