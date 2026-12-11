# dingzi — Complete Platform User Guide

**dingzi** is a contactless hospitality operating platform for cafés, specialty beverage bars, and restaurants. It unifies bilingual (English & Arabic `RTL`) digital menus, lock-screen virtual pagers, counter POS, dine-in table reservations, walk-in waitlists, curbside pickup bays, kitchen prep stations, QR/NFC smart coasters, and multi-branch management on a split-origin cloud architecture.

---

## 1. Platform Surfaces & URL Directory

dingzi separates public guest traffic from authenticated staff operations across two isolated origins:

| Surface | Live Production Origin | Purpose |
|---|---|---|
| **Guest Storefront & Pagers** | https://dingzi-menu.amaanmalik12.workers.dev | Public menus, ordering, virtual pagers, waitlists, table bookings, curbside check-in, and partner applications. Staff login and mutations are blocked on this origin. |
| **Staff & Admin Portal** | https://dingzi-staff.amaanmalik12.workers.dev | Authenticated operations consoles for Super Admins, Tenant Owners, Branch Managers, Hosts/Cashiers, and Barista/Kitchen Prep teams. |

### Public Guest URLs (`dingzi-menu`)

| Route Pattern | Description |
|---|---|
| `/` | Bilingual Venue Directory with search, capability filters (`Order Ahead`, `Book Table`, `Curbside`, `Walk-In Waitlist`), QR/NFC scanner, and Pager lookup. |
| `/v/:slug` | Branded short URL for any venue (e.g. `/v/urban-cafe`, `/v/urban-west-bay`, `/v/qstrawberry`, `/v/saffron-majlis`). Supports optional `?table=T-01`, `?bay=<bayId>`, or `?action=reserve\|waitlist\|pager\|curbside\|delivery`. |
| `/menu/:restaurantId` | Direct venue menu route by permanent UUID. |
| `/pager/:trackingToken` | Private real-time Virtual Pager pass with lock-screen Web Push, audio keep-alive ringer, item prep progress, curbside bay check-in, receipt view, and post-pickup rating. |
| `/waitlist/:trackingToken` | Live walk-in waitlist queue pass showing parties ahead, `Table Ready!` ringing, `On My Way` ack, and spot release. |
| `/booking/:trackingToken` | Table reservation pass with `.ics` calendar export, Google Maps directions, share link, and cancellation. |
| `/table/:tableQrToken` | Dine-in table QR landing link—opens the venue menu bound to that table with a live running tab & 1-tap Table Service Bell. |
| `/bay/:bayQrToken` | Curbside pickup bay bollard QR link—auto-selects that parking bay for car-side ordering or arrival check-in. |
| `/tag/:smartTagToken` | Permanent QR / NFC Smart Tag endpoint (Table sticker, Bay plaque, or Reusable Pager Coaster that dynamically routes to the currently bound guest order). |
| `/screen/:slugOrId` | Customer-facing Counter Clear QR Display screen (displays the latest issued counter pager QR for instant guest phone scanning). |
| `/apply` | Public turnkey partner onboarding application form for prospective cafés & restaurants. |

### Staff & Operations URLs (`dingzi-staff`)

| Route | Allowed Roles | Description |
|---|---|---|
| `/login` | Public (Staff Origin) | Sign in with **Work Email + Password** or **Venue Slug + 6-Digit Station PIN**. |
| `/admin/portfolio` | Super Admin, Tenant Owner (multi-branch) | Cross-branch portfolio KPIs, side-by-side branch revenue/SLA table, and instant branch switching. |
| `/admin` | Super Admin, Tenant Owner, Branch Manager | Branch Overview: 6 live operational KPI cards, Day-1 Go-Live Launchpad, arrived curbside feed, active tickets, host stand schedule, and module directory. |
| `/admin/front-desk` | Manager, Host/Cashier | Unified reception & cashier console: 1-tap counter pager issue, Ready-on-Counter handoff, Unpaid Bills settlement, and Walk-In Waitlist / Bookings. |
| `/admin/orders` | All Staff (view); Cashier/Manager (settle/edit/refund) | Counter POS orders, **Tender-Aware Settlement** (`Cash`, `Card POS`, `Bank Transfer`, **Split Bill**, **Tips**), **Edit Open Items**, **Move Table Tab**, live gateway refunds, Promo Codes, and **Shift Z-Report + Accounting CSV** (`/api/hospitality/z-report.csv`). |
| `/admin/tables` | Manager, Host/Cashier | Dining zones, combinable tables, table QR generation, conflict-free reservation calendar with cancellation cutoff & deposit auto-refund, and live walk-in waitlist paging. |
| `/admin/drive-thru` | Manager, Host/Cashier, Prep Barista | Curbside & drive-thru bay manager and live arrived-vehicle runner dispatch board. |
| `/admin/station` | All Staff (primary home for Prep Barista) | Midnight Indigo KDS: **Multi-Station Filter Tabs** (`Bar / Drinks`, `Hot Kitchen`, `Bakery & Sweets`), **1-Tap Busy Pause** (15/30/60m), **Clear Overdue**, per-item checkboxes, `Ding Ready!`, 30s `Undo Bump`, `86'd` + daily batch stock, and **Local Thermal Printer Bridge**. |
| `/admin/pagers` | Manager, Prep Barista | Full Virtual Pager queue controls: Auto Pager & POS Receipt Pager issuers, Counter Kiosk mode, channel filters, item progress bars, and recall history. |
| `/admin/counter-display` | Manager, Host/Cashier | Full-screen customer-facing Counter QR Display for counter iPads/monitors. |
| `/admin/menu` | Manager, Tenant Owner, Super Admin | Menu Items studio: bilingual names/descriptions, photos, multi-size price variants, modifier groups, allergens, prep SLA, **Bulk CSV Import/Export**, and Promo Codes. |
| `/admin/categories` | Manager, Tenant Owner, Super Admin | Category ordering, visibility toggles, menu groups (`Food`, `Snacks`, `Drinks`, `Sweets`), and daypart serving windows (e.g. Breakfast/Dinner hours). |
| `/admin/library` | Manager, Tenant Owner, Super Admin | Shared Global Menu Library to publish and drag-copy dishes/photos across branches independently. |
| `/admin/qr-code` | Manager, Tenant Owner, Super Admin | Permanent Venue QR Studio, NTAG213/215/216 NFC sticker encoder, reusable pager coaster pool, and scan/tap analytics. |
| `/admin/restaurant` | Manager, Tenant Owner, Super Admin | Venue profile, `/v/:slug`, custom domain setup, operating hours, brand accent/theme, cover media, tax/service charge rules, and 80mm receipt branding. |
| `/admin/team` | Manager, Tenant Owner, Super Admin | Staff roster, role assignments (`Branch Manager`, `Host/Cashier`, `Barista/Prep`), capability toggles, and 6-digit Station PIN provisioning/rotation. |
| `/admin/delivery` | Manager, Tenant Owner, Super Admin | Ordering Mode selector (`Mode A` / `Mode B` / `Mode C`), live SkipCash v1 / Sadad gateway keys, **Operating Hours Guard**, **Mode B Anti-Spam Order PIN**, **Reservation Cutoff & Deposit Auto-Refund**, **Tips**, **Scheduled Pre-Orders**, **Loyalty Stamps**, **Two-Way Inbound & Outbound POS Sync**, and Talabat/Snoonu/Keeta links. |
| `/admin/analytics` | Manager, Tenant Owner, Super Admin | Prep-time SLA compliance, hourly peak demand, revenue by channel, QR/NFC telemetry, and delivery partner click attribution. |
| `/admin/mobile-app` | Manager, Tenant Owner, Super Admin | VAPID Web Push, **FCM HTTP v1**, **Apple APNs ES256**, and **WhatsApp Cloud / Twilio SMS** live transport status diagnostics. |
| `/admin/settings` | Manager, Tenant Owner, Super Admin | Password rotation, **Authenticator 2FA (TOTP)** QR setup, and portable full-branch JSON backup export. |
| `/super-admin` | Super Admin | Platform network dashboard: onboard venues, approve `/apply` partner applications, manage multi-branch Tenant Brand Groups, pause/reactivate/offboard venues, and SaaS billing/invoicing. |
| `/super-admin/restaurants/new` | Super Admin | Turnkey venue onboarding wizard (with starter bilingual menu templates). |
| `/super-admin/accounts` | Super Admin | Platform user management, tenant branch quotas, freeze/unfreeze, and role audit. |
| `/super-admin/settings` | Super Admin | Platform CMS controlling bilingual public directory headlines, login copy, and provisioning defaults. |
| `/super-admin/access-history` | Super Admin | Immutable audit log of super-admin workspace access and management actions. |

---

## 2. Role-Based Access & Sign-In Methods

dingzi supports two sign-in flows on `/login`:

1. **Work Email & Password (+ Optional 2FA & Self-Service Reset)** — Used by Super Admins, Tenant Owners, Branch Managers, and office staff. Supports **TOTP 2FA** (Google Authenticator / 1Password / Authy configured in `/admin/settings`) and self-service **Forgot Password** reset links.
2. **Station PIN (6 Digits)** — Built for shared reception, cashier, and kitchen tablets. Enter the **Venue Slug** (e.g. `urban-cafe`) once (remembered on that tablet) and tap the 6-digit staff PIN on the touch keypad to clock straight into that role's home screen.
3. **Bilingual Staff Portal (English & Arabic RTL)** — Tap **`عربي` / `EN`** in the staff header bar at any time to mirror the sidebar and operations navigation into Arabic (`dir="rtl"`).

### Role Matrix

| Role | Default Landing Page | Key Capabilities |
|---|---|---|
| **Super Admin** | `/super-admin` | Full platform governance, partner onboarding, tenant groups, SaaS billing, CMS, audit logs, and impersonation into any branch workspace. |
| **Tenant Owner** | `/admin/portfolio` (multi-branch) or `/admin` | Full control across all branches in their Tenant Group, inline header branch switcher, portfolio SLA/revenue comparison, and staff/PIN management. |
| **Branch Manager** | `/admin` | Full control over their assigned branch: menu, categories, pricing, QR/NFC, payments, webhooks, analytics, team PINs, and live operations. |
| **Host / Cashier** | `/admin/front-desk` | Issue counter pagers, ring/complete pickups, settle Pay-at-Venue bills, create counter POS orders, manage waitlist & bookings (can be scoped to Cashier-only or Host-only via capability toggles). |
| **Barista / Kitchen Prep** | `/admin/station` | Dedicated Midnight Indigo KDS board, per-item prep ticking, `Ding Ready!` guest buzzing, 30s Undo Bump, curbside runner dispatch, `86'd` stock snooze, and silent thermal printing. |

---

## 3. Guest Experience Guide

### Browsing & Bilingual RTL Switching
- Scan any venue QR code or visit `/v/:slug`.
- Tap the top-right **`العربية` / `English`** pill at any time to switch between English (`LTR`) and Arabic (`RTL`) with automatic layout mirroring, localized item names/descriptions, and localized currency formatting.
- Use the **Search** icon, **Filters** sheet (`All`, `Today's specials`, `Saved`, menu groups), or sticky category pills to jump straight to any section.

### Ordering Modes (Per Venue)
- **Mode A — Browse & Virtual Pager (`browse_and_pager`):** Guests browse the digital menu and receive a Virtual Pager from the counter after ordering in person.
- **Mode B — Order Now, Pay at Venue (`cart_pay_at_venue`):** Guests add items (via the quick `+` corner button or item customization modal for size variants, required/optional modifiers, and kitchen notes), apply promo codes, choose their pickup channel (`Counter Pickup`, `Dine-In Table`, `Curbside Bay`, `Drive-Thru`), submit the order, and pay cash/card at the counter or table.
- **Mode C — Full Online Checkout (`full_online_checkout`):** Guests complete checkout online via SkipCash or Sadad (with sandbox confirmation in test mode or hosted gateway redirect in live mode) and receive an instant live Virtual Pager upon payment.

### Using the Lock-Screen Virtual Pager (`/pager/:token`)
1. When an order is placed or a counter pager QR/NFC coaster is scanned, the guest's private pass opens immediately with their ticket code (e.g. `A-014`).
2. On the guest's first tap (or via **Arm Lock-Screen Ringing & Push**), dingzi enables both Web Push notifications and lock-screen audio keep-alive so the phone rings and vibrates even if locked or backgrounded.
3. Live status updates stream in under 250 ms via WebSockets (`Waiting in Queue` → `Preparing Now` → `Ready for Pickup!`), showing per-item prep progress (`2/3 prepared`).
4. When the barista taps **`Ding Ready!`**, the guest's phone flashes Volt Lime (`#C8FF42`), chimes, and vibrates until the guest taps **`Stop Ringing · On My Way`**, which notifies the counter staff immediately.
5. For **Curbside** orders, guests tap **`5 Mins Away`** or **`I'm Here — Check In`** with their parking bay, vehicle color, type, and license plate to alert runners instantly.
6. After pickup, guests can view their branded digital receipt, track **Loyalty Stamp Card** progress (when enabled by the venue), and leave a star rating (high ratings surface the venue's Google Maps review link).
7. **iPhone Safari Backup:** Guests on non-installed iPhone Safari can save their mobile number right on `/pager/:token` for automatic **WhatsApp Cloud / Twilio SMS** Ready alerts.

### Dine-In Table Companion, Waitlist & Bookings
- **Table QR (`/table/:token`):** Displays a live table companion banner with 1-tap service requests (**Call Waiter**, **Request Bill**, **Water / Napkins**) that alert Front Desk & KDS in real time, and lets guests add rounds to their table tab.
- **Book Table:** Pick date, party size, optional dining zone, and conflict-free time slot; receive a `/booking/:token` pass with `.ics` calendar export and directions.
- **Walk-In Waitlist:** Join the live host queue and receive a `/waitlist/:token` pass that rings when a table is ready.

---

## 4. Front Desk (Host & Cashier) Daily Workflow

1. **Clock In:** Open `/login` → select **Station PIN** → enter venue slug + 6-digit PIN → lands directly on `/admin/front-desk`.
2. **Issue a Counter Pager (POS-Free or Cash Counter):**
   - Enter an optional guest name or receipt `#`, leave Method as `Phone QR Scan` (or pick an idle NFC coaster from the dropdown), and tap **`Give Pager`**.
   - Show the guest the popup QR code—or keep **`Customer QR Screen`** (`/admin/counter-display`) open on a customer-facing tablet so the newest pager QR appears automatically.
3. **Hand Off Ready Orders:**
   - Orders buzzed ready by the kitchen move to **`Ready on Counter`** in high-contrast Midnight Indigo + Volt Lime.
   - Tap **`Ring Again`** if the guest hasn't arrived yet, or **`Picked Up`** once handed over (automatically releases any bound NFC coaster back to the idle pool).
4. **Settle Unpaid Bills, Edit Open Orders, Move Tabs & Ring Walk-In Orders:**
   - Switch to **`Unpaid Bills`** on Front Desk (or open **`Counter Orders`** at `/admin/orders`), click **`Settle`**, and select the tender (`Cash Drawer`, `Card Terminal`, `Bank Transfer`, or **`Split Bill`** with optional tip) so the end-of-day Shift Z-Report balances to the penny.
   - Need to adjust an open unpaid order? Click **`Edit Items`** to change quantities, void a line, or add a dish before payment, or **`Move Table`** to transfer a dine-in tab to a new table.
   - Use **`Refund`** for partial or full audited refunds (automatically calls SkipCash live refund API when configured, or requires explicit merchant-portal confirmation), and **`Shift Z-Report -> Z-Report CSV`** at shift close for a UTF-8 accounting spreadsheet with full Cash/Card/Online tender breakdown.
   - Use **`Pause Orders`** (`15m` / `30m` / `60m` / `Until Resumed`) in the Front Desk or Prep Station header whenever the bar hits capacity.
5. **Manage Walk-Ins & Reservations:**
   - Switch to **`Waitlist & Bookings`** on Front Desk (or open `/admin/tables`) to add walk-in parties, tap **`Notify Ready`** to ring their phone, or mark reservations **`Seated`** / **`Completed`**.
   - Whenever a curbside car checks in outside, a high-contrast **`Cars Outside`** bar appears at the top of Front Desk with a 1-tap **`Dispatch Cars`** shortcut.

---

## 5. Barista & Kitchen Prep Station Workflow (`/admin/station`)

The Prep Station uses a dedicated low-glare **Midnight Indigo (`#17132E`)** dark theme designed for high-velocity espresso bars and kitchens:

1. **Live Ticket Stream & Chime:** New counter, dine-in, online, and curbside tickets appear instantly with an arrival chime (toggleable via **`Chime On / Muted`**).
2. **Per-Item Prep Checklist:** Tap each drink or dish line inside a ticket card to mark it prepared (`1/2 prepped`). Ticking the first item automatically transitions the ticket from `WAITING` to `PREPARING`.
3. **Buzz Guest Ready:** Tap **`Ding Ready!`** (Volt Lime button) to trigger an immediate lock-screen ring on the guest's phone and move the ticket to the **`Ready on Pass`** strip below.
4. **30-Second Undo Bump:** Accidentally bumped a ticket? Tap **`Undo Bump (A-001)`** in the header within 30 seconds to recall it cleanly back into the active queue (and re-bind its NFC coaster if applicable).
5. **Curbside Runner Dispatch:** Arrived cars appear in the top **`Curbside Runner Dispatch`** strip with bay code, vehicle color/type, and plate number for 1-tap **`Buzz Ready`** or **`Delivered`**.
6. **1-Tap `86'd` Stock Snooze & Daily Batch Counters:** Search any dish in the **`1-Tap Stock Snooze`** panel to toggle sold-out or set an exact daily batch count (e.g., `12` croissants)—auto-86's when the last unit sells.
7. **Offline-First Resilience:** If counter Wi-Fi drops briefly, KDS ticket bumps, item prep checkmarks, and 86'd stock toggles queue locally in IndexedDB and show a live **`Sync N queued`** pill in the header—replaying FIFO automatically the moment internet returns.
8. **Silent Thermal Printer Bridge:**
   - Click **`Printer Bridge`** to configure **WebSerial USB ESC/POS** (Desktop Chrome/Edge USB), **Local LAN Print Bridge** (`node scripts/dingzi-print-bridge.mjs --printer 192.168.1.50:9100 --port 9191`, pointed to `http://127.0.0.1:9191/print` to bypass HTTPS Mixed Content & CORS blocks cleanly), or **Browser Print Slip** fallback.
   - Supports bilingual English + Arabic thermal chits and cross-tab print deduplication (`localStorage` + `BroadcastChannel`). Toggle **`Auto-Print On`** to print every new incoming ticket automatically.

---

## 6. Branch Manager & Tenant Owner Guide

### Day-1 Go-Live Launchpad (`/admin`)
Every new branch starts with an interactive 4-step Launchpad on `/admin`:
1. **Brand, Logo & Receipt** (`/admin/restaurant`) — Upload venue logo/cover media, set operating hours, pick brand colors, configure VAT/service charges, and customize 80mm receipt header/footer.
2. **Digital Menu** (`/admin/menu`) — Seed a bilingual starter menu in 1 click, add dishes manually, or bulk-import via CSV.
3. **Tablets & Counter Screen** — Print the 1-page **Welcome Setup & Station PIN Sheet** for staff tablets and open the Customer Clear QR Screen.
4. **Test Lock-Screen Ring** — Issue dry-run ticket `TEST-01`, scan it on your own phone, and click **`Ring My Phone Now`** to confirm audio & push work live. Once setup reaches `100%`, the Launchpad collapses into a single-row expandable bar.

### Menu Studio, Bulk CSV & Promo Codes (`/admin/menu`)
- **Live Menu Showcase, Cover Video/Thumbnail & Custom Background (`/admin/menu-studio`):** Choose how guests browse your live menu (**Card Grid**, **Classic List**, **Thumbnail Rows**, **Bento Grid**, **Open Menu Book** with chapter page flips, or **Magazine Showcase**), let guests toggle preview styles and **Animated Preview** right on the page, display your cover as **Full Hero Video/Image** (with optional poster thumbnail), **Compact Thumbnail Banner**, or **Minimal Header**, and upload a bespoke menu page background image with contrast scrim.
- **Commercial Digital TV Menu Board & Live Counter Call System (`/tv/:slug` & `/admin/menu-studio`):** Open `https://dingzi-menu.amaanmalik12.workers.dev/tv/<your-slug>` on any TV, portrait vertical totem, ultrawide bar monitor, or counter tablet.
  - **6 Display Modes:** **N Items per Screen** (`2`, `3`, `4`, `5`, `6`, `8`, or `10` dishes per screen), **Screen by Category**, **Full Menu (Single Screen)**, **Combos & Today's Special**, **Promo Video / Cover Takeover** (looping MP4 or banner image), and **Custom Slide Playlist Builder** (mix any slides in any order with per-slide templates and durations).
  - **6 Commercial Visual Templates:** **Split Brand Sidebar + Photo Grid** (with Small/Large variant pricing), **Vertical Showcase Strips** (2–5 high-contrast alternating brand & cream strips), **Numbered QSR Meal Cards** (left hero + numbered `1–6` cards), **Full-Bleed Dish Photo Grid**, **Chalkboard All-Items Board**, and **Classic Category Columns**.
  - **Animations, Smart TV Remote & Multi-TV Walls:** Choose `Staggered Cards`, `Ken Burns Zoom`, `Smooth Slide`, `Crossfade`, or `Static`, jump straight into 6 **1-Click Commercial TV Presets**, monitor slide rotation via the live bottom progress bar, control TV boards via remote/keyboard (`Left`/`Right` arrows, `Space` pause, `F` fullscreen, `M` chime), split wide walls via `?board=1&of=3`, and preview live across 16:9, 9:16, 21:9, 4:3, and Mobile right inside `/admin/menu-studio`.
  - **Live TV Counter Call & Custom Message Broadcast:** Tapping **`Buzz Ready`** / **`Re-buzz`** in Pagers or KDS automatically displays a big animated **Now Serving** callout banner on every connected branch TV and updates the persistent **Ready Now** pickup queue bar. Staff can also tap **`Call on TV`** on any ready ticket or **`TV Message` / `TV Announcement`** in Pagers, Front Desk, or TV Studio to push custom bilingual messages (timed or pinned) straight onto all connected TVs in real time.
- **Multi-Size Print Menu Builder (`/admin/menu-studio`):** Start from 1-click presets (**A5 Café Booklet**, **A4 Single Sheet**, **DL Table Tent**, **A3 Counter Poster**, **Square 210×210**) or any custom `mm × mm` size (Portrait/Landscape) in **Single-Page** or **Multi-Page Booklet** mode. Choose from 3 inner item layouts (**Editorial Dotted Leaders**, **Modern Soft Dish Cards**, **Specialty Minimal Grid**), embedded bilingual typography (`Playfair Display`, `Plus Jakarta Sans`, `IBM Plex Sans Arabic`), discount strikethroughs & special badges, optional **Print-Shop Cutting Crop Marks**, branded **Cover Page** with auto-contrast ink, **Page-by-Page Preview** (`Cover`, `Menu 1`, `Back Cover`), and 1-click **Print / Save as PDF** or **Download HTML**.
- **Create / Edit Items & KDS Routing:** Configure EN/AR names and descriptions, photos (uploaded with multi-preset WebP compression—`512px` logos, `1200px` menu items, `1600px` covers—1-year edge caching, ETag `304`, and per-branch storage quotas visible in `/admin/settings`), prep SLA minutes, single or multi-size variant pricing, customizable modifier groups, dietary tags, allergens, daily specials, and per-item delivery app links. In **`Categories`** (`/admin/categories`), map each category directly to a **KDS Kitchen / Bar Prep Station** (`Bar / Drinks`, `Hot Kitchen`, `Bakery & Sweets`, `Cold Bar`, or custom).
- **Split Bill by Item & GCC/ZATCA Tax QR:** From `/admin/orders`, click **`Split Bill`** on any order to assign individual items (and split multi-quantity lines) across Guest 1–8 seats with exact cent-accurate VAT/service/discount proration, print separate 80mm seat slips, and record split settlement. Adding your CR/VAT number in `/admin/restaurant` automatically prints a compliant **GCC / ZATCA Phase-1 TLV QR** on digital and thermal receipts.
- **Bulk CSV Import / Export:** Click **`CSV Import / Export`** to download a template or export your current catalog, edit in Excel/Sheets, and re-import idempotently (creates new categories/items and updates prices without duplicating existing dishes).
- **Promo Codes:** Click **`Promo Codes`** to create percentage or fixed-amount discount codes with minimum subtotal, max discount cap, expiration date, and atomic max-usage limits.
- **Global Menu Library (`Library` menu → `Open Global Library` / `Save Menu to Library`):** Reuse dishes and photos across multiple branches while keeping every branch's copy independent.

### QR Codes, NFC Smart Tags & Reusable Coasters (`/admin/qr-code`)
- **Permanent Venue QR:** Download print-ready QR artwork for storefronts, table tents, and flyers (never breaks even if you rename your café).
- **NFC Tag Encoding:** On Android Chrome, tap **`Encode NFC`** to write permanent `/tag/:token` NDEF URLs directly onto NTAG213/215/216 stickers and coasters.
- **Reusable Pager Coasters:** Create a pool (`COASTER-01`…`COASTER-20`). When bound to a guest ticket at checkout, tapping that physical coaster opens that guest's live pager—and resets cleanly to idle once picked up.

### Team Accounts & 6-Digit Station PINs (`/admin/team`)
- Add Barista, Host, Cashier, or Manager accounts, fine-tune capability toggles (`canIssuePagers`, `canSettlePos`, `canManageTables`), and issue or rotate unique 6-digit Station PINs per branch.

### Commerce, Gateways, Custom Domains & POS Webhooks
- **Ordering Modes & Payments (`/admin/delivery`):** Switch between Mode A/B/C, store encrypted SkipCash/Sadad gateway credentials, set table reservation deposit rules, and manage Talabat/Snoonu/Keeta storefronts.
- **POS Auto-Sync Webhook (`/admin/delivery`):** Enable HMAC-SHA256 signed webhooks so external POS systems (Foodics, Lightspeed, Square, custom POS) automatically push paid receipts into dingzi's KDS & Virtual Pager queue with idempotent replay protection.
- **Custom White-Label Domain (`/admin/restaurant`):** Point your own domain (e.g. `menu.yourcafe.com`) via DNS CNAME and verify it directly in Venue Profile so guests load your menu directly on your own hostname.

---

## 7. Platform Super-Admin Guide (`/super-admin`)

1. **Partner Onboarding Inbox:** Review incoming `/apply` partner applications, click **`Review & Launch`** to pre-fill the turnkey onboarding wizard (`/super-admin/restaurants/new`), pick a starter bilingual menu concept, and provision the venue + owner account atomically.
2. **Multi-Branch Tenant Brand Groups:** Create hospitality groups, link multiple branches under one Tenant Owner, and enforce per-tenant branch quotas in **`Accounts & PINs`** (`/super-admin/accounts`).
3. **SaaS Subscription Billing, Storage Engine & Automated Backups:** Assign plan tiers (`Starter`, `Growth`, `Scale`), click **`Run Recurring Cycle`** to auto-generate due renewal invoices, email QAR tax invoices, and flag past-due accounts after the configured grace period. Monitor the live **Object Storage Engine** card (active Cloudflare R2 zero-egress or Supabase Storage driver, total MB, branch quota MB, and reclaimable orphans) and click **`Prune Orphan Media`** to clean unreferenced objects. Automated daily compressed PostgreSQL backups run via `.github/workflows/daily-backup.yml` (configure `DATABASE_URL` and optional `BACKUP_GPG_PASSPHRASE` in GitHub Actions secrets).
4. **Platform CMS (`/super-admin/settings`):** Edit bilingual directory headlines, pager lookup copy, login screen text, and default provisioning toggles without a code deploy.
5. **Safe Lifecycle & Offboarding:** Pause a seasonal venue cleanly (hides public menu, closes active tickets, preserves all data), reactivate in 1 click, export a secret-free JSON handover archive, or permanently decommission with exact-name confirmation. Every super-admin action is recorded in **`Audit Log`** (`/super-admin/access-history`).

---

## 8. Troubleshooting & Daily Quick Checks

- **Guest phone didn't chime when locked?** Ask the guest to tap **Enable Lock-Screen Ring & Push** (or **Test Ring**) once on `/pager/:token` or `/waitlist/:token`. The DOM-attached single-track audio sprite keeps iOS `AVAudioSession` active even while locked (and bypasses the iPhone hardware Silent switch when media volume is turned up) while arming RFC 8291 VAPID Web Push on Android (Chrome, Samsung Internet, Huawei, Firefox, Opera) and iPhone 16.4+ Home-Screen PWAs. For closed-tab iPhone Safari fallback, guests can tap **Share -> Add to Home Screen** or add their WhatsApp/SMS number right on the pass.
- **Switch between Light & Dark Staff Theme:** Tap the Moon/Sun icon in the top-right header bar. Light mode is optimized for bright daytime counters; Dark mode matches the low-glare Midnight Indigo Prep Station.
- **Multi-branch owner viewing the wrong branch?** Use the branch dropdown directly in the top-left header bar to switch workspaces instantly—all dashboards, queues, menus, and analytics scope automatically to the selected branch.
- **USB thermal printer disconnected?** Open `/admin/station` → **`Printer Bridge`** → click **`Reconnect USB Serial`**. Until reconnected, printing safely falls back to the browser print dialog so no kitchen chit is lost.
