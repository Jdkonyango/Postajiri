# Tajiri POS

## Run locally

Requirements: Node.js/npm and PHP with the PDO SQLite extension.

```powershell
npm.cmd install
npm.cmd start
```

The register runs at `http://127.0.0.1:5173/`. The PHP API runs on port 8080 and stores its SQLite database at `api/data/tajiri.db`. Alternatively, start the services separately with `npm.cmd run api` and `npm.cmd run dev`.

## Supabase authentication

Create a Supabase project, enable the Email provider, and add the app's local URL (`http://127.0.0.1:5173`) to the allowed redirect URLs. Copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, then restart the app. Never put a Supabase service-role key in the browser app or commit `.env.local`.

Email/password accounts and browser sessions use Supabase Auth. Products, workspaces, and sales remain in the local SQLite database. Accounts previously stored only in browser storage are not imported; create a Supabase account to sign in.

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
