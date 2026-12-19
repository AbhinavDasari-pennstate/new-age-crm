import { NextResponse, type NextRequest } from "next/server";
import { loadCatalogue } from "../../../lib/public-data";
import { PROSPECTUS_FILE, readProspectus } from "../../../lib/prospectus";

// The prospectus download (blueprint 7.0 step 0): no form in front of it, no cookie, no record of who fetched it. Only a file
// that a listed programme names is served.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ file: string }> }): Promise<NextResponse> {
  const { file } = await params;
  if (!PROSPECTUS_FILE.test(file)) return new NextResponse("Not found", { status: 404 });
  const data = await loadCatalogue();
  if (!data?.programmes.some((p) => p.prospectus_file === file)) return new NextResponse("Not found", { status: 404 });
  const bytes = await readProspectus(process.env.PROSPECTUS_DIR?.trim(), file);
  if (!bytes) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${file}"`, "X-Content-Type-Options": "nosniff" } });
}
