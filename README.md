# eyemessage

Private, minimal direct messaging. Phase 1 is the **backend foundation plus a
deliberately plain Next.js shell** that exercises it end to end: real Supabase
Auth (Google), Postgres with Row Level Security, Realtime, and Storage.

The UI stays minimal — plain CSS with a few subtle transitions — so the security
model and data flow are easy to audit. A richer design can replace it later.

- **Frontend:** Next.js 16 App Router + TypeScript, plain CSS. Runs on
  `http://localhost:3000` during development and is intended to deploy to
  Cloudflare Workers via an adapter such as OpenNext. No Cloudflare-specific
  code or dependencies are used.
- **Backend:** Supabase (Postgres, Auth, Realtime, Storage). Hosted, not local.
- **Portability:** only standard Next.js APIs. Server functionality lives in
  Route Handlers and Server Components, which Workers-compatible adapters
  support. There is no `middleware.ts`; Next 16 uses `proxy.ts`.

---

## 1. Quick start

```bash
npm install
cp .env.example .env.local   # then fill in the values below
npm run dev                  # http://localhost:3000
```

### Environment variables

| Variable | Scope | Required | Purpose |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | browser + server | yes | Supabase project URL. Public. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | browser + server | yes | Publishable (anon) key. Public; RLS is the security boundary. |
| `SUPABASE_SERVICE_ROLE_KEY` | **server only** | for account deletion + `npm run verify` | Bypasses RLS. Never prefix with `NEXT_PUBLIC_`, never import it into client code. |

Only the first two are ever sent to the browser. The service-role key is read
exclusively in `lib/supabase/admin.ts`, which is guarded by `server-only`.

> If `SUPABASE_SERVICE_ROLE_KEY` is missing, the app still runs; only
> "Delete account" returns `503` and `npm run verify` refuses to start.

---

## 2. Manual Supabase + Google Cloud configuration

Nothing below can be automated from the repository; it is one-time dashboard
work. The project these migrations were applied to has ref
`nhvohbnudubuocrueoul` — substitute your own if you create a new project.

### 2.1 Google Cloud (OAuth client)

1. Google Cloud Console → **APIs & Services → OAuth consent screen**: create an
   External app, add your email as a test user while unverified.
2. **Credentials → Create credentials → OAuth client ID → Web application.**
3. Authorized redirect URI (exact):
   `https://<project-ref>.supabase.co/auth/v1/callback`
4. Copy the **Client ID** and **Client secret**.

### 2.2 Supabase Auth (Google provider)

1. Dashboard → **Authentication → Providers → Google**: enable, paste the
   Client ID and secret, save.
2. **Authentication → URL Configuration**:
   - Site URL: `http://localhost:3000`
   - Redirect URLs: add `http://localhost:3000/**`
   - When you deploy, add your production origin and `https://<origin>/**`.
3. Leave the **Email** provider enabled if you want to run the live test suite
   (`scripts/verify-backend.mjs` creates throwaway password users). The app UI
   itself only offers Google sign-in.

### 2.3 Keys

Dashboard → **Project Settings → API keys**:
- Copy the **URL** and **publishable key** into `.env.local`.
- Copy the **secret / service-role key** into `SUPABASE_SERVICE_ROLE_KEY`
  (server-only).

---

## 3. Database

### Migrations (version controlled)

Applied files live in `supabase/migrations/`, named with the remote version that
Supabase recorded, so `supabase db push` stays consistent if you later adopt the
CLI:

| Version | File | Contents |
| --- | --- | --- |
| `20261201071356` | `init_profiles.sql` | `profiles`, `user_settings`, RLS, signup trigger |
| `20261201071414` | `messaging.sql` | conversations, participants, messages, attachments, RLS, RPCs, view, realtime publication |
| `20261201071422` | `avatars_bucket.sql` | `avatars` bucket + storage policies |
| `20261201073549` | `mark_read_rpc.sql` | `mark_conversation_read(uuid)` — server-clock read receipts |
| `20261201074706` | `service_role_grants.sql` | explicit DML for the server-only `service_role` |
| `20261201083026` | `settings_upsert_grants.sql` | `INSERT` grants so an owner can self-heal a missing settings row |

They were applied with the Supabase MCP server (`apply_migration`) because the
Supabase CLI/Docker is not available locally. To apply them to a fresh project,
run each file as a migration in order (SQL editor or `supabase db push`).

**Never change schema in the dashboard without adding a migration.** The
dashboard and the repository must stay in sync.

### Schema overview

```
auth.users ──1:1── profiles          (public data; no email column)
           └─1:1── user_settings     (theme, notifications, privacy)

profiles ──1:N── conversation_participants ──N:1── conversations
profiles ──1:N── messages ──N:1──────────────┘
messages ──1:N── message_attachments   (foundation only, no write path yet)
```

- **`conversations.direct_key`** — canonical `<least(uuid)>:<greatest(uuid)>`,
  `UNIQUE`, `NULL` for groups. This is what prevents duplicate DMs.
- **`messages`** — text only for now, soft delete (`deleted_at`, content nulled).
  No `DELETE` grant; history stays intact.
- **`conversation_summaries`** — view (`security_invoker = true`) with last
  message and unread count for the inbox.

### Security model (why it is enforced in Postgres, not the UI)

- Every table has RLS enabled, and default `anon`/`authenticated` grants were
  revoked then re-granted **column by column**.
- Conversations and participants are **not directly insertable**. The only write
  path is `create_direct_conversation(uuid)`, a `SECURITY DEFINER` RPC that
  verifies the caller and the recipient.
- `is_conversation_participant(uuid)` is `SECURITY DEFINER` to avoid RLS
  recursion while always evaluating `auth.uid()`.
- Message insert requires `sender_id = auth.uid()`, `message_type = 'text'`, and
  membership. Message update is restricted to the sender and only for live
  messages; `sender_id`/`conversation_id` are not grantable.
- Read receipts use `mark_conversation_read(uuid)` (SECURITY INVOKER). It stamps
  `last_read_at` with the **database clock** and can only touch the caller's own
  participant row, so a skewed browser clock cannot leave messages unread.
- Profiles are readable by all signed-in users (needed for search and message
  authors), which is exactly why **email is not stored in `profiles`**. Email
  comes from the verified Auth claims.
- Avatars: bucket is **public-read**; insert/update/delete are restricted to
  `avatars/<auth.uid()>/…` and to image extensions. There is no SELECT policy, so
  clients cannot list the bucket.

### Triggers (the only automatic writers)

1. `on_auth_user_created` → `handle_new_user()`: creates the profile (with a
   collision-safe username) and default settings on signup.
2. `messages_touch_conversation` → bumps `conversations.updated_at` on insert so
   the inbox sorts by activity. Clients have no `UPDATE` grant on
   `conversations`, so they cannot forge ordering.

Realtime publication: `public.messages` and `public.conversation_participants`.
Typing indicators use ephemeral Broadcast on `typing:<conversationId>` and write
nothing to the database.

### Notifications and sound

`components/notifications/NotificationManager.tsx` is mounted in the root layout
for signed-in users. It opens **one** realtime subscription to `messages`
INSERTs; Postgres RLS scopes the stream to the caller's conversations, so no
conversation filter is needed in the browser.

- A new message from somebody else triggers a short generated chime
  (`lib/notifications/sound.ts`, Web Audio — no audio asset is shipped).
- If the `Enable browser notifications` preference is on **and** the browser
  permission was granted, a system notification is shown through the
  `Notification` API.
- Messages for the conversation that is currently open **and visible** are
  skipped, so reading a chat does not buzz for every incoming message.
- The AudioContext is unlocked on the first pointer/key interaction (browser
  autoplay policy). "Test sound" and "Test notification" in settings call the
  same paths directly.
- Delivery requires eyemessage to be open in a tab, including a background tab.
  There is no service worker or Web Push, so nothing arrives while the browser is
  fully closed. Tab-open notifications also depend on the browser's permission
  and on its background-tab throttling.

### Motion

`app/globals.css` defines short `fade-in`, `rise-in` (new messages) and
`typing-pulse` animations plus hover/active transitions. Everything is disabled
by the `prefers-reduced-motion: reduce` media query.

---

## 4. Testing

### 4.1 RLS suite (SQL, no keys required)

`supabase/tests/rls.sql` is a single transaction that creates three real auth
users (so the signup trigger runs), switches to the `authenticated` role with
simulated JWT claims, asserts allowed and denied operations, and rolls everything
back. Its fixture assertions are scoped to those three ids, so it also runs
against a project that already has real accounts. It ends with
`ALL RLS TESTS PASSED`.

Run it with any privileged SQL connection (Supabase SQL editor or MCP
`execute_sql`). Do not run only parts of it.

### 4.2 Live backend suite (requires the service-role key)

```bash
npm run verify
```

Creates three throwaway users, then exercises the real Data, Storage and
Realtime APIs: profile creation and RLS denials, settings updates and the missing
row self-heal path, duplicate-DM prevention, message send/edit/soft-delete, read
receipts, unread counts, realtime delivery, and avatar upload/read/delete
permissions (including the bucket's MIME and size limits). It deletes the users
afterwards.

Requires the **Email** provider to be enabled (fixtures sign in with a password)
even though the UI only offers Google.

### 4.3 Manual browser checks

1. `npm run dev`, open `http://localhost:3000` → redirected to `/login`.
2. Sign in with Google → triggers create your profile and settings.
3. Search another account by username, start a conversation, exchange messages in
   two browsers; edits and deletes propagate in realtime.
4. Settings: rename, change avatar, change theme and privacy toggles, save (the
   theme applies on refresh and survives a reload), sign out. Saving must not
   show a permission error.
5. In Settings, press **Test sound** once after any click, then **Test
   notification** and allow the browser prompt. Save with notifications enabled.
6. With a second account, send a message while the first tab is on another page
   (or in the background): the chime plays and a system notification appears.
   With the conversation itself open and visible, no notification fires.
7. Sign in as a second account and confirm the first account's conversation is
   invisible.

#### Verified in this phase

- `npm run build` and `npm run typecheck` pass.
- `supabase/tests/rls.sql` → `ALL RLS TESTS PASSED` (anon denial, cross-user
  isolation, constraints, RPC-only writes, storage policy logic, full-row
  settings update).
- `npm run verify` → **48/48 checks passed** against the real project (profiles,
  settings incl. self-heal insert, DM dedupe, messages, realtime, read receipts,
  avatar storage, anonymous denial). The suite cleans up its users,
  conversations and objects.
- Route gating checked with `curl`: `/`, `/settings`, `/c/:id` return `307` to
  `/login`; `/login` returns `200`; `/api/account/delete` returns `401` without a
  session; `/auth/callback` without a code redirects to `/login?error=missing_code`.
- A real Google sign-in was completed against the project, and the provider is
  enabled.
- **Still manual:** the two-account notification/sound test, because the browser
  notification prompt and background-tab behaviour cannot be driven headlessly.

---

## 5. Project layout

```
app/
  page.tsx                    inbox (server component)
  c/[id]/page.tsx             conversation (server shell + client ChatView)
  login/                      Google sign-in
  auth/callback/route.ts      PKCE code exchange
  settings/page.tsx           profile, avatar, preferences, delete account
  actions/auth.ts             sign-out server action
  api/account/delete/route.ts service-role account deletion
components/                   Avatar, NewConversation, ChatView, settings forms,
                              notifications/NotificationManager
lib/
  auth.ts                     getClaims()-based session helpers
  env.ts                      public env access
  data/                       server-side queries (profiles, conversations, messages, settings)
  notifications/sound.ts      Web Audio chime + autoplay unlock
  supabase/{client,server,admin}.ts
  validation.ts               shared validation + error messages
proxy.ts                      session refresh + route gating
supabase/migrations/          applied migrations
supabase/tests/rls.sql        RLS suite
scripts/verify-backend.mjs    live API suite
types/database.ts             generated types (matches remote schema)
```

---

## 6. Known limitations (Phase 1)

- Visual design is intentionally minimal; Phase 2 replaces it.
- Messages are text only. `message_attachments` and the `image`/`file` message
  types exist in the schema but have no upload or send path yet.
- Group conversations are representable (`type = 'group'`) but there is no
  creation RPC or UI for them.
- Read receipts update `last_read_at`, but there is no "seen" bubble UI yet.
- Presence, notifications and notification sound are stored as preferences.
  Notifications and sound are implemented for a tab that is open; there is no
  Web Push/service worker, so nothing arrives while the browser is closed.
- Notification sound needs one user interaction after page load (browser autoplay
  policy). If the AudioContext is still suspended, the chime is silently skipped.
- System notifications only fire for messages in other conversations or while the
  tab is hidden; the visible, open conversation is deliberately muted.
- Typing indicators use an unauthenticated Broadcast channel
  (`typing:<conversationId>`). It carries only a user id, never message content,
  and knowing a conversation UUID is required; it is best-effort and not stored.
- Realtime is at-most-once. The client fetches history on load, so a dropped
  event never leaves it permanently stale, but a live edit/delete can be missed
  during a connection drop until the next load.
- Deleting an account removes that user's profile, settings, memberships and sent
  messages. Shared conversations and other participants' messages remain (a
  direct thread with a deleted account shows without the other profile).
- Account deletion requires the service-role key on the server. On Cloudflare
  Workers, that key must be a server-side secret binding, never a public var.
- No rate limiting on message sends yet; add it before public launch.
- The advisor reports `WARN` for `SECURITY DEFINER` functions. Three are
  intentional: `create_direct_conversation` and `is_conversation_participant`
  (both granted to `authenticated` and always check `auth.uid()`), and the
  Supabase-default `public.rls_auto_enable()` platform helper, which is out of
  scope here. `handle_new_user` and the activity trigger are not executable by
  client roles.
- `service_role` has explicit DML grants (migration `20261201074706`) because
  this project's default ACL does not give it SELECT/DML. It bypasses RLS by
  design and its key must remain server-only.
