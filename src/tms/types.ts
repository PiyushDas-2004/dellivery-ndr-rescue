export type ReasonCode =
  | "CUSTOMER_NOT_REACHABLE" | "ADDRESS_ISSUE" | "FUTURE_DELIVERY_REQUESTED" | "CUSTOMER_REFUSED" | "COD_NOT_READY";
export type Slot = "morning" | "afternoon" | "evening";

export interface NdrEvent {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: ReasonCode;
  courier_remark: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: string;
  cod_amount: number;
  customer: { name: string; phone: string; preferred_language: string | null };
  address: { line1: string; landmark?: string | null; city: string; pincode: string };
  items: { sku: string; name: string; qty: number }[];
  /** Present on reads, absent on the reply to POST /v1/sandbox/ndr. */
  status?: "open" | "closed";
}

export interface NdrPage { data: NdrEvent[]; page: number; per_page: number; total: number; next_page: number | null }

export interface Shipment {
  awb: string;
  status: string; // NDR | REATTEMPT_SCHEDULED | RTO_CONFIRMED | ...
  payment_mode: string;
  payment_link?: string | null;
  address: { line1: string; landmark?: string | null; city: string; pincode: string };
  next_attempt: { date: string; slot: Slot } | null;
  opted_out: boolean;
  timeline?: { at: string; event: string; detail: string }[];
}

/** Every write the agent can make. The payload is exactly the TMS request body. */
export type Write =
  | { action: "reattempt"; payload: { date: string; slot: Slot; note?: string } }
  | { action: "address"; payload: { line1: string; landmark: string | null; city: string; pincode: string } }
  | { action: "payment-mode"; payload: { mode: "prepaid" } }
  | { action: "rto"; payload: { reason: string } }
  | { action: "opt-out"; payload: Record<string, never> };
export type WriteAction = Write["action"];
