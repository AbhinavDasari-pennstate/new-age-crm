// The one way a person proves their name and date of birth without a human looking at a document: DigiLocker (blueprint 7.0).
// This file is the whole of what the app knows about it, behind an interface, so the mechanism is built and tested now and the
// real adapter is written once the college holds a DigiLocker partner approval. NOT VERIFIED against the real DigiLocker API:
// no approval exists yet, so no real call has ever been made. Nothing here is on while the Setup page holds no approval
// reference (the database refuses the method then), and nothing here is on unless DIGILOCKER_BASE_URL is set.

/** What DigiLocker confirmed. `tokenRef` identifies the exchange, never a document number. `dob` is YYYY-MM-DD. */
export type DigiLockerIdentity = { tokenRef: string; name: string; dob: string };

export type DigiLockerFailure = "not_configured" | "declined" | "unavailable" | "bad_response";
export class DigiLockerError extends Error {
  constructor(readonly code: DigiLockerFailure, message: string) {
    super(message);
  }
}

export interface DigiLockerVerifier {
  /** False when nothing is set up: the pages then offer the other way. */
  readonly configured: boolean;
  /** Where to send the person to approve sharing their name and date of birth. `state` comes back unchanged. */
  authorizeUrl(state: string): string;
  /** The verified name and date of birth for the code the person came back with. */
  exchange(code: string): Promise<DigiLockerIdentity>;
}

export class NotConfiguredDigiLocker implements DigiLockerVerifier {
  readonly configured = false;
  authorizeUrl(): string {
    throw new DigiLockerError("not_configured", "DigiLocker is not set up");
  }
  async exchange(): Promise<DigiLockerIdentity> {
    throw new DigiLockerError("not_configured", "DigiLocker is not set up");
  }
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Speaks to a DigiLocker gateway at a configured address with this app's own small contract:
 *   GET  {base}/authorize?client_id=..&redirect_uri=..&state=..   (the person's browser goes here)
 *   POST {base}/exchange {code, redirect_uri}  ->  {token_ref, name, dob}
 * The tests answer that contract at the other end. A gateway for the real service maps its API onto it; that mapping is the part
 * that is not verified. Anything that is not exactly this shape is an error, never a pass.
 */
export class HttpDigiLocker implements DigiLockerVerifier {
  readonly configured = true;
  constructor(private readonly cfg: { baseUrl: string; clientId: string; redirectUri: string; fetch?: typeof fetch }) {}
  authorizeUrl(state: string): string {
    const q = new URLSearchParams({ client_id: this.cfg.clientId, redirect_uri: this.cfg.redirectUri, state });
    return `${this.cfg.baseUrl.replace(/\/$/, "")}/authorize?${q.toString()}`;
  }
  async exchange(code: string): Promise<DigiLockerIdentity> {
    if (!/^[A-Za-z0-9._~-]{1,512}$/.test(code)) throw new DigiLockerError("declined", "the code is not one DigiLocker gives");
    let res: Response;
    try {
      res = await (this.cfg.fetch ?? fetch)(`${this.cfg.baseUrl.replace(/\/$/, "")}/exchange`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, redirect_uri: this.cfg.redirectUri }),
      });
    } catch {
      throw new DigiLockerError("unavailable", "DigiLocker could not be reached");
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) throw new DigiLockerError("declined", "DigiLocker did not confirm the person");
    if (!res.ok) throw new DigiLockerError("unavailable", `DigiLocker answered ${res.status}`);
    const j = (await res.json().catch(() => null)) as { token_ref?: unknown; name?: unknown; dob?: unknown } | null;
    if (typeof j?.token_ref !== "string" || j.token_ref === "" || typeof j.name !== "string" || j.name.trim() === "" || typeof j.dob !== "string" || !ISO.test(j.dob)) {
      throw new DigiLockerError("bad_response", "DigiLocker answered in a shape this code does not know");
    }
    return { tokenRef: j.token_ref, name: j.name, dob: j.dob };
  }
}
