import { DigiLockerError, type DigiLockerIdentity, type DigiLockerVerifier } from "./digilocker";

// The local DigiLocker: a person is a code. Tests and the e2e run use it; the app never imports it (see no-fakes.test.ts).
export class FakeDigiLocker implements DigiLockerVerifier {
  readonly configured = true;
  readonly exchanged: string[] = [];
  constructor(private readonly people: Record<string, DigiLockerIdentity | "declined" | "down"> = {}) {}
  /** A person for a code, added after the fake was made (a flow test names them as it goes). */
  addPerson(code: string, who: DigiLockerIdentity | "declined" | "down"): void {
    this.people[code] = who;
  }
  authorizeUrl(state: string): string {
    return `https://digilocker.fake.invalid/authorize?state=${encodeURIComponent(state)}`;
  }
  async exchange(code: string): Promise<DigiLockerIdentity> {
    this.exchanged.push(code);
    const p = this.people[code];
    if (p === undefined || p === "declined") throw new DigiLockerError("declined", "no such person");
    if (p === "down") throw new DigiLockerError("unavailable", "down");
    return p;
  }
}
