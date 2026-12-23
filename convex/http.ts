import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { env, httpAction, type ActionCtx } from "./_generated/server";
import { toDate } from "./dates";
import { isSigned } from "./signing";

const http = httpRouter();
const json = (data: unknown, status = 200) => Response.json(data, { status });

/** Checks the signature on the raw body before anything parses it. */
const signed = (handler: (ctx: ActionCtx, body: Record<string, unknown>) => Promise<Response>) =>
  httpAction(async (ctx, request) => {
    const raw = await request.text();
    if (!(await isSigned(env.LENDLOOP_INBOUND_SECRET, request.headers, raw)))
      return json({ error: "Invalid signature" }, 401);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }
    if (typeof body !== "object" || body === null || Array.isArray(body))
      return json({ error: "Expected an object" }, 400);
    return handler(ctx, body as Record<string, unknown>);
  });

// POST, not GET, so the list request is signed the same way as everything else.
http.route({
  path: "/automation/overdue",
  method: "POST",
  handler: signed(async (ctx) =>
    json({ loans: await ctx.runQuery(internal.automation.overdue, { today: toDate(Date.now()) }) }),
  ),
});

http.route({
  path: "/automation/events",
  method: "POST",
  handler: signed(async (ctx, b) => {
    const kinds = ["status_notification", "overdue_reminder", "workflow_failure"] as const;
    const kind = kinds.find((k) => k === b.kind);
    const outcome = b.outcome === "sent" || b.outcome === "failed" ? b.outcome : null;
    if (typeof b.key !== "string" || !b.key || b.key.length > 200 || !kind || !outcome)
      return json({ error: "Invalid event" }, 400);
    if (kind !== "workflow_failure" && typeof b.loanId !== "string")
      return json({ error: "loanId is required" }, 400);
    try {
      return json(
        await ctx.runMutation(internal.automation.record, {
          key: b.key,
          kind,
          outcome,
          // The mutation's validator rejects anything that is not a real loans id.
          loanId: typeof b.loanId === "string" ? (b.loanId as Id<"loans">) : undefined,
          detail: typeof b.detail === "string" ? b.detail.slice(0, 300) : undefined,
        }),
      );
    } catch {
      return json({ error: "Could not store the event" }, 400);
    }
  }),
});

export default http;
