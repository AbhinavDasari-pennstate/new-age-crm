// The three Supabase tiers as data (blueprint 1.3, roadmap R1-M1). Supabase organisations and
// projects are created by hand once (infra/runbooks/supabase.md); this file is what they must look like,
// the tests pin it, and the live check (infra/test/live/supabase-org.int.test.ts) compares the real org to it.

export const SUPABASE_REGION = "ap-south-1"; // South Asia (Mumbai), the only India region

export interface SupabaseTier {
  /** Supabase organisation that owns the projects. */
  org: string;
  /** How many projects: one shared project, or one per college. */
  projects: "shared" | "per-college";
  data: "synthetic" | "real";
  /** Synthetic leads to load, where the data is synthetic. */
  seedLeads?: number;
  /** Cron (UTC) that wipes and reseeds the project, where it is wiped. */
  resetCron?: string;
  /** People allowed in the organisation. Production has the break-glass account and nobody else. */
  orgMembers: { owners: number; others: number };
  /** pgaudit on for direct sessions. */
  pgaudit: boolean;
  /** Who may run migrations against the project. */
  migrationsFrom: "ci";
}

export const SUPABASE_TIERS: Record<"preview" | "staging" | "production", SupabaseTier> = {
  preview: {
    org: "newage-nonprod",
    projects: "shared",
    data: "synthetic",
    seedLeads: 1_000,
    resetCron: "30 20 * * *", // 02:00 IST, the same schedule as .github/workflows/preview-reset.yml
    orgMembers: { owners: 1, others: 3 },
    pgaudit: false,
    migrationsFrom: "ci",
  },
  staging: {
    org: "newage-nonprod",
    projects: "shared",
    data: "synthetic",
    seedLeads: 50_000,
    orgMembers: { owners: 1, others: 3 },
    pgaudit: false,
    migrationsFrom: "ci",
  },
  production: {
    org: "newage-prod",
    projects: "per-college",
    data: "real",
    // One owner identity, the break-glass account. No developer, designer or support person is a member.
    orgMembers: { owners: 1, others: 0 },
    pgaudit: true,
    migrationsFrom: "ci",
  },
};
