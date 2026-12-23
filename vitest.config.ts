import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "edge-runtime",
    env: {
      CLERK_JWT_ISSUER_DOMAIN: "https://test.example",
      N8N_WEBHOOK_URL: "https://n8n.test/webhook",
      LENDLOOP_OUTBOUND_SECRET: "outbound-test-secret",
      LENDLOOP_INBOUND_SECRET: "inbound-test-secret",
    },
  },
});
