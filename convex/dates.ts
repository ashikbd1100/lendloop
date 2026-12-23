import { ConvexError } from "convex/values";

const DAY = 86_400_000;

export const toDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function assertDate(date: string) {
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(ms) || toDate(ms) !== date)
    throw new ConvexError("Use a real date, like 2027-01-31.");
}

export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY);
