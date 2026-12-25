import type { ReasonCode, Slot } from "../tms/types.js";

/** Everything the agent has collected in one conversation. Stored as JSON on the conversation. */
export interface Draft {
  /** Our last question. It decides what a bare "yes" or "no" means. */
  asked: "opener" | "slot" | "keep" | "address" | "change" | "confirm" | "none";
  /** Reason for the return, once the customer wants one. */
  rto: string | null;
  prepaid: boolean;
  /** The address needs work. landmark: undefined = not asked yet, null = there is none. */
  addressOpen: boolean;
  address: { line1?: string; landmark?: string | null; pincode?: string; city?: string };
  addressAsks: number;
  badPins: number;
  date: string | null;
  slot: Slot | null;
  /** For the courier. Sent as the note of the re-attempt. */
  notes: { call?: true; receiver?: true; phone?: string; disputed?: true; paid?: true };
  /** What the TMS has accepted so far. */
  saved: { address: boolean; prepaid: boolean; rto: boolean; slot: { date: string; slot: Slot } | null };
  unclear: number;
  rebooked: number;
}

export const newDraft = (reason: ReasonCode): Draft => ({
  asked: "opener", rto: null, prepaid: false,
  addressOpen: reason === "ADDRESS_ISSUE", address: {}, addressAsks: 0, badPins: 0,
  date: null, slot: null, notes: {},
  saved: { address: false, prepaid: false, rto: false, slot: null },
  unclear: 0, rebooked: 0,
});
