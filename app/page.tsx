import { SignInButton } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import { fetchQuery } from "convex/nextjs";
import { io } from "next/cache";
import { Suspense } from "react";
import { api } from "@/convex/_generated/api";
import { Dashboard } from "@/components/dashboard";
import { CATEGORIES } from "@/components/labels";

export default function Home() {
  return (
    <Suspense fallback={<p role="status" className="mx-auto max-w-4xl px-4 py-20">Loading…</p>}>
      <Board />
    </Suspense>
  );
}

async function Board() {
  const { userId } = await auth();
  if (userId) return <Dashboard />;

  await io(); // today's date must be read per request, not at build time
  const tools = await fetchQuery(api.tools.listPublic, { today: new Date().toISOString().slice(0, 10) });
  return (
    <main className="mx-auto max-w-4xl px-4 py-12 sm:py-20">
      <p className="text-xl font-bold text-moss">LendLoop</p>
      <h1 className="mt-6 max-w-2xl text-4xl leading-tight font-bold text-balance sm:text-6xl">
        Borrow what you need. Lend what you don’t.
      </h1>
      <div className="mt-8">
        <SignInButton mode="modal">
          <button className="btn px-6 text-base">Sign in to lend or borrow</button>
        </SignInButton>
      </div>
      <h2 className="mt-16 text-xl font-bold">Available nearby</h2>
      {tools.length === 0 ? (
        <p className="card mt-4 text-muted">Nothing is available right now. Sign in to list the first tool.</p>
      ) : (
        <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {tools.map((tool, i) => (
            <li key={i} className="card">
              <p className="font-semibold break-words">{tool.name}</p>
              <p className="text-sm text-muted">{CATEGORIES[tool.category]}</p>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
