import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { requireAdmin, requireUser } from "./auth";
import { assertDate, daysBetween, toDate } from "./dates";

const MAX_DAYS = 30;

/** The only place a status changes, so every change also gets a notification. */
export async function changeStatus(ctx: MutationCtx, loan: Doc<"loans">, status: Doc<"loans">["status"]) {
  await ctx.db.patch("loans", loan._id, { status });
  await notify(ctx, loan._id, status);
}

const notify = (ctx: MutationCtx, loanId: Id<"loans">, status: Doc<"loans">["status"]) =>
  ctx.scheduler.runAfter(0, internal.automation.sendStatus, { loanId, status, attempt: 1 });

/** Approved loans on this tool that share at least one day with the range. */
async function clashes(ctx: QueryCtx, toolId: Id<"tools">, startDate: string, endDate: string) {
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
  return approved.some((l) => l.startDate <= endDate && startDate <= l.endDate);
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = await requireUser(ctx);
    assertDate(startDate);
    assertDate(endDate);
    const length = daysBetween(startDate, endDate);
    if (length < 0) throw new ConvexError("The return date must be after the start date.");
    if (length > MAX_DAYS) throw new ConvexError(`Loans can be up to ${MAX_DAYS} days.`);
    // One day of slack: "today" for the borrower can still be yesterday in UTC.
    if (startDate < toDate(Date.now() - 86_400_000)) throw new ConvexError("The start date has passed.");

    const tool = await ctx.db.get("tools", toolId);
    if (!tool) throw new ConvexError("This listing no longer exists.");
    if (tool.ownerId === me._id) throw new ConvexError("This is your own tool.");
    if (await clashes(ctx, toolId, startDate, endDate))
      throw new ConvexError("Someone already has it on those dates.");
    const pending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "requested"))
      .collect();
    if (pending.some((l) => l.borrowerId === me._id))
      throw new ConvexError("You already have a request waiting for this tool.");

    const loanId = await ctx.db.insert("loans", {
      toolId,
      toolName: tool.name,
      ownerId: tool.ownerId,
      borrowerId: me._id,
      startDate,
      endDate,
      status: "requested",
    });
    await notify(ctx, loanId, "requested");
    return loanId;
  },
});

/** Loads a loan only for the tool's owner. Others get the same "not found". */
async function ownLoan(ctx: MutationCtx, loanId: Id<"loans">, expected: Doc<"loans">["status"]) {
  const me = await requireUser(ctx);
  const loan = await ctx.db.get("loans", loanId);
  if (!loan || loan.ownerId !== me._id) throw new ConvexError("Request not found.");
  if (loan.status !== expected) throw new ConvexError(`This request is already ${loan.status}.`);
  return loan;
}

export const decide = mutation({
  args: { loanId: v.id("loans"), approve: v.boolean() },
  handler: async (ctx, { loanId, approve }) => {
    const loan = await ownLoan(ctx, loanId, "requested");
    if (approve && (await clashes(ctx, loan.toolId, loan.startDate, loan.endDate)))
      throw new ConvexError("You already approved a loan for those dates.");
    await changeStatus(ctx, loan, approve ? "approved" : "declined");
  },
});

/** The owner confirms the return, because they are the one who has the tool back. */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    await changeStatus(ctx, await ownLoan(ctx, loanId, "approved"), "returned");
  },
});

async function present(ctx: QueryCtx, loans: Doc<"loans">[]) {
  return await Promise.all(
    loans.map(async (l) => {
      const [owner, borrower, activity] = await Promise.all([
        ctx.db.get("users", l.ownerId),
        ctx.db.get("users", l.borrowerId),
        ctx.db.query("automationEvents").withIndex("by_loan", (q) => q.eq("loanId", l._id)).order("desc").first(),
      ]);
      return {
        _id: l._id,
        toolName: l.toolName,
        startDate: l.startDate,
        endDate: l.endDate,
        status: l.status,
        ownerName: owner?.firstName ?? "Neighbor",
        borrowerName: borrower?.firstName ?? "Neighbor",
        activity: activity && { kind: activity.kind, outcome: activity.outcome, at: activity._creationTime },
      };
    }),
  );
}

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    return await present(ctx, await ctx.db.query("loans").withIndex("by_borrower", (q) => q.eq("borrowerId", me._id)).order("desc").take(100));
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    return await present(ctx, await ctx.db.query("loans").withIndex("by_owner", (q) => q.eq("ownerId", me._id)).order("desc").take(100));
  },
});

export const all = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await present(ctx, await ctx.db.query("loans").order("desc").take(200));
  },
});
