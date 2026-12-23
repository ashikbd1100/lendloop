"use client";

import { SignOutButton, UserButton } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { CATEGORIES, CONDITIONS, type Category, type Condition } from "./labels";

type Tool = FunctionReturnType<typeof api.tools.list>[number];
type Loan = FunctionReturnType<typeof api.loans.mine>[number];

/** The visitor's own calendar day, as YYYY-MM-DD. */
const localDay = () => new Date().toLocaleDateString("en-CA");
const readable = (day: string) =>
  new Date(`${day}T00:00:00`).toLocaleDateString("en", { month: "short", day: "numeric" });
const errorText = (e: unknown) =>
  e instanceof ConvexError ? String(e.data) : "Something went wrong. Please try again.";

function ago(ms: number) {
  const minutes = Math.floor((Date.now() - ms) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  const [n, unit] = hours < 24 ? [hours, "hour"] : [Math.floor(hours / 24), "day"];
  return `${n} ${unit}${n === 1 ? "" : "s"} ago`;
}

/** Runs one server action at a time and keeps its error for the screen. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const problem = error && <p role="alert" className="mt-2 text-sm font-semibold text-rust">{error}</p>;
  return { run, busy, problem };
}

/** Waits for Convex to accept the Clerk session and for the user's row to exist. */
export function Dashboard() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const store = useMutation(api.users.store);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (isAuthenticated) store({}).then(() => setReady(true), (e) => setError(errorText(e)));
  }, [isAuthenticated, store]);

  if (ready && isAuthenticated) return <Board />;
  const failed = error ?? (!isLoading && !isAuthenticated ? "We could not verify your sign-in. Please reload the page." : null);
  return (
    <main className="mx-auto max-w-4xl px-4 py-20">
      <p role={failed ? "alert" : "status"} className="card">{failed ?? "Opening your board…"}</p>
      {failed && <div className="mt-4"><SignOutButton><button className="btn-quiet">Sign out</button></SignOutButton></div>}
    </main>
  );
}

const TABS = { browse: "All tools", listings: "My listings", requests: "My requests", incoming: "Incoming requests", admin: "Admin" };
type Tab = keyof typeof TABS;

function Board() {
  const me = useQuery(api.users.me);
  const [tab, setTab] = useState<Tab>("browse");
  const tools = useQuery(api.tools.list, { today: localDay() });
  const incoming = useQuery(api.loans.incoming);
  const waiting = incoming?.filter((l) => l.status === "requested").length ?? 0;
  const tabs = (Object.keys(TABS) as Tab[]).filter((t) => t !== "admin" || me?.role === "admin");

  return (
    <div className="mx-auto max-w-5xl px-4 pb-20">
      <header className="flex items-center justify-between py-5">
        <p className="text-xl font-bold text-moss">LendLoop</p>
        <UserButton />
      </header>
      <nav aria-label="Sections" className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            aria-current={tab === t ? "page" : undefined}
            className={tab === t ? "btn" : "btn-quiet"}
          >
            {TABS[t]}
            {t === "incoming" && waiting > 0 && ` (${waiting})`}
          </button>
        ))}
      </nav>
      <main className="mt-8">
        <h1 className="mb-4 text-3xl font-bold">{TABS[tab]}</h1>
        {tab === "browse" && <Browse tools={tools} />}
        {tab === "listings" && <Listings tools={tools?.filter((t) => t.mine)} />}
        {tab === "requests" && <Requests />}
        {tab === "incoming" && <Loans loans={incoming} view="owner" empty="No requests yet. They appear here when a neighbor asks for one of your tools." />}
        {tab === "admin" && <Admin tools={tools} />}
      </main>
    </div>
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="card text-muted">{children}</p>;

function ToolCard({ tool, children }: { tool: Tool; children?: ReactNode }) {
  return (
    <li className="card flex flex-col">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-lg leading-snug font-bold break-words">{tool.name}</h2>
        <span className={`shrink-0 text-sm font-semibold ${tool.available ? "text-moss" : "text-rust"}`}>
          {tool.available ? "Available" : "On loan"}
        </span>
      </div>
      <p className="text-sm text-muted">
        {CATEGORIES[tool.category]}, {CONDITIONS[tool.condition].toLowerCase()}
      </p>
      {tool.description && <p className="mt-2 break-words">{tool.description}</p>}
      <p className="mt-2 mb-3 text-sm text-muted">
        {tool.mine ? "Your tool" : `From ${tool.owner.firstName}`}
        {tool.owner.trusted && <strong className="text-moss"> · Trusted Lender</strong>}
      </p>
      <div className="mt-auto">{children}</div>
    </li>
  );
}

const Grid = ({ children }: { children: ReactNode }) => <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</ul>;

function Browse({ tools }: { tools?: Tool[] }) {
  const [category, setCategory] = useState<Category | "all">("all");
  if (!tools) return <Note>Loading tools…</Note>;
  const shown = tools.filter((t) => category === "all" || t.category === category);
  return (
    <>
      <label className="mb-4 block max-w-60 text-sm font-semibold">
        Category
        <select className="field" value={category} onChange={(e) => setCategory(e.target.value as Category | "all")}>
          <option value="all">All categories</option>
          {Object.entries(CATEGORIES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {shown.length === 0 ? (
        <Note>No tools here yet. You can add one under My listings.</Note>
      ) : (
        <Grid>{shown.map((t) => <ToolCard key={t._id} tool={t}>{!t.mine && <Borrow tool={t} />}</ToolCard>)}</Grid>
      )}
    </>
  );
}

function Borrow({ tool }: { tool: Tool }) {
  const request = useMutation(api.loans.request);
  const { run, busy, problem } = useAction();
  const [step, setStep] = useState<"idle" | "open" | "sent">("idle");
  const [start, setStart] = useState(localDay);

  if (step === "sent") return <p role="status" className="text-sm font-semibold text-moss">Request sent to {tool.owner.firstName}.</p>;
  if (step === "idle") return <button className="btn" onClick={() => setStep("open")}>Request to borrow</button>;
  return (
    <form
      onSubmit={async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const endDate = String(new FormData(e.currentTarget).get("end"));
        if (await run(() => request({ toolId: tool._id, startDate: start, endDate }))) setStep("sent");
      }}
    >
      <div className="grid grid-cols-2 gap-2 text-sm font-semibold">
        <label>From<input className="field px-2" type="date" required min={localDay()} value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label>Until<input className="field px-2" type="date" name="end" required min={start} /></label>
      </div>
      {problem}
      <div className="mt-3 flex gap-2">
        <button className="btn" disabled={busy}>Send request</button>
        <button type="button" className="btn-quiet" onClick={() => setStep("idle")}>Cancel</button>
      </div>
    </form>
  );
}

function ToolForm({ tool, onDone }: { tool?: Tool; onDone: () => void }) {
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const { run, busy, problem } = useAction();
  return (
    <form
      className="grid gap-3 text-sm font-semibold"
      onSubmit={async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const values = {
          name: String(data.get("name")),
          category: data.get("category") as Category,
          condition: data.get("condition") as Condition,
          description: String(data.get("description")),
        };
        if (await run(() => (tool ? update({ toolId: tool._id, ...values }) : create(values)))) onDone();
      }}
    >
      <label>Name<input className="field" name="name" required minLength={2} maxLength={80} defaultValue={tool?.name} /></label>
      <label>
        Category
        <select className="field" name="category" defaultValue={tool?.category}>
          {Object.entries(CATEGORIES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label>
        Condition
        <select className="field" name="condition" defaultValue={tool?.condition ?? "good"}>
          {Object.entries(CONDITIONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label>Short description<textarea className="field" name="description" rows={3} maxLength={500} defaultValue={tool?.description} /></label>
      {problem}
      <div className="flex gap-2">
        <button className="btn" disabled={busy}>{tool ? "Save changes" : "List this tool"}</button>
        <button type="button" className="btn-quiet" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function RemoveTool({ toolId }: { toolId: Id<"tools"> }) {
  const remove = useMutation(api.tools.remove);
  const { run, busy, problem } = useAction();
  const [sure, setSure] = useState(false);
  if (!sure) return <button className="btn-quiet" onClick={() => setSure(true)}>Remove</button>;
  return (
    <div>
      <p className="mb-2 text-sm">Remove this listing? Waiting requests will be declined.</p>
      <div className="flex gap-2">
        <button className="btn bg-rust" disabled={busy} onClick={() => run(() => remove({ toolId }))}>Remove listing</button>
        <button className="btn-quiet" onClick={() => setSure(false)}>Keep it</button>
      </div>
      {problem}
    </div>
  );
}

function Listings({ tools }: { tools?: Tool[] }) {
  const [editing, setEditing] = useState<Id<"tools"> | "new" | null>(null);
  const done = () => setEditing(null);
  if (!tools) return <Note>Loading your listings…</Note>;
  return (
    <>
      {editing === "new" ? (
        <div className="card mb-6 max-w-md"><ToolForm onDone={done} /></div>
      ) : (
        <button className="btn mb-6" onClick={() => setEditing("new")}>List a tool</button>
      )}
      {tools.length === 0 ? (
        <Note>You have not listed anything yet.</Note>
      ) : (
        <Grid>
          {tools.map((t) =>
            editing === t._id ? (
              <li key={t._id} className="card"><ToolForm tool={t} onDone={done} /></li>
            ) : (
              <ToolCard key={t._id} tool={t}>
                <div className="flex flex-wrap gap-2">
                  <button className="btn-quiet" onClick={() => setEditing(t._id)}>Edit</button>
                  <RemoveTool toolId={t._id} />
                </div>
              </ToolCard>
            ),
          )}
        </Grid>
      )}
    </>
  );
}

function Requests() {
  return <Loans loans={useQuery(api.loans.mine)} view="borrower" empty="You have not asked for anything yet. Find a tool under All tools." />;
}

const STATUS = { requested: "Waiting", approved: "Approved", declined: "Declined", returned: "Returned" };
const ACTIVITY = { status_notification: "Notification", overdue_reminder: "Reminder", workflow_failure: "Automation" };

function Loans({ loans, view, empty }: { loans?: Loan[]; view: "owner" | "borrower" | "admin"; empty: string }) {
  if (!loans) return <Note>Loading loans…</Note>;
  if (loans.length === 0) return <Note>{empty}</Note>;
  return (
    <ul className="grid gap-3">
      {loans.map((l) => {
        const late = l.status === "approved" && l.endDate < localDay();
        const who = { owner: `For ${l.borrowerName}`, borrower: `From ${l.ownerName}`, admin: `${l.ownerName} to ${l.borrowerName}` }[view];
        return (
          <li key={l._id} className="card flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-bold break-words">{l.toolName}</h2>
              <p className="text-sm">{who}, {readable(l.startDate)} to {readable(l.endDate)}</p>
              {l.activity && (
                <p className="text-sm text-muted">
                  {ACTIVITY[l.activity.kind]} {l.activity.outcome === "sent" ? "sent" : "failed"} {ago(l.activity.at)}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className={`text-sm font-semibold ${late ? "text-rust" : "text-moss"}`}>{late ? "Overdue" : STATUS[l.status]}</span>
              {view === "owner" && <OwnerActions loan={l} />}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function OwnerActions({ loan }: { loan: Loan }) {
  const decide = useMutation(api.loans.decide);
  const markReturned = useMutation(api.loans.markReturned);
  const { run, busy, problem } = useAction();
  const loanId = loan._id;
  return (
    <div>
      {loan.status === "requested" && (
        <div className="flex gap-2">
          <button className="btn" disabled={busy} onClick={() => run(() => decide({ loanId, approve: true }))}>Approve</button>
          <button className="btn-quiet" disabled={busy} onClick={() => run(() => decide({ loanId, approve: false }))}>Decline</button>
        </div>
      )}
      {loan.status === "approved" && (
        <button className="btn" disabled={busy} onClick={() => run(() => markReturned({ loanId }))}>Mark as returned</button>
      )}
      {problem}
    </div>
  );
}

function Admin({ tools }: { tools?: Tool[] }) {
  const loans = useQuery(api.loans.all);
  const failures = useQuery(api.automation.failures);
  const setTrusted = useMutation(api.users.setTrusted);
  const { run, busy, problem } = useAction();
  return (
    <div className="grid gap-10">
      <section>
        <h2 className="mb-3 text-xl font-bold">Automation problems</h2>
        {failures?.length ? (
          <ul className="card grid gap-2">
            {failures.map((f) => <li key={f._id} className="break-words"><span className="font-semibold text-rust">{f.detail}</span>, {ago(f.at)}</li>)}
          </ul>
        ) : (
          <Note>{failures ? "No failed runs." : "Loading…"}</Note>
        )}
      </section>
      <section>
        <h2 className="mb-3 text-xl font-bold">Listings</h2>
        {problem}
        {tools?.length ? (
          <Grid>
            {tools.map((t) => (
              <ToolCard key={t._id} tool={t}>
                <div className="flex flex-wrap gap-2">
                  <button className="btn-quiet" disabled={busy} onClick={() => run(() => setTrusted({ userId: t.owner._id, trusted: !t.owner.trusted }))}>
                    {t.owner.trusted ? "Remove trusted mark" : "Mark lender as trusted"}
                  </button>
                  <RemoveTool toolId={t._id} />
                </div>
              </ToolCard>
            ))}
          </Grid>
        ) : (
          <Note>{tools ? "No listings yet." : "Loading…"}</Note>
        )}
      </section>
      <section>
        <h2 className="mb-3 text-xl font-bold">All loans</h2>
        <Loans loans={loans} view="admin" empty="No loans yet." />
      </section>
    </div>
  );
}
