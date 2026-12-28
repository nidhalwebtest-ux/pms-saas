import { notFound, redirect } from "next/navigation";
import { requireOrgUser } from "@/lib/tenant";
import { prisma } from "@/lib/prisma";
import { getSessionAccessibleProperties } from "@/lib/property-scope";
import { getSelectedPropertyId } from "@/lib/selected-property";
import { findReport, resolvePreset } from "../reports-config";
import { reportKey } from "@/lib/rbac";
import { getRevenueByBuilding } from "@/lib/reports/revenue-by-building";
import { getRevenueByTenant } from "@/lib/reports/revenue-by-tenant";
import { getRevenueByUnitType } from "@/lib/reports/revenue-by-unit-type";
import { getRevenueBySource } from "@/lib/reports/revenue-by-source";
import { getOccupancyByBuilding } from "@/lib/reports/occupancy-by-building";
import { getOccupancyTrend } from "@/lib/reports/occupancy-trend";
import { getVacancyAnalysis } from "@/lib/reports/vacancy-analysis";
import { getRevenueTrend } from "@/lib/reports/revenue-trend";
import { getAvgLengthOfStay } from "@/lib/reports/avg-length-of-stay";
import { getKhareefPerformance } from "@/lib/reports/khareef-performance";
import { getRevenueComparison } from "@/lib/reports/revenue-comparison";
import { getAgingReceivables } from "@/lib/reports/aging-receivables";
import { getOutstandingBalances } from "@/lib/reports/outstanding-balances";
import { getCashFlow } from "@/lib/reports/cash-flow";
import { getPnlByBuilding } from "@/lib/reports/pnl-by-building";
import { getExpenseBreakdown } from "@/lib/reports/expense-breakdown";
import { getSpendByVendor } from "@/lib/reports/spend-by-vendor";
import { getReceptionistPerformance } from "@/lib/reports/receptionist-performance";
import { getTenantReports } from "@/lib/reports/tenant-reports";
import { getBookingSources } from "@/lib/reports/booking-sources";
import { getCancellationAnalysis } from "@/lib/reports/cancellation-analysis";
import { getMaintenance } from "@/lib/reports/maintenance";
import { getVatSummary } from "@/lib/reports/vat-summary";
import { getTourismFees } from "@/lib/reports/tourism-fees";
import { getCommissions } from "@/lib/reports/commissions";
import { getRevenueByMonth } from "@/lib/reports/revenue-by-month";
import { getAnnualSummary } from "@/lib/reports/annual-summary";
import RevenueByBuilding, { type ReportVariant } from "./RevenueByBuilding";
import OccupancyByBuilding from "./OccupancyByBuilding";
import OccupancyTrend from "./OccupancyTrend";
import VacancyAnalysis from "./VacancyAnalysis";
import RevenueTrend from "./RevenueTrend";
import AvgLengthOfStay from "./AvgLengthOfStay";
import KhareefPerformance from "./KhareefPerformance";
import RevenueComparison from "./RevenueComparison";
import AgingReceivables from "./AgingReceivables";
import OutstandingBalances from "./OutstandingBalances";
import CashFlow from "./CashFlow";
import PnlByBuilding from "./PnlByBuilding";
import Commissions from "./Commissions";
import ExpenseBreakdown from "./ExpenseBreakdown";
import SpendByVendor from "./SpendByVendor";
import ReceptionistPerformance from "./ReceptionistPerformance";
import TenantReports from "./TenantReports";
import BookingSources from "./BookingSources";
import CancellationAnalysis from "./CancellationAnalysis";
import Maintenance from "./Maintenance";
import VatSummary from "./VatSummary";
import TourismFees from "./TourismFees";
import RevenueByMonth from "./RevenueByMonth";
import AnnualSummary from "./AnnualSummary";
import ComingSoon from "./ComingSoon";
import { getSessionAccess } from "@/lib/access";
import AccessDenied from "@/components/dashboard/AccessDenied";
import SalesPerformance from "@/app/(main)/dashboard/sales-targets/SalesPerformance";

const VARIANTS: Record<string, ReportVariant> = {
  "revenue-by-building": { slug: "revenue-by-building", colNameKey: "colName", countKey: "unitsCount" },
  "revenue-by-tenant": { slug: "revenue-by-tenant", colNameKey: "colNameTenant", countKey: "tenantsCount", midHrefBase: "/dashboard/tenants/" },
  "revenue-by-unit-type": { slug: "revenue-by-unit-type", colNameKey: "colNameUnitType", countKey: "unitsCount", midHrefBase: "/dashboard/units/", groupLabelNs: "reservations.detail.unitTypes" },
  "revenue-by-source": { slug: "revenue-by-source", colNameKey: "colNameSource", countKey: "buildingsCount", groupLabelNs: "tenants.sources" },
};

const AGGREGATORS: Record<string, (a: { orgId: string; from: Date; to: Date; propertyId?: string }) => Promise<import("@/lib/reports/revenue-by-building").RevReport>> = {
  "revenue-by-building": getRevenueByBuilding,
  "revenue-by-tenant": getRevenueByTenant,
  "revenue-by-unit-type": getRevenueByUnitType,
  "revenue-by-source": getRevenueBySource,
};

const IMPLEMENTED = new Set([...Object.keys(VARIANTS), "occupancy-by-building", "occupancy-trend", "vacancy-analysis", "revenue-trend", "avg-length-of-stay", "khareef-performance", "revenue-comparison", "aging-receivables", "outstanding-balances", "cash-flow", "pnl-by-building", "expense-breakdown", "spend-by-vendor", "commissions", "receptionist-performance", "tenant-reports", "booking-sources", "cancellation-analysis", "maintenance", "vat-summary", "tourism-fees", "revenue-by-month", "annual-summary", "target-vs-actual"]);

function ErrorCard({ title, message }: { title: string; message: string }) {
  return (
    <main className="rpage">
      <div className="rhead"><div className="title-block"><h1>{title}</h1></div></div>
      <div className="state-card is-error">
        <div className="glyph"><svg width="28" height="28"><use href="#i-info" /></svg></div>
        <h3>Could not load this report</h3>
        <p style={{ fontFamily: "var(--font-mono)", fontSize: 12, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{message}</p>
      </div>
    </main>
  );
}

export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ [key: string]: string | undefined }>;
}) {
  const { slug } = await params;
  const report = findReport(slug);
  if (!report) notFound();

  const access = await getSessionAccess();
  if (!access?.can(reportKey(slug), "VIEW")) return <AccessDenied />;

  if (!IMPLEMENTED.has(slug)) {
    return <ComingSoon slug={slug} />;
  }

  let orgUser: Awaited<ReturnType<typeof requireOrgUser>>;
  try {
    orgUser = await requireOrgUser();
  } catch {
    redirect("/login");
  }

  const sp = await searchParams;
  const defaultPreset = slug === "khareef-performance" ? "khareef" : slug === "tourism-fees" ? "quarter" : (slug === "aging-receivables" || slug === "outstanding-balances") ? "today" : (slug === "vat-summary" || slug === "revenue-by-month" || slug === "annual-summary") ? "year" : "month";
  const range = resolvePreset(sp.preset ?? defaultPreset, new Date(), sp.from, sp.to);
  const from = new Date(range.from);
  const to = new Date(range.to);

  // Building view: honor the explicit report filter, else the sidebar selection,
  // always clamped to the user's accessible buildings. Restricted users never see
  // org-wide data: with no specific pick we default to their first building.
  const accessible = await getSessionAccessibleProperties(); // null = unrestricted
  const requested = sp.propertyId || (await getSelectedPropertyId()) || "";
  let propertyId: string | undefined;
  if (accessible) {
    propertyId = requested && accessible.includes(requested) ? requested : accessible[0];
  } else {
    propertyId = requested || undefined;
  }

  const propertiesPromise = prisma.property.findMany({
    where: {
      organizationId: orgUser.organizationId,
      isArchived: false,
      ...(accessible ? { id: { in: accessible } } : {}),
    },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });

  // ── Target vs Actual (sales targets) ────────────────────────────────────
  if (slug === "target-vs-actual") {
    return (
      <main className="rpage">
        <div className="rhead"><div className="title-block"><h1>{report.label}</h1></div></div>
        <SalesPerformance />
      </main>
    );
  }

  // ── Occupancy ──────────────────────────────────────────────────────────
  if (slug === "occupancy-by-building") {
    try {
      const [data, properties] = await Promise.all([
        getOccupancyByBuilding({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <OccupancyByBuilding
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Occupancy Trend ────────────────────────────────────────────────────
  if (slug === "occupancy-trend") {
    try {
      const [data, properties] = await Promise.all([
        getOccupancyTrend({ orgId: orgUser.organizationId, from, to, propertyId, bucket: sp.bucket }),
        propertiesPromise,
      ]);
      return (
        <OccupancyTrend
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Revenue Trend ──────────────────────────────────────────────────────
  if (slug === "revenue-trend") {
    try {
      const [data, properties] = await Promise.all([
        getRevenueTrend({ orgId: orgUser.organizationId, from, to, propertyId, bucket: sp.bucket }),
        propertiesPromise,
      ]);
      return (
        <RevenueTrend
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Annual Summary ─────────────────────────────────────────────────────
  if (slug === "annual-summary") {
    try {
      const [data, properties] = await Promise.all([
        getAnnualSummary({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <AnnualSummary
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Revenue by Month ───────────────────────────────────────────────────
  if (slug === "revenue-by-month") {
    try {
      const [data, properties] = await Promise.all([
        getRevenueByMonth({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <RevenueByMonth
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Commissions ────────────────────────────────────────────────────────
  if (slug === "commissions") {
    try {
      const [data, properties] = await Promise.all([
        getCommissions({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <Commissions
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── VAT Summary ────────────────────────────────────────────────────────
  if (slug === "vat-summary") {
    try {
      const [data, properties] = await Promise.all([
        getVatSummary({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <VatSummary
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Tourism fee & service charge ────────────────────────────────────────────────────────
  if (slug === "tourism-fees") {
    try {
      const [data, properties] = await Promise.all([
        getTourismFees({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <TourismFees
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Maintenance ────────────────────────────────────────────────────────
  if (slug === "maintenance") {
    try {
      const [data, properties] = await Promise.all([
        getMaintenance({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <Maintenance
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Cancellation Analysis ──────────────────────────────────────────────
  if (slug === "cancellation-analysis") {
    try {
      const [data, properties] = await Promise.all([
        getCancellationAnalysis({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <CancellationAnalysis
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Booking Sources ────────────────────────────────────────────────────
  if (slug === "booking-sources") {
    try {
      const [data, properties] = await Promise.all([
        getBookingSources({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <BookingSources
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Tenant Reports ─────────────────────────────────────────────────────
  if (slug === "tenant-reports") {
    try {
      const [data, properties] = await Promise.all([
        getTenantReports({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <TenantReports
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Receptionist Performance ───────────────────────────────────────────
  if (slug === "receptionist-performance") {
    try {
      const [data, properties] = await Promise.all([
        getReceptionistPerformance({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <ReceptionistPerformance
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Expense Breakdown ──────────────────────────────────────────────────
  if (slug === "expense-breakdown") {
    try {
      const [data, properties] = await Promise.all([
        getExpenseBreakdown({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <ExpenseBreakdown
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── P&L by Building ────────────────────────────────────────────────────
  if (slug === "pnl-by-building") {
    try {
      const [data, properties] = await Promise.all([
        getPnlByBuilding({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <PnlByBuilding
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Spend by Vendor ───────────────────────────────────────────────────
  if (slug === "spend-by-vendor") {
    try {
      const [data, properties] = await Promise.all([
        getSpendByVendor({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <SpendByVendor
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Cash Flow ──────────────────────────────────────────────────────────
  if (slug === "cash-flow") {
    try {
      const [data, properties] = await Promise.all([
        getCashFlow({ orgId: orgUser.organizationId, from, to, propertyId, bucket: sp.bucket }),
        propertiesPromise,
      ]);
      return (
        <CashFlow
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Outstanding Balances ───────────────────────────────────────────────
  if (slug === "outstanding-balances") {
    try {
      const [data, properties] = await Promise.all([
        getOutstandingBalances({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <OutstandingBalances
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Aging Receivables ──────────────────────────────────────────────────
  if (slug === "aging-receivables") {
    try {
      const [data, properties] = await Promise.all([
        getAgingReceivables({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <AgingReceivables
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Revenue Comparison ─────────────────────────────────────────────────
  if (slug === "revenue-comparison") {
    try {
      const [data, properties] = await Promise.all([
        getRevenueComparison({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <RevenueComparison
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Khareef Performance ────────────────────────────────────────────────
  if (slug === "khareef-performance") {
    try {
      const [data, properties] = await Promise.all([
        getKhareefPerformance({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <KhareefPerformance
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Average Length of Stay ─────────────────────────────────────────────
  if (slug === "avg-length-of-stay") {
    try {
      const [data, properties] = await Promise.all([
        getAvgLengthOfStay({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <AvgLengthOfStay
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Vacancy Analysis ───────────────────────────────────────────────────
  if (slug === "vacancy-analysis") {
    try {
      const [data, properties] = await Promise.all([
        getVacancyAnalysis({ orgId: orgUser.organizationId, from, to, propertyId }),
        propertiesPromise,
      ]);
      return (
        <VacancyAnalysis
          data={data}
          properties={properties}
          preset={range.preset}
          rangeText={range.rangeText}
          fromDate={range.from}
          toDate={range.to}
          selectedPropertyId={propertyId ?? ""}
        />
      );
    } catch (err) {
      console.error(`[reports/${slug}] aggregation failed:`, err);
      return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
    }
  }

  // ── Revenue (by building / tenant / unit type / source) ────────────────
  const variant = VARIANTS[slug];
  const aggregate = AGGREGATORS[slug];

  try {
    const [data, properties] = await Promise.all([
      aggregate({ orgId: orgUser.organizationId, from, to, propertyId }),
      propertiesPromise,
    ]);
    return (
      <RevenueByBuilding
        data={data}
        properties={properties}
        preset={range.preset}
        rangeText={range.rangeText}
        fromDate={range.from}
        toDate={range.to}
        selectedPropertyId={propertyId ?? ""}
        variant={variant}
      />
    );
  } catch (err) {
    console.error(`[reports/${slug}] aggregation failed:`, err);
    return <ErrorCard title={report.label} message={err instanceof Error ? err.message : "Unknown error"} />;
  }
}
