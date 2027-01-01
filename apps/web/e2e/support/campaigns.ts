import { FAKE } from "./env";
import type { FakeCampaign } from "./fake-campaigns";

/** base: a saved view, approved marketing texts and consent on the fake leads. states: also one campaign in each state the pages show. */
export async function seedCampaigns(what: "base" | "states", now = new Date().toISOString()): Promise<void> {
  await fetch(`${FAKE}/__test/campaigns-seed?what=${what}&now=${encodeURIComponent(now)}`);
}
export const campaignsState = async (): Promise<FakeCampaign[]> => (await (await fetch(`${FAKE}/__test/campaigns-state`)).json()) as FakeCampaign[];
