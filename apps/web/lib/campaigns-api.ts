import type { SessionData } from "@newage/core/auth";
import { api } from "./session-server";

// The shapes api.list_campaigns and api.campaign answer with (20270102110000_campaigns.sql). Counts only: no name, number or
// reference of a person is in any of them. A count that is not measured is null, never 0.
export type CampaignState = "draft" | "sent" | "stopped";
export type Count = { code: string; n: number };
export type CampaignFields = {
  id: string; name: string; state: CampaignState; view_name: string; channel: "sms" | "whatsapp" | "email"; language: "en" | "hi"; template_name: string | null;
  created_by_name: string | null; sent_by_name: string | null; created_at: string; updated_at: string; scheduled_at: string | null; sent_at: string | null; stopped_at: string | null; audience: number | null;
};
export type CampaignRow = CampaignFields & { waiting: number | null; sent: number | null; delivered: number | null };
export type Figures = {
  audience: number; left_out: Count[]; waiting: number; sent: number; delivered: number; failed: number; replied: number | null;
  not_sent: Count[]; failed_codes: Count[]; leads_created: null; applications: null;
};
export type CampaignData = {
  granted: true;
  code?: undefined;
  may_send: boolean;
  // Sent back exactly as it came with save, test and send: a campaign or text changed since is not acted on.
  seen: string;
  campaign: CampaignFields & { filters: Record<string, string>; subject: string | null; text: string; stopped_by_name: string | null };
  template: { id: string; usable: boolean | null; code: string | null };
  // Null when the text can no longer be used. audience null: too many people to count.
  draft: { in_view: number; audience: number | null; left_out: Count[] } | null;
  figures: Figures | null;
  tests: { waiting: number; sent: number; not_sent: Count[] };
};
export type Refused = { granted: false; code: string };

export const listCampaigns = (s: SessionData) => api<{ granted: true; may_send: boolean; campaigns: CampaignRow[] } | Refused>(s, "list_campaigns");
export const readCampaign = (s: SessionData, id: string) => api<CampaignData | Refused | { granted: true; code: "not_found" }>(s, "campaign", { p_id: id });
