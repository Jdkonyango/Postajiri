# Tajiri POS

## Live preview

[Open Tajiri POS](https://jdkonyango.github.io/Postajiri/). This static site uses Supabase for authentication and POS data. The local PHP/SQLite fallback is not hosted there.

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

Email/password accounts and browser sessions use Supabase Auth. When Supabase is configured, projects, branches, products, inventory, and sales use the Supabase database and its row-level security policies. Without Supabase configuration, the app falls back to local PHP/SQLite and browser-local demo accounts; that mode is for local testing only. Accounts previously stored only in browser storage are not imported; create a Supabase account to sign in.

On a trusted device, an account with a saved register PIN can unlock its persisted Supabase session with that PIN on return. The first sign-in on each device still requires the account email and password, then asks the user to create a device-local PIN. A rejected PIN keeps the register locked and requires account-password verification. PINs are not a replacement for Supabase authentication and do not work as a global credential.

Project owners can create and manage manager and cashier sign-in accounts from **Employees**. This requires Supabase Auth, the `project_members` table from `supabase/schema.sql`, and the `manage-employees` Edge Function:

```powershell
supabase functions deploy manage-employees
```

The function verifies the signed-in project owner before using the server-side Supabase service role. Never place the service-role key in the frontend or commit it. New accounts receive an admin-set temporary password and must change it at first sign-in. Inactive accounts are banned from new sign-ins; an already-issued access token can remain valid until it expires. Deleting an account removes its project membership and only deletes the Auth user if no other project memberships remain. Local demo mode cannot provision employee sign-in accounts. The selected branch is the employee's default location; current project membership policies do not enforce branch-level access.

## Profit and loss

The **Finance → Profit & Loss Account** report shows completed sales, cost of goods sold, gross profit, operating expenses, net profit/loss, and VAT collected for a selected date range and branch. Sales that are still queued offline are excluded. Net sales exclude VAT, including for tax-inclusive sales. Owners and managers can record expenses and export the report as CSV.

For an existing Supabase project, apply [`supabase/migrations/20261231_operating_expenses.sql`](./supabase/migrations/20261231_operating_expenses.sql) in the Supabase SQL Editor before using the expense controls. It is applied to the connected production project; apply it to other environments as needed. New projects can use the full [`supabase/schema.sql`](./supabase/schema.sql) instead. Expense access is limited by database policies to project owners and managers. The local PHP/SQLite fallback is only for local testing and does not enforce account roles.

## Oracle Cloud VM hosting

The Oracle deployment serves the built frontend through Nginx and Caddy HTTPS. The app talks directly to Supabase for authentication and POS data. The PHP/SQLite API is not included in this image, so it cannot be exposed accidentally.

Create an Ubuntu VM with an Always Free-eligible shape in your tenancy and region. Attach a public IP, add your SSH public key (keep the private key on your computer), and allow inbound TCP ports 22, 80, and 443 in the VM's network security rules. Free-shape availability and quotas vary by region.

On the VM, install Docker Engine with the Compose plugin, clone this repository, copy `.env.oracle.example` to `.env`, set `SITE_DOMAIN` to a hostname pointing at the VM (for example, `<public-ip>.nip.io`), and set `VITE_SUPABASE_ANON_KEY` to the project's publishable/anon key. Never use the service-role key. Allow inbound TCP ports 80 and 443 in the VM firewall. Then run:

```sh
docker compose -f compose.oracle.yaml up -d --build
```

Caddy obtains and renews the HTTPS certificate automatically. Add the final HTTPS hostname to Supabase Auth's Site URL and Redirect URLs. The Supabase publishable key is browser-visible by design; access control must remain in Auth and database policies.

## Install on mobile or desktop

The app is installable as a Progressive Web App when served from `localhost` or a secure HTTPS URL. On first open, use **Install app** when offered, or use the browser menu's **Install app** / **Add to Home Screen** option (Safari on iPhone/iPad: **Share → Add to Home Screen**).

Onboarding asks ten register-basics questions before showing sign-in or the POS. A score of 80% unlocks the app on that browser; **Help & About → Reset onboarding quiz** restarts it for testing. The completion flag is stored in browser `localStorage` and can be cleared by the user, so this onboarding gate is not an authentication or security control.

After the first successful online sign-in, the app caches that user's workspaces, branch catalog, and sales on that device. The register can save sales locally when offline and sync them when the connection returns. The server remains authoritative for stock and sale numbers; a sale rejected during sync stays visible under **Orders → Offline sales queue** for review and retry. Offline receipts are device-local and are not confirmed by the server until sync succeeds. Keep the device secure and reconnect regularly; offline mode does not support shared, cross-device data updates.

Open **Help & About** in the POS navigation for checkout, inventory, security, and offline guidance. Use **Check for updates** there to refresh the app shell when a new version is available. The About panel credits business owner **Dan Onyango**.

## Google Play Store

Tajiri POS is a PWA; Google Play distributes it in an Android Trusted Web Activity (TWA) wrapper. The approved application ID is `com.danonyango.tajiripos`. PWABuilder generated a signed APK and App Bundle from the Vercel site. Keep its keystore and signing details backed up securely outside the repository; losing them can block future updates.

The generated upload-key fingerprint is in [`public/.well-known/assetlinks.json`](./public/.well-known/assetlinks.json), and Vercel serves that file. After enabling Play App Signing, add the Play Console **app signing** certificate's SHA-256 fingerprint to this file as well and redeploy; the Play-installed app uses that certificate. Create and verify a Play Console developer account, complete the store listing and privacy/data safety forms, and satisfy the account's testing requirements before submitting a release.

## Legacy full-stack demo

The repository retains a Docker/Railway setup that includes the local PHP/SQLite API. That API does not validate Supabase access tokens or staff permissions and must not be exposed publicly or used with real customer, financial, or inventory data. Use the Oracle static deployment above for public hosting; it omits the PHP API and uses Supabase Auth and row-level security.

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

M-Pesa/card providers, KRA eTIMS, printer/drawer/scale bridges, inventory transfers, and Z-reports are not integrated. Offline sales use browser storage and server-side validation on sync; they do not reserve inventory while disconnected.
