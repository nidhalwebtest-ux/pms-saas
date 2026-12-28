"use client";

import { useState, useCallback, useEffect, useRef, useMemo } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { format } from "date-fns";
import { ar as arLocale, enUS as enLocale, type Locale } from "date-fns/locale";
import {
  CalendarIcon,
  HomeIcon,
  CurrencyDollarIcon,
  CheckCircleIcon,
  ChevronRightIcon,
  ChevronLeftIcon,
  XMarkIcon,
  PlusIcon,
  UserIcon,
  PencilSquareIcon,
  ExclamationTriangleIcon,
} from "@heroicons/react/24/outline";
import { CheckCircleIcon as CheckCircleSolid } from "@heroicons/react/24/solid";
import {
  Badge,
  Button,
  DatePicker,
  getTenantClassBadge,
  NumberField,
  SearchableSelect,
  Select,
  TextArea,
  type SearchableSelectOption,
  type TenantClassKey,
} from "@/components/ui";
import {
  calculateNights,
  addCalendarMonths,
  countCalendarMonths,
  buildCalendarMonthBreakdown,
  collapseToSegments,
  calculateGrandTotal,
  roundOMR,
  sumSubtotals,
} from "@/lib/reservation-engine";
import { NO_RATES, taxRows, type LineRates, type PriceTerms } from "@/lib/vat";
import { longStayDiscount, type LongStayTier } from "@/lib/stay-rules";
import TenantForm from "@/components/dashboard/TenantForm";
import { BOOKING_SOURCES } from "@/lib/commission";
import CommissionFields, { commissionBody, EMPTY_COMMISSION, useCommissionOptions, type CommissionValue } from "@/components/reservations/CommissionFields";

// ── Types ─────────────────────────────────────────────────────────────────────

interface PropertyOption { id: string; name: string }

interface TenantResult {
  id:             string;
  firstName:      string;
  lastName:       string;
  phone:          string;
  email:          string | null;
  classification: string | null;
  nationality:    string | null;
  idNumber:       string | null;
}

interface UnitConflict {
  reservationNumber: string | null;
  guestName: string;
  startDate: string;
  endDate: string;
}

// One price segment of a stay (from the availability API). Daily segments carry
// `ratePerNight`; monthly segments carry a `label` + `monthlyRate`.
interface PriceSegment {
  startDate?:   string;
  endDate?:     string;
  label?:       string;
  nights:       number;
  ratePerNight?: number;
  monthlyRate?:  number;
  priceType?:   string;
  priceName?:   string | null;
  subtotal:     number;
}

interface UnitOption {
  id:         string;
  name:       string;
  unitType:   string;
  floor:      number;
  bedrooms:   number;
  bathrooms:  number;
  area:       number | null;
  amenities:  string[];
  status:     string;
  available:  boolean;
  conflict:   UnitConflict | null;
  nights:     number;
  rateType:   string;
  rateAmount: number;
  rateSource: string;
  priceName:  string | null;
  subtotal:   number;
  breakdown:  PriceSegment[];
  /** Minimum stay for these dates (Pricing → Stay rules) — a warning here. */
  minNights?: number;
  /** VAT and fee percents for this unit and stay type (0 = none). */
  rates?: LineRates;
}

// ── Constants ─────────────────────────────────────────────────────────────────

const STEP_DEFS = [
  { id: 1, key: "tenant",  icon: UserIcon },
  { id: 2, key: "dates",   icon: CalendarIcon },
  { id: 3, key: "units",   icon: HomeIcon },
  { id: 4, key: "summary", icon: CurrencyDollarIcon },
  { id: 5, key: "confirm", icon: CheckCircleIcon },
] as const;

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmtOMR(v: number) {
  return v.toLocaleString("en-OM", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}

/** Format a Date as "YYYY-MM-DD" using LOCAL date components (avoids UTC timezone shift). */
function toDateInput(d: Date): string {
  const y  = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const dy = String(d.getDate()).padStart(2, "0");
  return `${y}-${mo}-${dy}`;
}

function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** YYYY-MM-DD one day after the given date string (last night → checkout). */
function nextDayStr(s: string): string {
  const d = parseLocalDate(s);
  d.setDate(d.getDate() + 1);
  return toDateInput(d);
}

function ClassBadge({ c, t }: { c: string | null; t: (k: string) => string }) {
  const key = (c === "vip" || c === "blacklisted" ? c : "regular") as TenantClassKey;
  const label =
    key === "vip"         ? t("vipBadge") :
    key === "blacklisted" ? t("blacklistedBadge") :
                            "Regular"; // i18n key not yet in this namespace
  return (
    <Badge {...getTenantClassBadge(key)} size="sm">
      {label}
    </Badge>
  );
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function BookingEngine({
  properties,
  defaultTenant,
  defaultPropertyId,
  defaultUnitId,
  // Edit mode (QA #30): when reservationId is set, the wizard prefills from the
  // existing reservation and submits via PUT instead of POST.
  reservationId,
  defaultStartDate,
  defaultEndDate,
  defaultRateType,
  defaultPeriod,
  defaultSelectedUnitIds,
  defaultCustomRates,
  defaultDiscount,
  defaultSource,
  defaultNotes,
  defaultCommission,
  currentBroker,
}: {
  properties: PropertyOption[];
  defaultTenant?: TenantResult | null;
  defaultPropertyId?: string;
  defaultUnitId?: string;
  reservationId?: string;
  defaultStartDate?: string;
  defaultEndDate?: string;
  defaultRateType?: "daily" | "monthly";
  defaultPeriod?: number;
  defaultSelectedUnitIds?: string[];
  defaultCustomRates?: Record<string, string>;
  defaultDiscount?: string;
  defaultSource?: string;
  defaultNotes?: string;
  defaultCommission?: CommissionValue;
  currentBroker?: { id: string; name: string; nameAr: string | null } | null;
}) {
  const editMode = !!reservationId;
  const router = useRouter();
  const locale = useLocale();
  const dateFnsLocale: Locale = locale === "ar" ? arLocale : enLocale;

  const t          = useTranslations("reservations.bookingEngine");
  const tSteps     = useTranslations("reservations.bookingEngine.steps");
  const tStep1     = useTranslations("reservations.bookingEngine.step1");
  const tStep2     = useTranslations("reservations.bookingEngine.step2");
  const tStep3     = useTranslations("reservations.bookingEngine.step3");
  const tConflict  = useTranslations("reservations.bookingEngine.step3.conflict");
  const tStep4     = useTranslations("reservations.bookingEngine.step4");
  const tStep5     = useTranslations("reservations.bookingEngine.step5");
  const tSrc       = useTranslations("tenants.sources");
  const tCommission = useTranslations("commission");
  const tNav       = useTranslations("reservations.bookingEngine.nav");
  const tCommon    = useTranslations("common");
  const tUnitTypes = useTranslations("reservations.detail.unitTypes");

  const unitTypeLabel = (type: string) =>
    tUnitTypes.has(type) ? tUnitTypes(type) : type;

  const [step, setStep] = useState(1);

  // ── Step 1: Tenant ────────────────────────────────────────────────────────
  const [selectedTenant, setSelectedTenant] = useState<TenantResult | null>(defaultTenant ?? null);
  const [showAddTenant,  setShowAddTenant]  = useState(false);
  // Cache of tenants seen via search so selecting an option resolves the full
  // record from the attached `raw` data instead of re-fetching by id (the
  // /api/tenants search never matches on id). See QA issue #16.
  const tenantCache = useRef<Map<string, TenantResult>>(new Map());

  // Preload the full tenant list once so the picker filters client-side (fast,
  // and shows every customer when the search box is empty).
  const [allTenants, setAllTenants] = useState<TenantResult[]>([]);
  useEffect(() => {
    let alive = true;
    fetch(`/api/tenants?limit=2000`)
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        const ts: TenantResult[] = d.tenants ?? [];
        ts.forEach((tn) => tenantCache.current.set(tn.id, tn));
        setAllTenants(ts);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  const tenantOptions = useMemo(
    () => allTenants.map((tn) => ({
      value: tn.id,
      label: `${tn.firstName} ${tn.lastName}`,
      // Also searchable (not just displayed) — SearchableSelect matches
      // against description too, so a receptionist can find a tenant by
      // phone or ID number, not just name.
      description: `${tn.phone}${tn.nationality ? ` · ${tn.nationality}` : ""}${tn.idNumber ? ` · ${tn.idNumber}` : ""}`,
      raw: tn,
    })),
    [allTenants],
  );

  // ── Step 2: Dates ─────────────────────────────────────────────────────────
  const [propertyId, setPropertyId] = useState(defaultPropertyId ?? properties[0]?.id ?? "");
  const [startDate,  setStartDate]  = useState(defaultStartDate ?? "");
  const [endDate,    setEndDate]    = useState(defaultEndDate ?? "");
  const [rateType,   setRateType]   = useState<"daily" | "monthly">(defaultRateType ?? "daily");
  const [period,     setPeriod]     = useState(() => {
    if (defaultPeriod != null) return defaultPeriod;
    // Derive nights/months from prefilled dates (e.g. calendar quick-create).
    if (defaultStartDate && defaultEndDate) {
      const s = parseLocalDate(defaultStartDate), e = parseLocalDate(defaultEndDate);
      const n = (defaultRateType ?? "daily") === "monthly" ? countCalendarMonths(s, e) : calculateNights(s, e);
      return n > 0 ? n : 1;
    }
    return 1;
  }); // nights OR months

  // ── Step 3: Units ─────────────────────────────────────────────────────────
  const [units,         setUnits]         = useState<UnitOption[]>([]);
  const [unitsLoading,  setUnitsLoading]  = useState(false);
  const [selectedUnits, setSelectedUnits] = useState<string[]>(defaultSelectedUnitIds ?? []); // unitIds
  const [unitTypeFilter, setUnitTypeFilter] = useState("ALL");
  const [customRates,   setCustomRates]   = useState<Record<string, string>>(defaultCustomRates ?? {}); // unitId → rate/night or rate/month
  const [customTotals,  setCustomTotals]  = useState<Record<string, string>>({}); // unitId → total amount for period
  // In edit mode the first units fetch must preserve the prefilled selection
  // and custom rates instead of clearing them.
  const editPrefillConsumed = useRef(false);

  // ── Step 4: Details ───────────────────────────────────────────────────────
  const [discount,  setDiscount]  = useState(defaultDiscount ?? "");
  // Long-stay discount (Pricing → Stay rules) pre-fills the discount until the
  // user edits it; editing an existing reservation never auto-changes it.
  const [discountTouched, setDiscountTouched] = useState(editMode);
  const [longStayTiers, setLongStayTiers] = useState<LongStayTier[]>([]);
  const [vatTerms, setVatTerms] = useState<PriceTerms>({ vatInclusive: true, vatOnFees: true });
  const tVat = useTranslations("vatLabels");
  const [source,    setSource]    = useState(defaultSource ?? "walk_in");
  const [notes,     setNotes]     = useState(defaultNotes ?? "");
  const commissionOptions = useCommissionOptions();
  const [commission, setCommission] = useState<CommissionValue>(defaultCommission ?? EMPTY_COMMISSION);
  // Until someone types a rate, show the source's default (the server applies
  // the same one when channelRate is left null).
  const defaultRate = commissionOptions?.channelRates[source];
  const shownCommission = commission.channelRate === null && defaultRate !== undefined
    ? { ...commission, channelRate: String(defaultRate) } : commission;
  const sourceOptions = (BOOKING_SOURCES as readonly string[]).includes(source) ? BOOKING_SOURCES : [source, ...BOOKING_SOURCES];

  // ── Step 5: Submit ────────────────────────────────────────────────────────
  const [submitting, setSubmitting] = useState(false);
  const [conflictError, setConflictError] = useState<{
    unitId: string; unitName: string;
    reservationNumber: string | null; guestName: string;
    startDate: string; endDate: string;
  } | null>(null);

  // ── Derived values ────────────────────────────────────────────────────────

  const nights = useMemo(() => {
    if (!startDate || !endDate) return 0;
    return calculateNights(parseLocalDate(startDate), parseLocalDate(endDate));
  }, [startDate, endDate]);

  const calMonths = useMemo(() => {
    if (!startDate || !endDate) return 0;
    return countCalendarMonths(parseLocalDate(startDate), parseLocalDate(endDate));
  }, [startDate, endDate]);

  const currentPeriod = rateType === "daily" ? nights : calMonths;

  // Warn (but allow) when a NEW reservation's start date is before today.
  const startInPast = useMemo(() => {
    if (!startDate || editMode) return false;
    const s = parseLocalDate(startDate); s.setHours(0, 0, 0, 0);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return s < today;
  }, [startDate, editMode]);

  // Selected unit objects (with custom subtotals applied)
  const selectedUnitObjects = useMemo(() => {
    return selectedUnits.map((id) => {
      const unit = units.find((u) => u.id === id)!;
      if (!unit) return null;

      const periodCount = rateType === "daily" ? nights : calMonths;

      // Custom total takes priority over custom rate
      const totalStr  = customTotals[id] ?? "";
      const totalVal  = parseFloat(totalStr);
      const hasTotal  = totalStr !== "" && !isNaN(totalVal) && totalVal > 0;

      const rateStr   = customRates[id] ?? "";
      const rateVal   = parseFloat(rateStr);
      const hasRate   = rateStr !== "" && !isNaN(rateVal) && rateVal > 0;

      if (hasTotal) {
        // Total entered — derive rate per night/month
        const derivedRate = periodCount > 0 ? roundOMR(totalVal / periodCount) : 0;
        return { unit, subtotal: roundOMR(totalVal), customRate: derivedRate, isCustom: true };
      }
      if (hasRate) {
        return { unit, subtotal: roundOMR(rateVal * periodCount), customRate: rateVal, isCustom: true };
      }
      return { unit, subtotal: unit.subtotal ?? 0, customRate: null, isCustom: false };
    }).filter((x): x is NonNullable<typeof x> => x !== null);
  }, [selectedUnits, units, customRates, customTotals, rateType, nights, calMonths]);

  const longStay = useMemo(
    () => longStayDiscount(sumSubtotals(selectedUnitObjects.map((u) => u.subtotal)), nights, longStayTiers, rateType),
    [selectedUnitObjects, nights, longStayTiers, rateType],
  );
  useEffect(() => {
    if (discountTouched) return;
    setDiscount(longStay.amount > 0 ? String(longStay.amount) : "");
  }, [longStay.amount, discountTouched]);

  // Minimum stay: strictest rule among the selected units (warn, don't block).
  const minStay = useMemo(() => {
    if (rateType !== "daily") return 0;
    return selectedUnitObjects.reduce((m, u) => Math.max(m, u.unit.minNights ?? 1), 0);
  }, [selectedUnitObjects, rateType]);
  const belowMinStay = minStay > 0 && nights > 0 && nights < minStay;

  const grandTotal = useMemo(() => {
    const disc = parseFloat(discount) || 0;
    return calculateGrandTotal(selectedUnitObjects.map((u) => u.subtotal), disc, {
      rates: selectedUnitObjects.map((u) => u.unit.rates ?? NO_RATES), terms: vatTerms,
    });
  }, [selectedUnitObjects, discount, vatTerms]);

  const availableUnitTypes = useMemo(() => {
    const types = [...new Set(units.map((u) => u.unitType))];
    return types;
  }, [units]);

  const filteredUnits = useMemo(() => {
    if (unitTypeFilter === "ALL") return units;
    return units.filter((u) => u.unitType === unitTypeFilter);
  }, [units, unitTypeFilter]);

  // ── Period change handler ─────────────────────────────────────────────────
  function handlePeriodChange(val: number) {
    if (val <= 0 || !startDate) { setPeriod(val); return; }
    setPeriod(val);
    const start = parseLocalDate(startDate);
    if (rateType === "daily") {
      const end = new Date(start);
      end.setDate(end.getDate() + val);
      setEndDate(toDateInput(end));
    } else {
      setEndDate(toDateInput(addCalendarMonths(start, val)));
    }
  }

  // ── Start date change ─────────────────────────────────────────────────────
  function handleStartDateChange(val: string) {
    setStartDate(val);
    if (!val || period <= 0) return;
    const start = parseLocalDate(val);
    if (rateType === "daily") {
      const end = new Date(start);
      end.setDate(end.getDate() + period);
      setEndDate(toDateInput(end));
    } else {
      setEndDate(toDateInput(addCalendarMonths(start, period)));
    }
  }

  // ── End date change (daily only — monthly is locked) ─────────────────────
  function handleEndDateChange(val: string) {
    if (rateType === "monthly") return; // monthly end is computed-only
    setEndDate(val);
    if (startDate && val) {
      const n = calculateNights(parseLocalDate(startDate), parseLocalDate(val));
      if (n > 0) setPeriod(n);
    }
  }

  // ── Rate type change ──────────────────────────────────────────────────────
  function handleRateTypeChange(rt: "daily" | "monthly") {
    setRateType(rt);
    setSelectedUnits([]);
    setCustomRates({});
    // Re-snap period + endDate to new mode
    if (startDate && period > 0) {
      const start = parseLocalDate(startDate);
      if (rt === "monthly") {
        // Default to 1 month if current period is small (< 30 days)
        const m = Math.max(1, rateType === "daily" ? Math.floor(period / 30) : period);
        setPeriod(m);
        setEndDate(toDateInput(addCalendarMonths(start, m)));
      } else {
        // Keep same endDate if set, recalc period
        if (endDate) {
          const n = calculateNights(start, parseLocalDate(endDate));
          setPeriod(n > 0 ? n : 1);
        } else {
          const end = new Date(start);
          end.setDate(end.getDate() + period);
          setEndDate(toDateInput(end));
        }
      }
    }
  }

  // ── Fetch units ───────────────────────────────────────────────────────────
  // When the page is opened from a unit detail (?unitId=X), pre-select that
  // unit on the first availability fetch — but only if it actually came back
  // available for the chosen dates. Subsequent fetches behave normally.
  const defaultUnitConsumed = useRef(false);

  const fetchUnits = useCallback(async () => {
    if (!propertyId || !startDate || !endDate) return;
    setUnitsLoading(true);
    // Preserve the prefilled selection/rates on the FIRST edit-mode fetch only.
    const preservePrefill = editMode && !editPrefillConsumed.current;
    if (!preservePrefill) {
      setSelectedUnits([]);
      setCustomRates({});
      setCustomTotals({});
    }
    setConflictError(null);
    try {
      const params = new URLSearchParams({ propertyId, startDate, endDate, rateType });
      // Exclude this reservation so its own units aren't flagged occupied (QA #30).
      if (reservationId) params.set("excludeReservationId", reservationId);
      const res  = await fetch(`/api/units/availability?${params.toString()}`);
      const data = await res.json();
      const fetched: UnitOption[] = data.units ?? [];
      setUnits(fetched);
      setLongStayTiers(Array.isArray(data.longStayTiers) ? data.longStayTiers : []);
      if (data.vatTerms) setVatTerms(data.vatTerms);
      setUnitTypeFilter("ALL");
      if (preservePrefill) {
        editPrefillConsumed.current = true;
      } else if (defaultUnitId && !defaultUnitConsumed.current) {
        defaultUnitConsumed.current = true;
        const match = fetched.find((u) => u.id === defaultUnitId && u.available);
        if (match) setSelectedUnits([match.id]);
      }
    } catch {
      toast.error(tStep3("loadFailed"));
    } finally {
      setUnitsLoading(false);
    }
  }, [propertyId, startDate, endDate, rateType, tStep3, defaultUnitId, editMode, reservationId]);

  // ── Toggle unit selection ─────────────────────────────────────────────────
  function toggleUnit(unitId: string) {
    setSelectedUnits((prev) =>
      prev.includes(unitId) ? prev.filter((id) => id !== unitId) : [...prev, unitId],
    );
  }

  // ── Validation ────────────────────────────────────────────────────────────
  function canAdvance() {
    if (step === 1) return !!selectedTenant;
    if (step === 2) return !!propertyId && !!startDate && !!endDate && currentPeriod > 0;
    if (step === 3) return selectedUnits.length > 0;
    if (step === 4) return true;
    return false;
  }

  // Guard against a fast double-click on "Next" advancing two steps at once
  // (the functional setStep would otherwise run twice before a re-render).
  const advancingRef = useRef(false);
  useEffect(() => { advancingRef.current = false; }, [step]);
  async function advance() {
    if (advancingRef.current || !canAdvance()) return;
    advancingRef.current = true;
    if (step === 2) await fetchUnits();
    setStep((s) => s + 1);
  }

  // ── Submit ────────────────────────────────────────────────────────────────
  async function handleSubmit() {
    if (!selectedTenant || !startDate || !endDate || selectedUnits.length === 0) return;
    setSubmitting(true);
    try {
      const unitOverrides = selectedUnits
        .filter((id) => {
          const v = parseFloat(customRates[id] ?? "");
          return !isNaN(v) && v > 0;
        })
        .map((id) => ({ unitId: id, rateAmount: parseFloat(customRates[id]) }));

      // Edit mode → PUT the existing reservation; create mode → POST a new one.
      const res = await fetch(
        editMode ? `/api/reservations/${reservationId}` : "/api/reservations",
        {
          method:  editMode ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId:       selectedTenant.id,
            unitIds:        selectedUnits,
            startDate,
            endDate,
            rateType,
            source,
            notes:          notes || null,
            discountAmount: parseFloat(discount) || 0,
            unitOverrides,
            commission: commissionBody(commission, rateType === "monthly"),
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409 && data.error === "double_booking" && data.conflict) {
          setConflictError(data.conflict);
          setStep(3); // go back to unit selection step to show the conflict
        } else {
          toast.error(data.error ?? data.message ?? t(editMode ? "updateFailed" : "createFailed"));
        }
        return;
      }
      toast.success(t(editMode ? "updateSuccess" : "createSuccess"));
      router.push(`/dashboard/reservations/${data.reservation.id}`);
    } catch {
      toast.error(t("networkError"));
    } finally {
      setSubmitting(false);
    }
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="space-y-6">
      {/* Step indicator — spreads evenly + scrolls if needed on narrow screens (QA #15) */}
      <nav className="flex items-center justify-between sm:justify-center gap-0 overflow-x-auto">
        {STEP_DEFS.map((s, i) => {
          const done    = step > s.id;
          const current = step === s.id;
          const Icon    = s.icon;
          return (
            <div key={s.id} className="flex items-center">
              <button
                disabled={s.id > step}
                onClick={() => s.id < step && setStep(s.id)}
                className={`flex flex-col items-center gap-1 px-1.5 sm:px-3 py-2 rounded-lg transition-colors ${
                  current ? "text-blue-600" :
                  done    ? "text-green-600 hover:bg-gray-100 cursor-pointer" :
                            "text-gray-400 cursor-default"
                }`}
              >
                <div className={`flex h-8 w-8 items-center justify-center rounded-full border-2 transition-colors ${
                  current ? "border-blue-600 bg-blue-50" :
                  done    ? "border-green-500 bg-green-50" :
                            "border-gray-200 bg-white"
                }`}>
                  {done
                    ? <CheckCircleSolid className="h-5 w-5 text-green-500" />
                    : <Icon className={`h-4 w-4 ${current ? "text-blue-600" : "text-gray-400"}`} />
                  }
                </div>
                <span className="hidden sm:block text-xs font-medium">{tSteps(s.key)}</span>
              </button>
              {i < STEP_DEFS.length - 1 && (
                <ChevronRightIcon className="h-4 w-4 text-gray-300 flex-shrink-0 rtl:rotate-180" />
              )}
            </div>
          );
        })}
      </nav>

      {/* ── STEP 1: Tenant ─────────────────────────────────────────────────── */}
      {step === 1 && (
        <div className="rounded-xl border border-gray-200 bg-white p-4 sm:p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="text-lg font-semibold text-gray-900">{tStep1("title")}</h2>
            <button
              onClick={() => setShowAddTenant((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium border transition-colors ${
                showAddTenant
                  ? "bg-gray-900 border-gray-900 text-white"
                  : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
              }`}
            >
              <PlusIcon className="h-3.5 w-3.5" />
              {showAddTenant ? tCommon("cancel") : tStep1("addTenant")}
            </button>
          </div>

          {/* Quick Add Tenant inline */}
          {showAddTenant && (
            <div className="rounded-xl border-2 border-dashed border-blue-200 bg-blue-50/40 p-4">
              <p className="text-xs font-semibold text-blue-700 uppercase tracking-wider mb-3">
                {tStep1("newTenantHint")}
              </p>
              <TenantForm
                onSuccess={(tenant) => {
                  setSelectedTenant({
                    id:             tenant.id,
                    firstName:      tenant.firstName,
                    lastName:       tenant.lastName,
                    phone:          "",
                    email:          null,
                    classification: "regular",
                    nationality:    null,
                    idNumber:       null,
                  });
                  setShowAddTenant(false);
                }}
              />
            </div>
          )}

          {!showAddTenant && (
            <>
              {/* Search */}
              <SearchableSelect
                label={tStep1("searchPlaceholder")}
                placeholder={tStep1("searchPlaceholder")}
                options={tenantOptions}
                onCreate={() => setShowAddTenant(true)}
                emptyText={tStep1("noTenantsFound")}
                value={selectedTenant?.id ?? null}
                selectedOption={
                  selectedTenant
                    ? {
                        value: selectedTenant.id,
                        label: `${selectedTenant.firstName} ${selectedTenant.lastName}`,
                      }
                    : null
                }
                onValueChange={(v) => {
                  if (!v) { setSelectedTenant(null); return; }
                  if (selectedTenant?.id === v) return;
                  // Resolve from the cache populated by loadOptions — the
                  // search API can't look a tenant up by id (QA issue #16).
                  const found = tenantCache.current.get(v);
                  if (found) setSelectedTenant(found);
                }}
                renderOption={(opt) => {
                  const tn = (opt as SearchableSelectOption & { raw: TenantResult }).raw;
                  return (
                    <span className="flex w-full items-center gap-3">
                      <span
                        className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                          tn.classification === "vip"
                            ? "bg-yellow-100 text-yellow-800"
                            : tn.classification === "blacklisted"
                            ? "bg-red-100 text-red-700"
                            : "bg-blue-100 text-blue-700"
                        }`}
                      >
                        {tn.firstName[0]}
                        {tn.lastName[0]}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="font-medium text-sm text-fg">
                            {tn.firstName} {tn.lastName}
                          </span>
                          <ClassBadge c={tn.classification} t={tStep1} />
                        </span>
                        <span className="block text-xs text-fg-tertiary ltr-numbers">
                          {tn.phone}
                          {tn.nationality ? ` · ${tn.nationality}` : ""}
                        </span>
                      </span>
                    </span>
                  );
                }}
              />

              {/* Selected tenant card */}
              {selectedTenant && (
                <div className={`flex items-center gap-4 rounded-xl p-4 border-2 ${
                  selectedTenant.classification === "blacklisted" ? "border-red-200 bg-red-50" :
                  selectedTenant.classification === "vip" ? "border-yellow-200 bg-yellow-50" :
                  "border-green-200 bg-green-50"
                }`}>
                  <div className={`flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full text-lg font-bold ${
                    selectedTenant.classification === "vip" ? "bg-yellow-200 text-yellow-900" :
                    selectedTenant.classification === "blacklisted" ? "bg-red-200 text-red-900" :
                    "bg-green-200 text-green-900"
                  }`}>
                    {selectedTenant.firstName[0]}{selectedTenant.lastName[0]}
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-gray-900">{selectedTenant.firstName} {selectedTenant.lastName}</span>
                      <ClassBadge c={selectedTenant.classification} t={tStep1} />
                    </div>
                    {selectedTenant.phone && <div className="text-sm text-gray-600 ltr-numbers">{selectedTenant.phone}</div>}
                    {selectedTenant.nationality && <div className="text-xs text-gray-500">{selectedTenant.nationality}</div>}
                  </div>
                  <CheckCircleSolid className="h-6 w-6 text-green-500 flex-shrink-0" />
                </div>
              )}

              {selectedTenant?.classification === "blacklisted" && (
                <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 font-medium">
                  {tStep1("blacklistedWarning")}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ── STEP 2: Dates ──────────────────────────────────────────────────── */}
      {step === 2 && (
        <div className="rounded-xl border border-gray-200 bg-white p-4 sm:p-6 shadow-sm space-y-5">
          <h2 className="text-lg font-semibold text-gray-900">{tStep2("title")}</h2>

          <Select
            label={tStep2("property")}
            value={propertyId}
            onChange={(e) => setPropertyId(e.target.value)}
            options={properties.map((p) => ({ value: p.id, label: p.name }))}
            reserveMessageSpace={false}
          />

          {/* Rate type — workflow switch, kept inline */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">{tStep2("billingMode")}</label>
            <div className="flex gap-2">
              {(["daily", "monthly"] as const).map((rt) => (
                <button
                  key={rt}
                  onClick={() => handleRateTypeChange(rt)}
                  className={`flex-1 rounded-lg py-2.5 text-sm font-medium border transition-colors ${
                    rateType === rt
                      ? "bg-blue-600 border-blue-600 text-white"
                      : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                  }`}
                >
                  {rt === "daily" ? tStep2("dailyMode") : tStep2("monthlyMode")}
                </button>
              ))}
            </div>
            {rateType === "monthly" && (
              <p className="mt-1.5 text-xs text-gray-500">
                {tStep2("monthlyHint")}
              </p>
            )}
          </div>

          {/* Daily and monthly share the same clean layout: check-in date picker
              + a duration stepper (nights/months) + an auto-computed check-out.
              The daily-aware handlers already derive check-out from the count (QA #17). */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {/* No minDate: past start dates are allowed (warn-but-allow below). */}
            <DatePicker
              label={tStep2("checkInDate")}
              value={startDate ? parseLocalDate(startDate) : null}
              onValueChange={(d) => handleStartDateChange(d ? toDateInput(d) : "")}
              locale={dateFnsLocale}
              reserveMessageSpace={false}
            />
            <NumberField
              label={rateType === "daily" ? tStep2("numberOfNights") : tStep2("numberOfMonths")}
              stepper
              min={1}
              max={rateType === "daily" ? 90 : 24}
              step={1}
              precision={0}
              value={period}
              onValueChange={(v) => handlePeriodChange(v ?? 1)}
              helperText={rateType === "daily" ? tStep2("nightsHint") : tStep2("calendarMonthsOnly")}
              reserveMessageSpace={false}
            />
            <div>
              <label className="block text-[13px] font-medium text-fg leading-5">{tStep2("checkOutDate")}</label>
              <div className="mt-1 block w-full rounded-md border border-border-default bg-bg-subtle px-3 py-2 text-sm text-fg-secondary h-[38px] flex items-center">
                {endDate
                  ? <span className="ltr-numbers font-medium">{endDate}</span>
                  : <span className="text-fg-tertiary">{tStep2("autoComputed")}</span>}
              </div>
              <p className="mt-1 text-xs text-fg-tertiary">
                {rateType === "daily" ? tStep2("lockedHintNights") : tStep2("lockedHint")}
              </p>
            </div>
          </div>

          {/* Past start-date warning (allowed, but flagged) */}
          {startInPast && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-2.5 text-sm text-amber-800 flex items-start gap-2">
              <ExclamationTriangleIcon className="h-4 w-4 mt-0.5 flex-shrink-0" />
              <span>{tStep2("pastStartWarning")}</span>
            </div>
          )}

          {/* Duration summary chip */}
          {currentPeriod > 0 && startDate && endDate && (
            <div className="rounded-lg bg-blue-50 border border-blue-100 px-4 py-3 text-sm text-blue-700 flex items-center justify-between">
              <span className="font-semibold">
                {rateType === "daily"
                  ? tStep2("nightsSummary", { count: currentPeriod })
                  : tStep2("monthsSummary", { count: currentPeriod })}
              </span>
              <span className="text-blue-500 text-xs ltr-numbers">{startDate} → {endDate}</span>
            </div>
          )}
        </div>
      )}

      {/* ── STEP 3: Units ──────────────────────────────────────────────────── */}
      {step === 3 && (
        <div className="rounded-xl border border-gray-200 bg-white p-4 sm:p-6 shadow-sm space-y-4">

          {/* Minimum stay (Pricing → Stay rules): staff are warned, not blocked */}
          {belowMinStay && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-2.5 text-sm text-amber-800 flex items-start gap-2">
              <ExclamationTriangleIcon className="h-4 w-4 mt-0.5 flex-shrink-0" />
              <span>{tStep3("minStayWarning", { min: minStay, nights })}</span>
            </div>
          )}

          {/* Double-booking conflict error panel */}
          {conflictError && (
            <div className="rounded-xl border-2 border-red-300 bg-red-50 p-4">
              <div className="flex items-start gap-3">
                <div className="h-8 w-8 rounded-full bg-red-600 flex items-center justify-center shrink-0">
                  <XMarkIcon className="h-5 w-5 text-white" />
                </div>
                <div className="flex-1">
                  <p className="font-semibold text-red-800 text-sm">{tConflict("title")}</p>
                  <p
                    className="text-sm text-red-700 mt-0.5"
                    dangerouslySetInnerHTML={{ __html: tConflict("body", { unitName: conflictError.unitName }) }}
                  />
                  <div className="mt-2 bg-white border border-red-200 rounded-lg px-3 py-2 text-xs text-gray-700 space-y-0.5">
                    {conflictError.reservationNumber && (
                      <p>{tConflict("reservationLabel")} <span className="font-mono font-medium ltr-numbers">{conflictError.reservationNumber}</span></p>
                    )}
                    <p>{tConflict("guestLabel")} <span className="font-medium">{conflictError.guestName}</span></p>
                    <p>
                      {tConflict("datesLabel")}{" "}
                      <span className="font-medium ltr-numbers">
                        {format(new Date(conflictError.startDate), "d MMM yyyy", { locale: dateFnsLocale })}
                        {" → "}
                        {format(new Date(conflictError.endDate), "d MMM yyyy", { locale: dateFnsLocale })}
                      </span>
                    </p>
                  </div>
                  <p className="text-xs text-red-600 mt-2">{tConflict("hint")}</p>
                </div>
                <button
                  onClick={() => setConflictError(null)}
                  className="p-1 rounded hover:bg-red-100 text-red-400 hover:text-red-600"
                >
                  <XMarkIcon className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="text-lg font-semibold text-gray-900">{tStep3("title")}</h2>
            {selectedUnits.length > 0 && (
              <span className="inline-flex items-center rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-semibold text-blue-700">
                {tStep3("selectedCount", { count: selectedUnits.length })}
              </span>
            )}
          </div>

          {/* Unit type filter */}
          {availableUnitTypes.length > 1 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              {["ALL", ...availableUnitTypes].map((type) => (
                <button
                  key={type}
                  onClick={() => setUnitTypeFilter(type)}
                  className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
                    unitTypeFilter === type
                      ? "bg-gray-900 border-gray-900 text-white"
                      : "border-gray-200 bg-white text-gray-600 hover:border-gray-300"
                  }`}
                >
                  {type === "ALL" ? tStep3("allTypes") : unitTypeLabel(type)}
                </button>
              ))}
            </div>
          )}

          {unitsLoading && (
            <div className="text-center py-8 text-gray-500 text-sm">{tStep3("loadingAvailability")}</div>
          )}
          {!unitsLoading && filteredUnits.length === 0 && (
            <div className="text-center py-8 text-gray-500 text-sm">{tStep3("noUnits")}</div>
          )}

          {!unitsLoading && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredUnits.map((unit) => {
                const isSelected = selectedUnits.includes(unit.id);
                const canSelect  = unit.available;
                const rateStr  = customRates[unit.id] ?? "";
                const rateVal  = parseFloat(rateStr);
                const hasRate  = rateStr !== "" && !isNaN(rateVal) && rateVal > 0;
                const totalStr = customTotals[unit.id] ?? "";
                const totalVal = parseFloat(totalStr);
                const hasTotal = totalStr !== "" && !isNaN(totalVal) && totalVal > 0;
                const hasCustom = hasRate || hasTotal;
                const periodCount = rateType === "daily" ? nights : calMonths;
                const displaySubtotal = hasTotal
                  ? roundOMR(totalVal)
                  : hasRate
                  ? roundOMR(rateVal * periodCount)
                  : unit.subtotal;
                const displayRate = hasTotal && periodCount > 0
                  ? roundOMR(totalVal / periodCount)
                  : hasRate ? rateVal : unit.rateAmount;

                return (
                  <div key={unit.id} className={`rounded-xl border-2 transition-all ${
                    !canSelect   ? "border-gray-100 bg-gray-50 opacity-60 cursor-not-allowed" :
                    isSelected   ? "border-blue-600 bg-blue-50 shadow-sm" :
                                   "border-gray-200 bg-white hover:border-blue-300 hover:shadow-sm cursor-pointer"
                  }`}>
                    {/* Card header — click to select */}
                    <div
                      className="p-4 cursor-pointer"
                      onClick={() => canSelect && toggleUnit(unit.id)}
                    >
                      <div className="flex items-start justify-between mb-2">
                        <div className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          !unit.available ? "bg-red-100 text-red-700" : "bg-green-100 text-green-700"
                        }`}>
                          {unit.available ? tStep3("available") : tStep3("occupied")}
                        </div>
                        {isSelected && <CheckCircleSolid className="h-5 w-5 text-blue-600 flex-shrink-0" />}
                      </div>

                      <h3 className="font-semibold text-gray-900">{unit.name}</h3>
                      <p className="text-xs text-gray-500">
                        {unitTypeLabel(unit.unitType)}
                        {unit.floor > 0 ? ` · ${tStep3("floorSuffix", { n: unit.floor })}` : ""}
                        {" · "}<span className="ltr-numbers">{tStep3("bedBath", { bd: unit.bedrooms, ba: unit.bathrooms })}</span>
                        {unit.area ? ` · ${tStep3("areaSuffix", { area: unit.area })}` : ""}
                      </p>

                      {unit.available && (
                        <div className="mt-3 pt-3 border-t border-gray-100 flex items-end justify-between">
                          <div>
                            {/* Multi-segment stay (e.g. spans Khareef): show the
                                per-segment breakdown instead of a flat rate (QA #31). */}
                            {!hasCustom && unit.breakdown.length > 1 ? (
                              <div className="space-y-0.5">
                                {unit.breakdown.map((seg, i) => (
                                  <div key={i} className="text-[11px] text-gray-600 ltr-numbers">
                                    {rateType === "daily"
                                      ? tStep3("segNights", { n: seg.nights, amount: fmtOMR(seg.ratePerNight ?? 0) })
                                      : `${seg.label ?? ""} · ${fmtOMR(seg.monthlyRate ?? 0)}`}
                                    {seg.priceType === "SEASONAL" && (
                                      <span className="ms-1 text-yellow-700">🌟{seg.priceName ? ` ${seg.priceName}` : ""}</span>
                                    )}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <>
                                <span className={`text-xs ltr-numbers ${hasCustom ? "line-through text-gray-400" : "text-gray-500"}`}>
                                  {rateType === "daily"
                                    ? tStep3("perNight", { amount: fmtOMR(unit.rateAmount) })
                                    : tStep3("perMonth", { amount: fmtOMR(unit.rateAmount) })}
                                </span>
                                {unit.priceName && !hasCustom && (
                                  <div className="text-[10px] text-yellow-700 font-medium">🌟 {unit.priceName}</div>
                                )}
                              </>
                            )}
                            {hasCustom && (
                              <div className="text-[10px] text-purple-700 font-medium ltr-numbers">
                                {rateType === "daily"
                                  ? tStep3("customRateNight", { amount: fmtOMR(displayRate) })
                                  : tStep3("customRateMonth", { amount: fmtOMR(displayRate) })}
                              </div>
                            )}
                          </div>
                          <div className="text-end">
                            <div className="text-base font-bold text-gray-900 ltr-numbers">{fmtOMR(displaySubtotal)}</div>
                            <div className="text-[10px] text-gray-400">{tStep3("omrTotal")}</div>
                          </div>
                        </div>
                      )}

                      {!unit.available && unit.conflict && (
                        <div className="mt-2 pt-2 border-t border-gray-200">
                          <p className="text-[10px] text-red-600 font-medium">
                            {unit.conflict.reservationNumber ? <span className="ltr-numbers">#{unit.conflict.reservationNumber} · </span> : ""}
                            {unit.conflict.guestName}
                          </p>
                          <p className="text-[10px] text-gray-400 ltr-numbers">
                            {format(new Date(unit.conflict.startDate), "d MMM", { locale: dateFnsLocale })}
                            {" → "}
                            {format(new Date(unit.conflict.endDate), "d MMM", { locale: dateFnsLocale })}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Custom price inputs — shown when unit is selected */}
                    {isSelected && unit.available && (
                      <div className="px-4 pb-4 pt-2 border-t border-blue-100 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1 text-xs font-medium text-purple-700">
                            <PencilSquareIcon className="h-3.5 w-3.5" />
                            {tStep3("customPriceLabel")}
                          </span>
                          {hasCustom && (
                            <button
                              onClick={() => {
                                setCustomRates((p) => { const n = { ...p }; delete n[unit.id]; return n; });
                                setCustomTotals((p) => { const n = { ...p }; delete n[unit.id]; return n; });
                              }}
                              className="text-[10px] text-gray-400 hover:text-red-500 flex items-center gap-0.5"
                            >
                              <XMarkIcon className="h-3 w-3" /> {tStep3("reset")}
                            </button>
                          )}
                        </div>

                        {/* Rate per night/month */}
                        <NumberField
                          label={rateType === "daily" ? tStep3("ratePerNight") : tStep3("ratePerMonth")}
                          size="sm"
                          currency="OMR"
                          min={0}
                          placeholder={hasTotal
                            ? tStep3("ratePlaceholderFromTotal", { amount: fmtOMR(displayRate) })
                            : tStep3("ratePlaceholderDefault", { amount: fmtOMR(unit.rateAmount) })}
                          value={hasTotal ? "" : rateStr}
                          disabled={hasTotal}
                          onValueChange={(v) => {
                            setCustomRates((p) => ({ ...p, [unit.id]: v === null ? "" : String(v) }));
                            setCustomTotals((p) => { const n = { ...p }; delete n[unit.id]; return n; });
                          }}
                          reserveMessageSpace={false}
                        />

                        {/* OR divider */}
                        <div className="flex items-center gap-2">
                          <div className="flex-1 border-t border-gray-200" />
                          <span className="text-[10px] font-medium text-gray-400">{tStep3("or")}</span>
                          <div className="flex-1 border-t border-gray-200" />
                        </div>

                        {/* Total amount for the full period */}
                        <NumberField
                          label={rateType === "daily"
                            ? tStep3("totalForPeriodNights", { count: periodCount })
                            : tStep3("totalForPeriodMonths", { count: periodCount })}
                          size="sm"
                          currency="OMR"
                          min={0}
                          placeholder={hasRate
                            ? tStep3("totalPlaceholderFromRate", { amount: fmtOMR(displaySubtotal) })
                            : tStep3("totalPlaceholderDefault", { amount: fmtOMR(unit.subtotal) })}
                          value={hasRate ? "" : totalStr}
                          disabled={hasRate}
                          onValueChange={(v) => {
                            setCustomTotals((p) => ({ ...p, [unit.id]: v === null ? "" : String(v) }));
                            setCustomRates((p) => { const n = { ...p }; delete n[unit.id]; return n; });
                          }}
                          reserveMessageSpace={false}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── STEP 4: Pricing Summary ─────────────────────────────────────────── */}
      {step === 4 && (
        <div className="space-y-4">
          {belowMinStay && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-2.5 text-sm text-amber-800 flex items-start gap-2">
              <ExclamationTriangleIcon className="h-4 w-4 mt-0.5 flex-shrink-0" />
              <span>{tStep3("minStayWarning", { min: minStay, nights })}</span>
            </div>
          )}

          {selectedUnitObjects.map(({ unit, subtotal, customRate }) => {
            type BreakdownRow = { label: string; nights: number; rate: number; subtotal: number; priceName: string | null; isCustom: boolean };
            const breakdownRows: BreakdownRow[] = rateType === "daily"
              ? (() => {
                  if (customRate != null) {
                    return [{ label: `${startDate} → ${endDate}`, nights, rate: customRate, subtotal: roundOMR(customRate * nights), priceName: null, isCustom: true }];
                  }
                  const segs = unit.breakdown as ReturnType<typeof collapseToSegments>;
                  // collapseToSegments.endDate is the last *night*; show the
                  // checkout (last night + 1) so it reads as a half-open range (QA).
                  return segs.map((s) => ({ label: `${s.startDate} → ${nextDayStr(s.endDate)}`, nights: s.nights, rate: s.ratePerNight, subtotal: s.subtotal, priceName: s.priceName, isCustom: false }));
                })()
              : (() => {
                  const rate = customRate ?? unit.rateAmount;
                  const segs = buildCalendarMonthBreakdown(
                    parseLocalDate(startDate), calMonths, rate, customRate ? null : unit.priceName, "DEFAULT",
                  );
                  return segs.map((s) => ({ label: s.label, nights: s.nights, rate, subtotal: s.subtotal, priceName: s.priceName, isCustom: customRate != null }));
                })();

            return (
              <div key={unit.id} className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-gray-900">{unit.name}</h3>
                  <div className="flex items-center gap-2 text-sm text-gray-500">
                    {customRate != null && (
                      <span className="text-xs font-medium bg-purple-100 text-purple-700 rounded-full px-2 py-0.5">{tStep4("customRateBadge")}</span>
                    )}
                    <span className="ltr-numbers">
                      {rateType === "daily"
                        ? tStep4("perNight", { amount: fmtOMR(customRate ?? unit.rateAmount) })
                        : tStep4("perMonth", { amount: fmtOMR(customRate ?? unit.rateAmount) })}
                    </span>
                  </div>
                </div>

                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs font-medium text-gray-400 uppercase">
                      <th className="text-start pb-1">{tStep4("periodCol")}</th>
                      <th className="text-end pb-1">{rateType === "daily" ? tStep4("nightsCol") : tStep4("monthsCol")}</th>
                      <th className="text-end pb-1">{tStep4("rateCol")}</th>
                      <th className="text-end pb-1">{tStep4("amountCol")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {breakdownRows.map((row, i) => (
                      <tr key={i} className="text-gray-700">
                        <td className="py-1.5">
                          <div className="text-xs ltr-numbers">{row.label}</div>
                          {row.priceName && !row.isCustom && (
                            <div className="text-[10px] text-yellow-700">🌟 {row.priceName}</div>
                          )}
                          {row.isCustom && (
                            <div className="text-[10px] text-purple-700">{tStep4("customRateRow")}</div>
                          )}
                        </td>
                        <td className="text-end py-1.5 text-xs ltr-numbers">
                          {rateType === "daily" ? row.nights : 1}
                        </td>
                        <td className="text-end py-1.5 text-xs ltr-numbers">{fmtOMR(row.rate)}</td>
                        <td className="text-end py-1.5 font-medium ltr-numbers">{fmtOMR(row.subtotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-gray-200 font-semibold text-gray-900">
                      <td colSpan={3} className="pt-2 text-xs uppercase text-gray-500">{tStep4("unitTotal")}</td>
                      <td className="pt-2 text-end ltr-numbers">{fmtOMR(subtotal)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            );
          })}

          {/* Booking details */}
          <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm space-y-4">
            <h3 className="font-semibold text-gray-900">{tStep4("bookingDetails")}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <NumberField
                label={tStep4("discount")}
                placeholder={tStep4("discountPlaceholder")}
                currency="OMR"
                min={0}
                value={discount === "" ? "" : parseFloat(discount)}
                onValueChange={(v) => { setDiscountTouched(true); setDiscount(v === null ? "" : String(v)); }}
                reserveMessageSpace={false}
                helperText={longStay.tier ? tStep4("longStayHint", { percent: longStay.tier.percent, nights: longStay.tier.minNights, amount: fmtOMR(longStay.amount) }) : undefined}
              />
              <Select
                label={tStep4("source")}
                value={source}
                onChange={(e) => { setSource(e.target.value); setCommission((c) => ({ ...c, channelRate: null })); }}
                options={sourceOptions.map((k) => ({ value: k, label: tSrc.has(k) ? tSrc(k) : k }))}
                reserveMessageSpace={false}
              />
            </div>
            <div>
              <CommissionFields value={shownCommission} onChange={setCommission} options={commissionOptions} currentBroker={currentBroker} monthly={rateType === "monthly"} />
              <p className="mt-1.5 text-xs text-gray-500">{tCommission(rateType === "monthly" ? "rulesMonthly" : "rules")}</p>
            </div>
            <TextArea
              label={tStep4("notes")}
              placeholder={tStep4("notesPlaceholder")}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              minRows={2}
              maxRows={6}
              reserveMessageSpace={false}
            />
          </div>

          {/* Grand total */}
          <div className="rounded-xl border-2 border-blue-200 bg-blue-50 p-5">
            <div className="space-y-1.5 text-sm">
              <div className="flex justify-between text-gray-700">
                <span>{tStep4("subtotal")}</span>
                <span className="ltr-numbers">{fmtOMR(grandTotal.totalAmount)} {t("omr")}</span>
              </div>
              {grandTotal.discountAmount > 0 && (
                <div className="flex justify-between text-green-700">
                  <span>{tStep4("discountSummary")}</span>
                  <span className="ltr-numbers">− {fmtOMR(grandTotal.discountAmount)} {t("omr")}</span>
                </div>
              )}
              {taxRows({ ...grandTotal, vatInclusive: vatTerms.vatInclusive }).map((x) => (
                <div key={x.label} className="flex justify-between text-gray-600">
                  <span>{tVat(x.label)}</span>
                  <span className="ltr-numbers">{fmtOMR(x.amount)} {t("omr")}</span>
                </div>
              ))}
              <div className="flex justify-between font-bold text-gray-900 text-base pt-2 border-t border-blue-200">
                <span>{tStep4("grandTotal")}</span>
                <span className="ltr-numbers">{fmtOMR(grandTotal.grandTotal)} {t("omr")}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── STEP 5: Confirm ────────────────────────────────────────────────── */}
      {step === 5 && (
        <div className="rounded-xl border border-gray-200 bg-white p-4 sm:p-6 shadow-sm space-y-5">
          <h2 className="text-lg font-semibold text-gray-900">{tStep5("title")}</h2>

          {selectedTenant && (
            <div className="flex items-center gap-3 p-4 bg-gray-50 rounded-lg border border-gray-100">
              <UserIcon className="h-5 w-5 text-gray-400 flex-shrink-0" />
              <div>
                <div className="font-medium text-gray-900">{selectedTenant.firstName} {selectedTenant.lastName}</div>
                {selectedTenant.phone && <div className="text-sm text-gray-500 ltr-numbers">{selectedTenant.phone}</div>}
              </div>
            </div>
          )}

          <div className="flex items-center gap-3 p-4 bg-gray-50 rounded-lg border border-gray-100">
            <CalendarIcon className="h-5 w-5 text-gray-400 flex-shrink-0" />
            <div>
              <div className="font-medium text-gray-900 ltr-numbers">{startDate} → {endDate}</div>
              <div className="text-sm text-gray-500">
                {rateType === "daily"
                  ? tStep5("rateLineDaily", { count: nights })
                  : tStep5("rateLineMonthly", { count: calMonths })}
              </div>
            </div>
          </div>

          <div className="p-4 bg-gray-50 rounded-lg border border-gray-100 space-y-1">
            <div className="flex items-center gap-2 mb-2">
              <HomeIcon className="h-5 w-5 text-gray-400" />
              <span className="font-medium text-gray-900">{tStep5("unitsCount", { count: selectedUnitObjects.length })}</span>
            </div>
            {selectedUnitObjects.map(({ unit, subtotal, customRate }) => (
              <div key={unit.id} className="flex justify-between text-sm text-gray-700">
                <span>
                  {unit.name}
                  <span className="text-gray-400 ms-1">({unitTypeLabel(unit.unitType)})</span>
                  {customRate != null && <span className="ms-1 text-xs text-purple-600">{tStep5("customRateInline")}</span>}
                </span>
                <span className="font-medium ltr-numbers">{fmtOMR(subtotal)} {t("omr")}</span>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-3 p-4 bg-blue-50 rounded-lg border border-blue-100">
            <CurrencyDollarIcon className="h-5 w-5 text-blue-500 flex-shrink-0" />
            <div className="flex-1">
              <div className="font-bold text-gray-900 text-lg ltr-numbers">{fmtOMR(grandTotal.grandTotal)} {t("omr")}</div>
              {taxRows({ ...grandTotal, vatInclusive: true }).map((x) => (
                <div key={x.label} className="text-xs text-gray-500">{tVat(x.label)}: <span className="ltr-numbers">{fmtOMR(x.amount)} {t("omr")}</span></div>
              ))}
              {grandTotal.discountAmount > 0 && (
                <div className="text-xs text-gray-500">{tStep5("afterDiscount", { amount: fmtOMR(grandTotal.discountAmount) })}</div>
              )}
            </div>
          </div>

          <Button
            type="button"
            onClick={handleSubmit}
            loading={submitting}
            size="lg"
            fullWidth
            rightIcon={<CheckCircleIcon className="h-5 w-5" />}
          >
            {editMode ? tStep5("saveChanges") : tStep5("submit")}
          </Button>
        </div>
      )}

      {/* ── Navigation ─────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between">
        <Button
          variant="secondary"
          onClick={() => setStep((s) => s - 1)}
          disabled={step === 1}
          leftIcon={<ChevronLeftIcon className="h-4 w-4 rtl:rotate-180" />}
        >
          {tNav("back")}
        </Button>

        {step < 5 && (
          <Button
            onClick={advance}
            disabled={!canAdvance()}
            rightIcon={<ChevronRightIcon className="h-4 w-4 rtl:rotate-180" />}
          >
            {step === 4 ? tNav("reviewConfirm") : tNav("next")}
          </Button>
        )}
      </div>
    </div>
  );
}
