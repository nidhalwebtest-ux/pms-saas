# Project Overview: Salalah PMS (Binaya)

This document provides a comprehensive overview of the Salalah PMS project (publicly branded as "Binaya PMS"), based on an analysis of the complete project documentation. It is intended to be used as a single source of truth for future development and to provide deep context to other developers or AI assistants.

## 1. High-Level Summary

- **Project Name:** Salalah PMS (Internal), Binaya PMS (Public)
- **Tagline:** "Property management software, made in Salalah."
- **Core Mission:** To provide a modern, all-in-one platform for property managers in Salalah, Oman to handle both short-term (especially for the Khareef season) and long-term monthly rentals.
- **Target Audience:** Property management companies and receptionists in Salalah, Oman. The primary user is the **Receptionist**, who uses the system for 8+ hours a day.
- **Key Differentiators:**
  - **"Built for Oman":** Specifically tailored to the local market.
  - **OMR Currency Native:** Handles Omani Rial with 3 decimal places (baisa) correctly, avoiding floating-point errors.
  - **Bilingual & RTL First:** Full, robust support for Arabic (RTL) and English.
  - **Khareef Season Logic:** Business logic accounts for the unique demands of the Khareef tourist season (e.g., seasonal pricing).
- **Pricing Model:** Free for managing one building, as stated in the site description.

## 2. Comprehensive Feature List

The application is a full-featured PMS with the following modules:

- **Properties & Units:** Manage buildings and units, including bulk-add functionality and seasonal pricing overrides (e.g., for Khareef).
- **Tenants / Guests (CRM):** A full tenant directory with Oman-specific fields, duplicate detection, blacklisting capabilities, and a complete financial ledger per tenant.
- **Reservations (Core):**
  - Visual booking engine with an availability calendar to prevent double-bookings.
  - Supports multi-unit reservations and smart pricing that handles seasonal rate changes mid-stay.
  - Manages the full reservation lifecycle: Check-In, Check-Out (early/late), Extend Stay, Move Unit, Cancel, and No-Show.
  - Features "smart statuses" (e.g., `Arriving Today`, `In House`, `Overstay`) for at-a-glance operational awareness.
- **Invoicing:**
  - On-demand invoice generation from reservations.
  - Differentiates logic for short-term stays (one invoice) and long-term stays (one invoice per billing cycle).
  - Implements a `Draft` vs. `Issued` flow, where revenue is only posted upon issue.
  - Generates professional, bilingual (Arabic/English) PDF invoices with company branding.
- **Payments:**
  - Record payments via Cash, Card, Bank Transfer, Cheque.
  - Supports automatic (oldest-first) or manual allocation of payments across multiple invoices.
  - Generates bilingual PDF payment receipts.
- **Returns / Refunds:** Implements a clean credit-note model for returns that doesn't alter original invoices, ensuring a clean audit trail.
- **Expenses:** An expense management module with a submission (with receipt photos) and approval workflow.
- **Cashier & Banking:** Features a daily cashier daybook (drawer reconciliation), bank account tracking, and recording of cash deposits.
- **Reports & Analytics:** A comprehensive reporting suite with 23+ reports across Revenue, Occupancy, Financials, and Operations, all with Excel export and date presets (including a dedicated Khareef season preset).
- **Sales Targets:** Allows managers to set and track weekly/monthly sales targets for receptionists, buildings, or units.
- **Dashboards:** Role-aware dashboards for different user types (Today view, Receptionist view, Manager view) with relevant KPIs.
- **Team, Roles & Security:**
  - Staff accounts with role-based access control (RBAC).
  - Building-level scoping to restrict staff access to specific properties.
  - Granular, NetSuite-style permissions matrix (None, View, Create, Edit, Full).
- **Localization & Branding:** Full Arabic/English support, branded documents, and OMR-correct money handling.
- **Internal Sales CRM:** A founder-only module for managing the sales pipeline for the SaaS product itself.

## 3. Technical Stack & Architecture

- **Framework:** Next.js (App Router).
- **Language:** TypeScript.
- **Backend:** Next.js API Routes.
- **Database:** Supabase PostgreSQL with Prisma ORM.
- **Authentication:** Supabase Authentication.
- **File Storage:** Supabase Storage.
- **Realtime Features:** Supabase Realtime (for live updates).
- **Email:** Resend.
- **PDF Generation:** React-PDF.
- **Hosting:** Vercel.
- **Styling:**
  - Tailwind CSS.
  - Global styles and design tokens are managed in `styles/globals.css` and `styles/design-tokens.css`.
- **Internationalization (i18n):**
  - Uses `next-intl` for managing translations for English (`en`) and Arabic (`ar`).
  - Dynamically sets `dir="rtl"` or `dir="ltr"` based on locale.
- **Fonts:**
  - `IBM_Plex_Sans` for Latin scripts.
  - `IBM_Plex_Sans_Arabic` for the Arabic interface.
  - `IBM_Plex_Mono` for monospaced text.
- **UI Components & Libraries:**
  - `sonner`: For toast notifications.
  - A custom internal UI component system (`@/components/ui`), including a comprehensive form system with 17+ components (e.g., `DatePicker`, `SearchableSelect`, `NumberField`).

## 4. Key Business & Architectural Rules

### a. Architecture

- **Multi-tenancy:** Every table has a `company_id` column. All database queries are filtered by the `company_id` extracted from the user's JWT to ensure strict data isolation.
- **API Pattern:** A RESTful API where all endpoints require authentication. Responses follow a consistent format: `{ success: true, data: {...} }` or `{ success: false, error: "message" }`.
- **Database Conventions:** Primary keys are UUIDs. All tables include `created_at`/`updated_at` timestamps. Soft deletes are used where appropriate (e.g., `is_active` flag).

### b. Business Logic

- **Currency:** All financial values are handled as OMR with 3 decimal places (for baisa). Floating-point numbers are strictly forbidden for money; a Decimal library or integer baisa representation is used.
- **Reservations:** The system distinguishes between **stored** statuses (e.g., `confirmed`, `checked_in`) and **calculated** display statuses (e.g., `Upcoming`, `Overstay`). Double-booking is prevented at the database level.
- **Invoicing:**
  - **Short-term (≤30 nights):** One invoice for the entire stay.
  - **Long-term (monthly):** One invoice is generated per billing cycle, which follows the check-in day.
  - Invoices are immutable once issued. Corrections require cancellation and recreation.
- **Payments:** Payments are linked to invoices via a `payment_allocations` table. The default allocation strategy pays off the oldest invoices first.

## 5. UI/UX Conventions

- **Primary Persona:** The UI is optimized for the **Receptionist**, who uses the system heavily throughout the day.
- **Global Filtering:** A persistent property selector in the sidebar filters all data views to a single selected building.
- **List Pages:** Standardized layout with quick-filter tabs (with counts), a search bar, and sortable tables.
- **Status Colors:** A consistent color-coding system is used for status badges across the application:
  - **Green:** Positive (e.g., `Paid`, `Vacant`, `In House`)
  - **Orange:** Attention needed (e.g., `Arriving Today`, `Due Checkout`)
  - **Red:** Urgent (e.g., `Overstay`, `Overdue`)
  - **Gray:** Inactive (e.g., `Cancelled`, `Checked Out`)
- **Feedback:** All user actions trigger a success or error toast notification.

## 6. Database Schema Overview

The database consists of the following core tables:

- **Core:** `companies`, `users`, `buildings`, `units`, `unit_prices`
- **Tenants:** `tenants`, `tenant_notes`
- **Reservations:** `reservations`, `reservation_units`, `reservation_activities`
- **Financials:** `invoices`, `invoice_line_items`, `payments`, `payment_allocations`, `expenses`

## 7. Project Status

Based on the project documentation, the status is as follows:

### a. Completed Features

- Authentication (Login, Roles, Onboarding)
- Building & Unit Management (CRUD, Pricing)
- Tenant Management (CRM, Search)
- Core Reservation Flow (Create, Check-in/out, Extend, Move, Cancel)
- Availability Calendar
- Role-based Dashboards

### b. In-Progress / Current Sprint

- Finalizing the "Generate Invoices" workflow.
- Implementing payment recording and allocation.
- PDF generation for payment receipts.
- Completing the expense management approval workflow.
- Building the daily cashier reconciliation feature.
- Developing core reports (Revenue, Occupancy, etc.).
- Finalizing Arabic language and responsive design passes.

## 8. Future Development & Opportunities

- **Complete Core Roadmap:** Finish all features listed in the "In-Progress" section and build out the remaining 23+ planned reports.
- **Expand Banking Module:** Fully implement the bank statement and reconciliation features.
- **Explore Advanced Supabase Features:**
  - Use **Supabase Vector Embeddings** for semantic search on tenant notes or to power a recommendation engine for units.
  - Use **Supabase Analytics Buckets** for building a scalable data lake for advanced, long-term reporting as the platform grows.
- **Continue Design System Rollout:** Systematically migrate more complex components like the `BookingEngine` to the new internal form component system to improve consistency and maintainability.
