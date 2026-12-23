/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { toDate } from "./dates";
import schema from "./schema";
import { isSigned, signedHeaders } from "./signing";

const modules = import.meta.glob(["./**/*.ts", "./_generated/*.js"]);
const DAY = 86_400_000;
const today = () => toDate(Date.now());
const inDays = (n: number) => toDate(Date.now() + n * DAY);
const drill = { name: "Drill", category: "power_tools", condition: "good", description: "18V" } as const;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function setup() {
  const t = convexTest(schema, modules);
  const person = async (name: string) => {
    const as = t.withIdentity({ name, givenName: name, email: `${name.toLowerCase()}@example.com`, subject: name });
    const id = await as.mutation(api.users.store, {});
    return Object.assign(as, { id });
  };
  const [olivia, ben, sam, ada] = [await person("Olivia"), await person("Ben"), await person("Sam"), await person("Ada")];
  await t.mutation(internal.users.setRole, { email: "ada@example.com", role: "admin" });
  const toolId = await olivia.mutation(api.tools.create, drill);
  const borrow = (from = 0, to = 3) =>
    ben.mutation(api.loans.request, { toolId, startDate: inDays(from), endDate: inDays(to) });
  return { t, olivia, ben, sam, ada, toolId, borrow };
}

const post = async (t: Awaited<ReturnType<typeof setup>>["t"], path: string, data: unknown, secret = "inbound-test-secret") => {
  const body = JSON.stringify(data);
  return t.fetch(path, { method: "POST", body, headers: await signedHeaders(secret, body) });
};

describe("access rules", () => {
  test("the public list shows only name and category", async () => {
    const { t } = await setup();
    expect(await t.query(api.tools.listPublic, { today: today() })).toEqual([{ name: "Drill", category: "power_tools" }]);
  });

  test("signed-out visitors cannot read or write anything else", async () => {
    const { t, toolId } = await setup();
    await expect(t.query(api.tools.list, { today: today() })).rejects.toThrow("sign in");
    await expect(t.query(api.loans.mine, {})).rejects.toThrow("sign in");
    await expect(t.mutation(api.tools.create, drill)).rejects.toThrow("sign in");
    await expect(t.mutation(api.tools.remove, { toolId })).rejects.toThrow("sign in");
  });

  test("users cannot change someone else's listing", async () => {
    const { ben, toolId } = await setup();
    await expect(ben.mutation(api.tools.update, { toolId, ...drill, name: "Mine now" })).rejects.toThrow("your own");
    await expect(ben.mutation(api.tools.remove, { toolId })).rejects.toThrow("your own");
  });

  test("admin powers are refused to users and work for admins", async () => {
    const { t, olivia, ben, ada, toolId } = await setup();
    await expect(ben.query(api.loans.all, {})).rejects.toThrow("Only admins");
    await expect(ben.query(api.automation.failures, {})).rejects.toThrow("Only admins");
    await expect(ben.mutation(api.users.setTrusted, { userId: ben.id, trusted: true })).rejects.toThrow("Only admins");
    await ada.mutation(api.users.setTrusted, { userId: olivia.id, trusted: true });
    expect((await ben.query(api.tools.list, { today: today() }))[0].owner.trusted).toBe(true);
    await expect(ada.mutation(api.tools.update, { toolId, ...drill })).rejects.toThrow("your own");
    await ada.mutation(api.tools.remove, { toolId });
    expect(await t.query(api.tools.listPublic, { today: today() })).toEqual([]);
  });

  test("signing in again never resets an admin's role", async () => {
    const { ada } = await setup();
    await ada.mutation(api.users.store, {});
    expect((await ada.query(api.users.me, {})).role).toBe("admin");
  });

  test("emails never reach the client", async () => {
    const { olivia, ben, ada, borrow } = await setup();
    await borrow();
    const seen = [
      await ben.query(api.tools.list, { today: today() }),
      await ben.query(api.loans.mine, {}),
      await olivia.query(api.loans.incoming, {}),
      await ada.query(api.loans.all, {}),
    ];
    expect(JSON.stringify(seen)).not.toContain("@example.com");
  });
});

describe("loans", () => {
  test("only the tool's owner can decide or confirm a return", async () => {
    const { olivia, ben, sam, borrow } = await setup();
    const loanId = await borrow();
    await expect(ben.mutation(api.loans.decide, { loanId, approve: true })).rejects.toThrow("not found");
    await expect(sam.mutation(api.loans.decide, { loanId, approve: true })).rejects.toThrow("not found");
    await olivia.mutation(api.loans.decide, { loanId, approve: true });
    await expect(olivia.mutation(api.loans.decide, { loanId, approve: false })).rejects.toThrow("already approved");
    await expect(ben.mutation(api.loans.markReturned, { loanId })).rejects.toThrow("not found");
    await olivia.mutation(api.loans.markReturned, { loanId });
    expect((await ben.query(api.loans.mine, {}))[0].status).toBe("returned");
  });

  test("availability follows the loan", async () => {
    const { t, olivia, borrow } = await setup();
    const count = async (day: string) => (await t.query(api.tools.listPublic, { today: day })).length;
    const loanId = await borrow(2, 4);
    await olivia.mutation(api.loans.decide, { loanId, approve: true });
    expect(await count(today())).toBe(1); // has not started
    expect(await count(inDays(2))).toBe(0);
    expect(await count(inDays(9))).toBe(0); // late, still out
    await olivia.mutation(api.loans.markReturned, { loanId });
    expect(await count(inDays(2))).toBe(1);
  });

  test("overlapping dates cannot be approved twice", async () => {
    const { olivia, sam, toolId, borrow } = await setup();
    const first = await borrow(0, 3);
    const second = await sam.mutation(api.loans.request, { toolId, startDate: inDays(3), endDate: inDays(5) });
    await olivia.mutation(api.loans.decide, { loanId: first, approve: true });
    await expect(olivia.mutation(api.loans.decide, { loanId: second, approve: true })).rejects.toThrow("already approved");
  });

  test("bad requests are refused", async () => {
    const { olivia, ben, toolId, borrow } = await setup();
    const ask = (startDate: string, endDate: string) => ben.mutation(api.loans.request, { toolId, startDate, endDate });
    await expect(ask(inDays(3), inDays(1))).rejects.toThrow("after the start");
    await expect(ask(inDays(0), inDays(31))).rejects.toThrow("30 days");
    await expect(ask(inDays(-5), inDays(1))).rejects.toThrow("has passed");
    await expect(ask("2027-02-31", "2027-03-02")).rejects.toThrow("real date");
    await expect(
      olivia.mutation(api.loans.request, { toolId, startDate: today(), endDate: today() }),
    ).rejects.toThrow("own tool");
    await borrow();
    await expect(borrow()).rejects.toThrow("already have a request");
  });

  test("removing a listing declines its open requests", async () => {
    const { olivia, ben, toolId, borrow } = await setup();
    await borrow();
    await olivia.mutation(api.tools.remove, { toolId });
    expect((await ben.query(api.loans.mine, {}))[0]).toMatchObject({ status: "declined", toolName: "Drill" });
  });
});

describe("automation", () => {
  test("a status change sends one signed message with only the needed fields", async () => {
    const { t, borrow } = await setup();
    const loanId = await borrow();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const calls = vi.mocked(fetch).mock.calls;
    expect(calls).toHaveLength(1);
    const init = calls[0][1]!;
    expect(await isSigned("outbound-test-secret", new Headers(init.headers), init.body as string)).toBe(true);
    expect(JSON.parse(init.body as string)).toEqual({
      eventId: `status:${loanId}:requested`,
      loanId,
      status: "requested",
      toolName: "Drill",
      startDate: inDays(0),
      endDate: inDays(3),
      recipient: { firstName: "Olivia", email: "olivia@example.com" },
    });
  });

  test("when n8n stays down, it retries and then shows admins the failure", async () => {
    const { t, ada, borrow } = await setup();
    vi.mocked(fetch).mockImplementation(async () => new Response("down", { status: 503 }));
    await borrow();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(await ada.query(api.automation.failures, {})).toMatchObject([{ detail: "n8n answered 503 after 5 attempts" }]);
  });

  test("unsigned, wrongly signed, altered and old requests are refused", async () => {
    const { t } = await setup();
    const path = "/automation/overdue";
    expect((await t.fetch(path, { method: "POST", body: "{}" })).status).toBe(401);
    expect((await post(t, path, {}, "outbound-test-secret")).status).toBe(401);
    const headers = await signedHeaders("inbound-test-secret", "{}");
    expect((await t.fetch(path, { method: "POST", body: '{"a":1}', headers })).status).toBe(401);
    const old = await signedHeaders("inbound-test-secret", "{}", Date.now() - 6 * 60_000);
    expect((await t.fetch(path, { method: "POST", body: "{}", headers: old })).status).toBe(401);
    expect((await t.fetch(path, { method: "POST", body: "{}", headers })).status).toBe(200);
  });

  test("an overdue reminder is recorded once per day, even when retried", async () => {
    const { t, olivia, ben, borrow } = await setup();
    const loanId = await borrow(0, 1);
    await olivia.mutation(api.loans.decide, { loanId, approve: true });
    const due = async () => (await (await post(t, "/automation/overdue", {})).json()).loans;
    expect(await due()).toEqual([]);

    vi.setSystemTime(Date.now() + 3 * DAY);
    const [loan] = await due();
    expect(loan).toMatchObject({ loanId, toolName: "Drill", daysOverdue: 2, recipient: { firstName: "Ben" } });

    const receipt = { key: loan.key, loanId, kind: "overdue_reminder", outcome: "sent" };
    expect(await (await post(t, "/automation/events", receipt)).json()).toEqual({ created: true });
    expect(await (await post(t, "/automation/events", receipt)).json()).toEqual({ created: false });
    expect(await due()).toEqual([]);
    expect((await ben.query(api.loans.mine, {}))[0].activity).toMatchObject({ kind: "overdue_reminder", outcome: "sent" });

    vi.setSystemTime(Date.now() + DAY);
    expect(await due()).toHaveLength(1);
  });

  test("invalid events are refused", async () => {
    const { t } = await setup();
    const send = async (e: unknown) => (await post(t, "/automation/events", e)).status;
    expect(await send({})).toBe(400);
    expect(await send([])).toBe(400);
    expect(await send({ key: "k", kind: "overdue_reminder", outcome: "sent" })).toBe(400);
    expect(await send({ key: "k", kind: "overdue_reminder", outcome: "sent", loanId: "nope" })).toBe(400);
  });
});
