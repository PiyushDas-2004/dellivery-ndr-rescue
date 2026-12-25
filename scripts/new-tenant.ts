/** Creates a sandbox tenant in the TMS and prints its API key: npx tsx scripts/new-tenant.ts */
import { config } from "../src/config.js";

const res = await fetch(`${config.tmsBaseUrl}/v1/sandbox/tenants`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ name: process.argv[2] ?? "ndr-rescue" }),
});
const tenant = (await res.json()) as { tenant_id: string; api_key: string; ndr_events: number };
console.log(`Tenant ${tenant.tenant_id} with ${tenant.ndr_events} NDRs. Put this in .env:\n\nTMS_API_KEY=${tenant.api_key}`);
