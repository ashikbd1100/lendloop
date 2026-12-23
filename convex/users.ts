import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { requireAdmin, requireUser } from "./auth";

/** Creates the caller's row on first sign-in. New accounts are always "user". */
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("Please sign in.");
    if (!identity.email) throw new ConvexError("Your account needs an email address.");
    const profile = {
      email: identity.email,
      firstName: identity.givenName ?? identity.name?.split(" ")[0] ?? "Neighbor",
    };
    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();
    if (existing) {
      if (existing.email !== profile.email || existing.firstName !== profile.firstName)
        await ctx.db.patch("users", existing._id, profile);
      return existing._id;
    }
    return await ctx.db.insert("users", {
      ...profile,
      tokenIdentifier: identity.tokenIdentifier,
      role: "user",
      trustedLender: false,
    });
  },
});

export const me = query({
  args: {},
  handler: async (ctx) => {
    const { _id, firstName, role } = await requireUser(ctx);
    return { _id, firstName, role };
  },
});

export const setTrusted = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    if (!(await ctx.db.get("users", args.userId))) throw new ConvexError("User not found.");
    await ctx.db.patch("users", args.userId, { trustedLender: args.trusted });
  },
});

/** Internal on purpose: roles change only from the CLI or dashboard. */
export const setRole = internalMutation({
  args: { email: v.string(), role: v.union(v.literal("user"), v.literal("admin")) },
  handler: async (ctx, args) => {
    // ponytail: scans users, fine for a one-off CLI command; add an email index if it becomes a feature.
    const matches = (await ctx.db.query("users").take(1000)).filter((u) => u.email === args.email);
    if (matches.length !== 1) throw new ConvexError(`Expected one user, found ${matches.length}.`);
    await ctx.db.patch("users", matches[0]._id, { role: args.role });
  },
});
