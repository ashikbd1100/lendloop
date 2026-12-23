import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const category = v.union(
  v.literal("power_tools"),
  v.literal("hand_tools"),
  v.literal("garden"),
  v.literal("kitchen"),
  v.literal("camping"),
  v.literal("other"),
);

export const condition = v.union(v.literal("new"), v.literal("good"), v.literal("worn"));

export const loanStatus = v.union(
  v.literal("requested"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("returned"),
);

export const automationKind = v.union(
  v.literal("status_notification"),
  v.literal("overdue_reminder"),
  v.literal("workflow_failure"),
);

export default defineSchema({
  users: defineTable({
    tokenIdentifier: v.string(),
    firstName: v.string(),
    email: v.string(),
    role: v.union(v.literal("user"), v.literal("admin")),
    trustedLender: v.boolean(),
  }).index("by_token", ["tokenIdentifier"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category,
    condition,
    description: v.string(),
  }).index("by_owner", ["ownerId"]),

  // toolName is copied so a loan stays readable after its listing is removed.
  // Dates are plain YYYY-MM-DD strings, which sort and compare correctly.
  loans: defineTable({
    toolId: v.id("tools"),
    toolName: v.string(),
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: v.string(),
    endDate: v.string(),
    status: loanStatus,
  })
    .index("by_tool_status", ["toolId", "status"])
    .index("by_owner", ["ownerId"])
    .index("by_borrower", ["borrowerId"])
    .index("by_status_end", ["status", "endDate"]),

  // `key` is the idempotency key: a retried write-back finds the first row.
  automationEvents: defineTable({
    key: v.string(),
    kind: automationKind,
    outcome: v.union(v.literal("sent"), v.literal("failed")),
    loanId: v.optional(v.id("loans")),
    detail: v.optional(v.string()),
  })
    .index("by_key", ["key"])
    .index("by_loan", ["loanId"])
    .index("by_outcome", ["outcome"]),
});
