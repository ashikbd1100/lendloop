import { defineApp } from "convex/server";
import { v } from "convex/values";

// Declaring these makes a deploy fail early when one is missing.
export default defineApp({
  env: {
    CLERK_JWT_ISSUER_DOMAIN: v.string(),
    N8N_WEBHOOK_URL: v.string(),
    // One secret per direction, so a leak on one side cannot forge the other.
    LENDLOOP_OUTBOUND_SECRET: v.string(), // Convex -> n8n
    LENDLOOP_INBOUND_SECRET: v.string(), // n8n -> Convex
  },
});
