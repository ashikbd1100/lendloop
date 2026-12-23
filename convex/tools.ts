import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { requireUser } from "./auth";
import { changeStatus } from "./loans";
import { assertDate } from "./dates";
import { category, condition } from "./schema";

const fields = { name: v.string(), category, condition, description: v.string() };

function clean<T extends { name: string; description: string }>(args: T): T {
  const name = args.name.trim();
  const description = args.description.trim();
  if (name.length < 2 || name.length > 80) throw new ConvexError("Use 2 to 80 characters for the name.");
  if (description.length > 500) throw new ConvexError("Keep the description under 500 characters.");
  return { ...args, name, description };
}

/** Tools out on loan today: approved, started, and not yet returned. */
async function onLoan(ctx: QueryCtx, today: string) {
  assertDate(today);
  const loans = await ctx.db
    .query("loans")
    .withIndex("by_status_end", (q) => q.eq("status", "approved"))
    .take(1000);
  return new Set(loans.filter((l) => l.startDate <= today).map((l) => l.toolId));
}

// ponytail: newest 200 listings, enough for one neighborhood; paginate beyond that.
const newest = (ctx: QueryCtx) => ctx.db.query("tools").order("desc").take(200);

/** Public page: name and category only. Nothing here can identify an owner. */
export const listPublic = query({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    const out = await onLoan(ctx, args.today);
    return (await newest(ctx))
      .filter((t) => !out.has(t._id))
      .map((t) => ({ name: t.name, category: t.category }));
  },
});

export const list = query({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const out = await onLoan(ctx, args.today);
    return await Promise.all(
      (await newest(ctx)).map(async (t) => {
        const owner = await ctx.db.get("users", t.ownerId);
        return {
          _id: t._id,
          name: t.name,
          category: t.category,
          condition: t.condition,
          description: t.description,
          available: !out.has(t._id),
          mine: t.ownerId === me._id,
          owner: {
            _id: t.ownerId,
            firstName: owner?.firstName ?? "Neighbor",
            trusted: owner?.trustedLender ?? false,
          },
        };
      }),
    );
  },
});

export const create = mutation({
  args: fields,
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    return await ctx.db.insert("tools", { ...clean(args), ownerId: me._id });
  },
});

async function loadTool(ctx: MutationCtx, id: Doc<"tools">["_id"]) {
  const tool = await ctx.db.get("tools", id);
  if (!tool) throw new ConvexError("This listing no longer exists.");
  return tool;
}

/** Owners only. Admins can remove a listing, but not rewrite someone's words. */
export const update = mutation({
  args: { toolId: v.id("tools"), ...fields },
  handler: async (ctx, { toolId, ...rest }) => {
    const me = await requireUser(ctx);
    const tool = await loadTool(ctx, toolId);
    if (tool.ownerId !== me._id) throw new ConvexError("You can only edit your own listings.");
    await ctx.db.patch("tools", toolId, clean(rest));
  },
});

/** Owner or admin. Open requests are declined; a running loan carries on. */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireUser(ctx);
    const tool = await loadTool(ctx, toolId);
    if (tool.ownerId !== me._id && me.role !== "admin")
      throw new ConvexError("You can only remove your own listings.");
    const open = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "requested"))
      .collect();
    for (const loan of open) await changeStatus(ctx, loan, "declined");
    await ctx.db.delete("tools", toolId);
  },
});
