import type { NextRequest, NextResponse } from "next/server";
import { applicationsHref, parseApplicationFilters } from "../../../../lib/applications";
import { APPLICATION_SEARCH, keepSearch } from "../../../../lib/lead-search";
import { staffPost } from "../../../../lib/staff-route";

// The search and filter form of the Applications list: the filters go into the address, the typed text into a short cookie.
export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const filters = parseApplicationFilters((k) => c.get(k));
    return keepSearch(c.go(applicationsHref(filters)), c.cfg, c.session.sub, filters.q, APPLICATION_SEARCH);
  });
}
