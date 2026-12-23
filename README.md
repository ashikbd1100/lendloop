# LendLoop

Borrow what you need. Lend what you don’t.

Neighbors list tools, ask to borrow them for a date range, and get reminded when something is late.

**Stack:** Next.js 16, Tailwind 4, Convex, Clerk, n8n (self-hosted).

## Run it locally

You need Node 22, Docker, and a free Clerk account. Convex runs on your machine and needs no account.

1. **Install:** `npm install`
2. **Clerk:** create an application and activate the [Convex integration](https://dashboard.clerk.com/apps/setup/convex). Then open **Sessions**, **Customize session token**, and add these claims, because Clerk leaves them out by default:

   ```json
   {
     "email": "{{user.primary_email_address}}",
     "given_name": "{{user.first_name}}"
   }
   ```

   Without `email`, the app stops with "Your account needs an email address."
3. **App settings:** `cp .env.example .env.local`, then add the two Clerk keys.
4. **n8n settings:** `cp n8n/.env.example n8n/.env`. Fill both secrets with `openssl rand -hex 32` and set `CONVEX_SITE_URL=http://host.docker.internal:3211`.
5. **Convex settings:** `npx convex dev` starts the backend. Set these four values with `npx convex env set NAME`:

   | Name | Value |
   | --- | --- |
   | `CLERK_JWT_ISSUER_DOMAIN` | The Frontend API URL shown by Clerk |
   | `N8N_WEBHOOK_URL` | `http://127.0.0.1:5678/webhook/lendloop-loan-status` |
   | `LENDLOOP_OUTBOUND_SECRET` | Same as in `n8n/.env` |
   | `LENDLOOP_INBOUND_SECRET` | Same as in `n8n/.env` |

6. **n8n:** start it, import the workflows, and switch on the two that have triggers. The error workflow needs no activation.

   ```bash
   docker compose up -d
   docker compose exec n8n n8n import:workflow --separate --input=/workflows
   docker compose exec n8n n8n update:workflow --id=lendloopStatus01 --active=true
   docker compose exec n8n n8n update:workflow --id=lendloopOverdue1 --active=true
   docker compose restart n8n
   ```

7. **App:** keep `npx convex dev` running and start `npm run dev` in a second terminal.
8. **First admin:** sign in once, then run `npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'`.

A Convex cloud deployment cannot reach n8n on `localhost`. Use the local backend, or put n8n behind a public HTTPS address.

If the page shows error 431, your browser holds too many `localhost` cookies from other projects. Start the app with `NODE_OPTIONS=--max-http-header-size=65536 npm run dev`.

Checks: `npm test`, `npm run typecheck`, `npm run lint`.

## How it fits together

```
Browser ── Clerk session ──> Convex (data + every access rule)
                               │  ▲
     signed loan status change │  │ signed receipts, signed overdue query
                               ▼  │
                              n8n (delivery, daily schedule, error workflow)
```

- **Status change:** the loan and its scheduled notification are saved in one Convex transaction. Convex tries n8n up to 5 times with growing waits. n8n checks the signature, drops repeats, sends, and reports back.
- **Overdue reminders:** every day at 09:00, n8n asks Convex which loans are late and have not had a reminder that day, sends them, and reports each one.
- **Failures:** n8n retries HTTP calls 4 times. If a run still fails, the error workflow reports it, and admins see it in the app.
- **Delivery is mocked.** The message is the output of the "Mock notification" and "Mock reminder" steps. Add an Email, Slack or Discord step after them to send for real.

| Folder | Holds |
| --- | --- |
| `convex/` | Schema, access rules, loans, signing, HTTP endpoints, tests |
| `app/`, `components/` | Public page and signed-in board |
| `n8n/` | The three exported workflows, without secrets |

## Security decisions

- **Rules live in Convex, not in the interface.** Each function finds the caller from the verified Clerk token. No function accepts "who I am" as an argument.
- **Roles cannot be raised from the app.** `setRole` is internal and only runs from the CLI or dashboard.
- **Messages are signed both ways** with HMAC-SHA256 over the timestamp and the raw body. Messages older than 5 minutes are refused.
- **One secret per direction,** so a leak on one side cannot forge the other.
- **Repeats are safe.** Every event has a fixed key, such as `overdue:<loan>:<date>`, and Convex stores each key once.
- **No secrets in the workflow files.** Code steps read them from the environment. This means anyone who can edit workflows in n8n can read them, so keep n8n accounts few.

## Data minimization

- The public page returns tool name and category only. No owner, no description, no IDs.
- Signed-in people see first names. Emails never reach the browser.
- n8n receives one recipient's first name and email per message, never both people.
- Failure reports hold the workflow and step name, not the error text, which could contain personal data.
- n8n deletes run history after 7 days.

## Known limits

- If a message is sent but its receipt never reaches Convex, a reminder can be sent again.
- Overdue dates use UTC.
- Lists load without paging, which suits one neighborhood.

## Before production

- Host n8n behind HTTPS with its own database, backups and single sign-on. Move the secrets to a secret manager and rotate them.
- Use a real delivery provider, with its own idempotency key to close the repeat gap above.
- Add rate limits on listings and requests, paging, and alerts outside the app for failed workflows.
- Add account deletion and a retention period for old loans and events.
- Keep an audit log of admin actions.
