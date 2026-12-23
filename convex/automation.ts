import { v } from "convex/values";
import { internal } from "./_generated/api";
import { env, internalAction, internalMutation, internalQuery, query } from "./_generated/server";
import { requireAdmin } from "./auth";
import { daysBetween } from "./dates";
import { automationKind, loanStatus } from "./schema";
import { signedHeaders } from "./signing";

const MAX_ATTEMPTS = 5;

/** The least n8n needs to write one message. No user ids, roles or descriptions. */
export const statusPayload = internalQuery({
  args: { loanId: v.id("loans"), status: loanStatus },
  handler: async (ctx, { loanId, status }) => {
    const loan = await ctx.db.get("loans", loanId);
    if (!loan) return null;
    const to = await ctx.db.get("users", status === "requested" ? loan.ownerId : loan.borrowerId);
    if (!to) return null;
    return {
      // Same loan and status always give the same id, so n8n can drop repeats.
      eventId: `status:${loanId}:${status}`,
      loanId,
      status,
      toolName: loan.toolName,
      startDate: loan.startDate,
      endDate: loan.endDate,
      recipient: { firstName: to.firstName, email: to.email },
    };
  },
});

/** Convex does not retry actions, so this reschedules itself: 10s, 20s, 40s, 80s. */
export const sendStatus = internalAction({
  args: { loanId: v.id("loans"), status: loanStatus, attempt: v.number() },
  handler: async (ctx, { loanId, status, attempt }) => {
    const payload = await ctx.runQuery(internal.automation.statusPayload, { loanId, status });
    if (!payload) return;
    const body = JSON.stringify(payload);
    let problem: string;
    try {
      const res = await fetch(env.N8N_WEBHOOK_URL, {
        method: "POST",
        headers: await signedHeaders(env.LENDLOOP_OUTBOUND_SECRET, body),
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return; // n8n reports the delivery itself through /automation/events
      problem = `n8n answered ${res.status}`;
    } catch {
      problem = "n8n could not be reached";
    }
    if (attempt < MAX_ATTEMPTS) {
      await ctx.scheduler.runAfter(10_000 * 2 ** (attempt - 1), internal.automation.sendStatus, {
        loanId,
        status,
        attempt: attempt + 1,
      });
      return;
    }
    await ctx.runMutation(internal.automation.record, {
      key: `${payload.eventId}:undelivered`,
      kind: "status_notification",
      outcome: "failed",
      loanId,
      detail: `${problem} after ${MAX_ATTEMPTS} attempts`,
    });
  },
});

/** Overdue loans that have not had a reminder today. */
export const overdue = internalQuery({
  args: { today: v.string() },
  handler: async (ctx, { today }) => {
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", today))
      .take(200);
    const due = [];
    for (const loan of loans) {
      const key = `overdue:${loan._id}:${today}`;
      if (await ctx.db.query("automationEvents").withIndex("by_key", (q) => q.eq("key", key)).unique()) continue;
      const borrower = await ctx.db.get("users", loan.borrowerId);
      if (!borrower) continue;
      due.push({
        key,
        loanId: loan._id,
        toolName: loan.toolName,
        daysOverdue: daysBetween(loan.endDate, today),
        recipient: { firstName: borrower.firstName, email: borrower.email },
      });
    }
    return due;
  },
});

/** Idempotent: the first write for a key wins, repeats change nothing. */
export const record = internalMutation({
  args: {
    key: v.string(),
    kind: automationKind,
    outcome: v.union(v.literal("sent"), v.literal("failed")),
    loanId: v.optional(v.id("loans")),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db.query("automationEvents").withIndex("by_key", (q) => q.eq("key", args.key)).unique();
    if (existing) return { created: false };
    await ctx.db.insert("automationEvents", args);
    return { created: true };
  },
});

/** Shown to admins, so a broken workflow is visible inside the app too. */
export const failures = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const rows = await ctx.db.query("automationEvents").withIndex("by_outcome", (q) => q.eq("outcome", "failed")).order("desc").take(20);
    return rows.map((r) => ({ _id: r._id, kind: r.kind, detail: r.detail ?? "No details", at: r._creationTime }));
  },
});
