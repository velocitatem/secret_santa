export type GiftStatus = 'plotting' | 'wrapped' | 'under_tree';
export type ScarfColor = 'holly' | 'spruce' | 'ochre' | 'frost';
export type ExchangeStatus = 'open' | 'drawn';

export interface ExchangeSummary {
  id: number;
  slug: string;
  title: string;
  subtitle: string;
  hut_name: string;
  exchange_date: string;
  budget: string;
  status: ExchangeStatus;
  single_cycle: boolean;
  village_seed: number;
  is_demo: boolean;
  participant_count: number;
  ready_count: number;
  drawn_at: string | null;
  created_at: string;
}

export interface Exchange extends ExchangeSummary {
  manifesto: string;
}

export interface PublicParticipant {
  id: number;
  exchange_id: number;
  name: string;
  cabin: string;
  wishes: string;
  notes: string;
  gift_status: GiftStatus;
  pass_number: number;
  avatar_seed: number;
  scarf_color: ScarfColor;
  registered_date: string;
}

export interface ExclusionRule {
  id: number;
  exchange_id: number;
  participant_a_id: number;
  participant_b_id: number;
  participant_a_name: string;
  participant_b_name: string;
  reason: string;
}

export interface ExchangeDetailResponse {
  exchange: Exchange;
  is_admin: boolean;
  participants: PublicParticipant[];
  exclusions: ExclusionRule[];
}

export interface PassResponse {
  claim_token: string;
  exchange: Exchange;
  holder: PublicParticipant;
  is_drawn: boolean;
  qr_svg: string;
  pass_url: string;
  total_count: number;
}

export interface PassRevealResponse {
  pass_revealed_at: string;
  recipient: PublicParticipant;
}
