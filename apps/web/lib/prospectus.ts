import { readFile } from "node:fs/promises";
import path from "node:path";

// The prospectus PDFs, one file per programme, kept in a folder the college's operator fills (PROSPECTUS_DIR). The file
// name in Setup is checked by the database (^[a-z0-9][a-z0-9-]{0,80}\.pdf$); it is checked again here, so no name can
// reach outside the folder, and the route only serves a name a listed programme names. An object store adapter replaces
// the folder when the deployment has one (README, "Enquiry and consent").
export const PROSPECTUS_FILE = /^[a-z0-9][a-z0-9-]{0,80}\.pdf$/;

export async function readProspectus(dir: string | undefined, file: string): Promise<Buffer | null> {
  if (!dir || !PROSPECTUS_FILE.test(file)) return null;
  try {
    return await readFile(path.join(dir, file));
  } catch {
    return null;
  }
}
