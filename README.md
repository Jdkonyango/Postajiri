# Tajiri POS

## Live preview

[Open Tajiri POS](https://tajirii-pos.netlify.app/). This Netlify preview currently serves the frontend only: Supabase environment variables are not configured, and the PHP API is not deployed there, so sign-in and POS data operations are unavailable. To enable Supabase sign-in on Netlify, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` under the site's environment variables and redeploy. This does not provide the missing PHP API; use the full-stack Railway setup below for POS data operations.

## Run locally

Requirements: Node.js/npm and PHP with the PDO SQLite extension.

```powershell
npm.cmd install
npm.cmd start
```

The register runs at `http://127.0.0.1:5173/`. The PHP API runs on port 8080 and stores its SQLite database at `api/data/tajiri.db`. Alternatively, start the services separately with `npm.cmd run api` and `npm.cmd run dev`.

Without Supabase environment variables, the app uses the local PHP/SQLite API and browser-local demo accounts. This is suitable for local testing only.

## Supabase authentication

Create a Supabase project, enable the Email provider, and add the app's local URL (`http://127.0.0.1:5173`) to the allowed redirect URLs. Copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, then restart the app. Never put a Supabase service-role key in the browser app or commit `.env.local`.

Email/password accounts and browser sessions use Supabase Auth. Products, workspaces, and sales remain in the local SQLite database. Accounts previously stored only in browser storage are not imported; create a Supabase account to sign in.

Project owners can create and manage manager and cashier sign-in accounts from **Employees**. This requires Supabase Auth, the `project_members` table from `supabase/schema.sql`, and the `manage-employees` Edge Function:

```powershell
supabase functions deploy manage-employees
```

The function verifies the signed-in project owner before using the server-side Supabase service role. Never place the service-role key in the frontend or commit it. New accounts receive an admin-set temporary password and must change it at first sign-in. Inactive accounts are banned from new sign-ins; an already-issued access token can remain valid until it expires. Deleting an account removes its project membership and only deletes the Auth user if no other project memberships remain. Local demo mode cannot provision employee sign-in accounts. The selected branch is the employee's default location; current project membership policies do not enforce branch-level access.

## Install on mobile or desktop

The app is installable as a Progressive Web App when served from `localhost` or a secure HTTPS URL. In a supported browser, use **Install app** (desktop/Android) or **Add to Home Screen** (iPhone/iPad Safari). The service worker caches the app shell only; POS API calls and sales data still require a network connection.

## Railway deployment setup

The repository includes a Docker image and Railway configuration for a full-stack demo deployment. Connect this repository to Railway and deploy using the included `railway.json`; this will create a separate deployment URL from the Netlify frontend preview above. Add a Railway volume mounted at `/var/www/html/api/data` so the SQLite database persists across restarts.

Set these service variables in Railway:

- `VITE_SUPABASE_URL`: `https://zuzzutfazlfzanrilixp.supabase.co`
- `VITE_SUPABASE_ANON_KEY`: the project's publishable/anon key from Supabase; never use the service-role key.

After Railway assigns an HTTPS domain, add that domain to Supabase Auth's site URL and allowed redirect URLs. Railway usage and persistent storage may incur charges; check its current pricing before deploying. These files prepare deployment but do not publish the app or provide a Railway URL.

**Demo-only warning:** the PHP API does not validate Supabase access tokens or staff permissions. A public deployment can expose POS data and allow unauthenticated changes. Do not use real customer, financial, or inventory data until server-side authentication and authorization are implemented.

## Selling modes

Choose a selling mode while creating an owner account, project, or branch. Managers can change the active branch's mode in **Settings → Manager / Admin** after entering a manager PIN.

- **Retail & Mini-Mart** and **Pharmacy & Hardware** use the searchable, stock-aware product catalog.
- **Restaurant & Cafe** labels the cart as a ticket and supports the existing hold/recall workflow. Kitchen printers, table management, and modifiers are not connected.
- **Weight & Wholesale** accepts decimal quantities and lets the cashier set a branch's default `kg` or `L` unit. Scale integration is not connected.
- **Custom Cart** supports ad-hoc items with a name, price, and tax rate. Items can optionally be saved to the shared catalog; custom sale lines do not deduct inventory.
- **Service & Bookings** is a profile selector only. Booking calendars and service scheduling are not implemented.

Modes and POS preferences are stored per branch. Tax rates and inclusive-pricing configuration are stored for the project, while settings APIs currently rely on project/branch request headers.

## Production limitations

This is a local POS prototype, not production-secure multi-tenant software. Supabase Auth handles email/password sign-in, but PIN approvals and lockouts remain browser-local, and the SQLite API does not yet validate Supabase access tokens or enforce staff membership/roles. Project and branch headers select data scope but are not an authorization boundary. Do not expose the API publicly or use it for real financial or compliance records until server-side token validation, authorization, audit controls, backups, and compliance integrations are implemented.

M-Pesa/card providers, KRA eTIMS, printer/drawer/scale bridges, offline sync, transfers, and Z-reports are not integrated.
