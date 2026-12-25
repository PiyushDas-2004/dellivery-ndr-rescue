/**
 * ndr.created webhook. It is not signed and it "drops events sometimes" (Karan), so it is only a hint:
 * we take the AWB, read the NDR from the TMS ourselves, and keep polling anyway.
 */
import type { FastifyInstance } from "fastify";
import type { Jobs } from "../jobs.js";
import { log } from "../log.js";

export function findAwb(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (typeof b.awb === "string") return /^[A-Z0-9]{6,40}$/.test(b.awb) ? b.awb : null;
  return findAwb(b.data) ?? findAwb(b.ndr) ?? findAwb(b.payload) ?? findAwb(b.shipment);
}

export function webhookRoutes(app: FastifyInstance, jobs: Jobs): void {
  app.post("/webhooks/tms", async (req, reply) => {
    const awb = findAwb(req.body);
    // Answer at once. The TMS should not wait for our own calls back to it.
    if (awb) jobs.onWebhook(awb).catch((err) => log.warn("webhook.failed", { awb, error: String(err) }));
    return reply.code(202).send({ accepted: !!awb });
  });
}
