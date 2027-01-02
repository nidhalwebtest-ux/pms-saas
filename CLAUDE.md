# Binaya PMS — Project Context

## Product
Cloud-based Property Management System (PMS) SaaS targeting property management 
companies in Salalah, Oman. Handles short-term rentals (especially Khareef season 
June-September) and long-term monthly rentals.

## Tech Stack
- Frontend: Next.js 16 (App Router), React 19, Tailwind CSS 3, next-intl
- Backend: Next.js API routes
- Database: Supabase PostgreSQL with Prisma ORM
- Auth: Supabase Authentication
- Files: Supabase Storage (guest IDs and import files go in private buckets only)
- PDF Generation: HTML rendered by headless Chromium (puppeteer-core), shared shell in `lib/pdf/`
- Spreadsheets: SheetJS `xlsx`, installed from cdn.sheetjs.com (the npm copy is outdated and vulnerable; don't switch back)
- Email: Resend
- Hosting: Vercel

## Architecture Rules
- Multi-tenancy: data belongs to an Organization (`organizationId`). Every query must be scoped to the
  signed-in user's organization (`lib/get-org.ts`, `lib/access.ts`). A user from Company A must NEVER see Company B's data.
- Currency: OMR (Omani Rial), always 3 decimal places (1 OMR = 1000 baisa). 
  NEVER use floating point for money — use Decimal library or integer baisa.
- Language: Arabic/English bilingual. Full RTL support. All UI labels translatable.
- API pattern: REST. All endpoints require authentication. Response format:
  { success: true, data: {...} } or { success: false, error: "message" }
- Database: UUID primary keys. created_at/updated_at timestamps on every table.
  Soft delete where appropriate (is_active flag or status = cancelled).

## Key Business Rules

### Reservations
- A reservation can have multiple units (reservation_units table)
- Stored statuses: confirmed, checked_in, checked_out, cancelled, no_show
- Calculated display statuses (never stored): Upcoming, Arriving Today, Overdue Arrival,
  In House, Due Checkout, Overstay, Checked Out, Cancelled, No Show
- Double booking prevention with row-level locking
- Check-in updates unit status to "occupied"
- Check-out updates unit status to "vacant"

### Pricing
- Each unit has a default price (daily_rate, monthly_rate)
- Seasonal prices override default for specific date ranges (e.g., Khareef: Jul 1-Aug 31)
- When a stay spans seasonal boundaries, calculate each segment separately
- Pricing utility functions: getUnitPriceForDate(), getUnitPriceForRange(), calculateUnitTotal()

### Invoicing
- Invoices created ONLY when user clicks "Generate Invoices" on a confirmed reservation
- Daily-rate stays (any length): ONE invoice for entire stay
- Monthly-rate stays: ONE invoice per billing cycle. Billing cycle follows 
  check-in day (check-in on 15th = billing 15th to 15th each month)
- Invoice statuses: DRAFT, PENDING, PARTIALLY_PAID, PAID, RETURNED, CANCELLED
- DRAFT = monthly cycle pre-created but not yet issued (no revenue posted, waiting for receptionist to click "Issue")
- Issuing a DRAFT sets status=PENDING and stamps issueDate=now() (revenue posts on issueDate)
- For monthly stays: the first cycle (current period) is auto-issued at generation; future cycles are created as DRAFT
- Overdue is calculated (PENDING, PARTIALLY_PAID, or legacy ISSUED with due_date < today), never stored
- Issued invoices are immutable — cancel and recreate to fix mistakes
- Cancelled invoices excluded from ALL financial calculations
- Early checkout: current billing period NOT prorated (full month charged), future invoices cancelled
- Overstay: separate invoice created, existing invoices never modified

### Payments
- Payments linked to invoices through payment_allocations table
- Auto-allocation: oldest invoice first
- Manual allocation: receptionist chooses which invoices to pay
- Payment methods: Cash, Card, Bank Transfer, Cheque
- Reservation cancellation & invoices:
  - Block cancel if ANY invoice has recorded payments (PAID / PARTIALLY_PAID) — those must be
    cancelled/refunded manually first
  - Otherwise auto-cancel all unpaid invoices (DRAFT / PENDING / DUE / ISSUED) as part of the
    cancellation, free the units, and flag refundPending if a payment existed

### Expenses
- Receptionist submits expense with receipt photo
- Manager approves or rejects
- Categories: Cleaning, Maintenance, Supplies, Utilities, Transportation, Food, Other

## UI/UX Conventions
- Primary user is the Receptionist (uses system 8 hours/day)
- Property selector in sidebar filters ALL data by selected building
- List pages have: quick filter tabs with counts, search bar, sortable table, action buttons
- Forms have: collapsible sections, inline validation, loading states
- Status badges use consistent colors across all pages:
  Green = positive (Paid, Vacant, In House)
  Orange = attention needed (Arriving Today, Due Checkout, Partially Paid)
  Red = urgent (Overstay, Overdue)
  Gray = inactive (Cancelled, Checked Out)
- Success/error toast notifications for all actions
- All PDFs are bilingual Arabic/English with company branding
- Responsive: desktop primary, mobile for manager workflows
- Match existing component patterns — check similar pages before building new ones

## Database
- `prisma/schema.prisma` is the source of truth for tables.
- There is NO separate dev database: the configured database is the live one. Get approval before any
  schema change or data write. Schema changes are kept as SQL files in `prisma/sql/`.

## What's Built
- Core: auth, onboarding, roles and permissions (RBAC), team invitations, buildings, units, tenants
- Duplicate tenants: detection, warnings and merge. Merged tenants are soft-deleted (`mergedIntoId` set), so
  every tenant list, search or match query must filter on `mergedIntoId: null`
- Reservations: multi-unit booking, edit, check-in/out, extend, move unit (with billing), cancel/no-show,
  availability calendar, dashboards
- Pricing: central seasons, bulk rates, rate calendar, stay rules (weekend %, minimum stay, long-stay discount)
- Finance: invoices, payments with allocation, returns/credit notes, expenses with approval, vendors,
  daily cashier, bank accounts and statement matching, VAT, tourism fee and service charge,
  channel and broker commissions, sales targets
- All reports listed in `reports-config.ts`, with Excel export
- Bilingual PDFs for invoices, receipts, reservations, returns, expenses, bank statements and tenant ledger
- CSV/XLSX import for buildings, units, tenants, reservations and expenses, with undo
- Public booking websites: themes, sections, SEO, season pages, custom domains, booking requests
- WhatsApp Business API phase 1 (not yet tested with a real number)
- SaaS side: subscriptions and free trial, super-admin, landing page, bilingual blog

## What's Remaining
ROADMAP.md holds the full scope of each item. Status as of 2 Jan 2027, in suggested order:
1. Release cleanup: confirm `prisma/sql/2027-01-01-private-storage-2.sql` has been run; separate dev database;
   CI and lint; bring `main` up to date with `design-system-v2`; replace the "coming soon" contact page text
2. Online payment links (needs a provider choice and sandbox access)
3. WhatsApp: test with a real number, then automatic reminders and an inbox
4. Task management (cleaning, maintenance)
5. Calendar sync with Airbnb / Booking.com (proposed, not on ROADMAP.md yet)
6. Polish: import of payments, opening balances and saved mappings; PDF footers and terms; shorter demo tour;
   dashboard speed measured while logged in
7. Later: documents with expiry alerts, AI assistant, Google booking, mobile app

## Checks
- `npx tsc --noEmit`, `npx next build`, and `TZ=UTC npx tsx --test $(find lib -name '*.test.ts')`
