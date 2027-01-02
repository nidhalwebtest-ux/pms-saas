"use client";

import { useState, useTransition, useRef } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  CheckIcon,
  PhotoIcon,
  XMarkIcon,
  ExclamationCircleIcon,
} from "@heroicons/react/24/outline";
import { updateOrganization } from "./actions";
import { STAMP_MAX_BYTES } from "@/lib/company-stamp-type";
import { Alert, Button } from "@/components/ui";

const TIMEZONES = [
  { value: "Asia/Muscat",       label: "(GMT+4) Asia/Muscat — Oman" },
  { value: "Asia/Dubai",        label: "(GMT+4) Asia/Dubai — UAE" },
  { value: "Asia/Riyadh",       label: "(GMT+3) Asia/Riyadh — Saudi Arabia" },
  { value: "Asia/Kuwait",       label: "(GMT+3) Asia/Kuwait — Kuwait" },
  { value: "Asia/Bahrain",      label: "(GMT+3) Asia/Bahrain — Bahrain" },
  { value: "Asia/Qatar",        label: "(GMT+3) Asia/Qatar — Qatar" },
  { value: "Africa/Cairo",      label: "(GMT+2) Africa/Cairo — Egypt" },
  { value: "Europe/London",     label: "(GMT+0) Europe/London — UK" },
  { value: "America/New_York",  label: "(GMT-5) America/New_York — US Eastern" },
];

const CURRENCIES = [
  { value: "OMR", label: "OMR — Omani Rial" },
  { value: "USD", label: "USD — US Dollar" },
  { value: "EUR", label: "EUR — Euro" },
  { value: "AED", label: "AED — UAE Dirham" },
  { value: "SAR", label: "SAR — Saudi Riyal" },
  { value: "BHD", label: "BHD — Bahraini Dinar" },
  { value: "KWD", label: "KWD — Kuwaiti Dinar" },
  { value: "QAR", label: "QAR — Qatari Riyal" },
];

type FormState = {
  name: string;
  phone: string;
  address: string;
  city: string;
  area: string;
  logo: string | null;
  timezone: string;
  currency: string;
  pdfBrandColor: string;
  pdfFooterText: string;
  pdfFooterTextAr: string;
  pdfPaperSize: string;
  pdfShowLogo: boolean;
  pdfShowSignature: boolean;
  pdfShowPaymentHistory: boolean;
  pdfShowNotes: boolean;
  nameAr: string;
  crNumber: string;
  pdfInvoiceTerms: string;
  pdfInvoiceTermsAr: string;
  pdfReservationTerms: string;
  pdfReservationTermsAr: string;
  hasStamp: boolean;
  stampPreview: string | null;
};

const DETAIL_KEYS = [
  "nameAr", "crNumber", "pdfInvoiceTerms", "pdfInvoiceTermsAr", "pdfReservationTerms", "pdfReservationTermsAr",
] as const;

export default function OrgSettingsForm({ org }: { org: FormState }) {
  const t       = useTranslations("settings.organization");
  const tErr    = useTranslations("auth.onboarding.errors");
  const router  = useRouter();
  const [form, setForm] = useState<FormState>(org);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [fieldError, setFieldError] = useState<{ field: "name"; message: string } | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);
  const [stampFile, setStampFile] = useState<{ file: File; url: string } | null>(null);
  const [removeStamp, setRemoveStamp] = useState(false);
  const stampRef = useRef<HTMLInputElement>(null);
  const hasStamp = !!stampFile || (org.hasStamp && !removeStamp);
  const stampUrl = stampFile?.url ?? (removeStamp ? null : org.stampPreview);

  const dirty =
    form.name     !== org.name     ||
    form.phone    !== org.phone    ||
    form.address  !== org.address  ||
    form.city     !== org.city     ||
    form.area     !== org.area     ||
    form.timezone !== org.timezone ||
    form.currency !== org.currency ||
    form.pdfBrandColor         !== org.pdfBrandColor         ||
    form.pdfFooterText         !== org.pdfFooterText         ||
    form.pdfFooterTextAr       !== org.pdfFooterTextAr       ||
    form.pdfPaperSize          !== org.pdfPaperSize          ||
    form.pdfShowLogo           !== org.pdfShowLogo           ||
    form.pdfShowSignature      !== org.pdfShowSignature      ||
    form.pdfShowPaymentHistory !== org.pdfShowPaymentHistory ||
    form.pdfShowNotes          !== org.pdfShowNotes          ||
    DETAIL_KEYS.some((k) => form[k] !== org[k]) ||
    stampFile     !== null         ||
    removeStamp                    ||
    logoFile      !== null         ||
    removeLogo;

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((p) => ({ ...p, [key]: value }));
    setBannerError(null);
    if (fieldError && key === fieldError.field) setFieldError(null);
  }

  const previewLogoUrl = logoFile
    ? URL.createObjectURL(logoFile)
    : removeLogo
      ? null
      : form.logo;

  function handleSave() {
    setBannerError(null);
    setFieldError(null);

    startTransition(async () => {
      const fd = new FormData();
      fd.append("name",     form.name.trim());
      fd.append("phone",    form.phone.trim());
      fd.append("address",  form.address.trim());
      fd.append("city",     form.city.trim());
      fd.append("area",     form.area.trim());
      fd.append("timezone", form.timezone);
      fd.append("currency", form.currency);
      fd.append("pdfBrandColor",   form.pdfBrandColor);
      fd.append("pdfFooterText",   form.pdfFooterText.trim());
      fd.append("pdfFooterTextAr", form.pdfFooterTextAr.trim());
      fd.append("pdfPaperSize",    form.pdfPaperSize);
      if (form.pdfShowLogo)           fd.append("pdfShowLogo", "1");
      if (form.pdfShowSignature)      fd.append("pdfShowSignature", "1");
      if (form.pdfShowPaymentHistory) fd.append("pdfShowPaymentHistory", "1");
      if (form.pdfShowNotes)          fd.append("pdfShowNotes", "1");
      for (const k of DETAIL_KEYS) fd.append(k, form[k].trim());
      if (stampFile) fd.append("stamp", stampFile.file);
      if (removeStamp) fd.append("removeStamp", "1");
      if (logoFile) fd.append("logo", logoFile);
      if (removeLogo) fd.append("removeLogo", "1");

      let result;
      try {
        result = await updateOrganization(fd);
      } catch {
        setBannerError(tErr("generic"));
        return;
      }

      if (result.ok) {
        toast.success(t("savedToast"));
        setLogoFile(null);
        setRemoveLogo(false);
        setStampFile(null);
        setRemoveStamp(false);
        router.refresh();
        return;
      }

      if (result.field === "stamp") {
        setBannerError(t("details.stampFailed"));
        return;
      }

      const errKey = `${result.error}` as
        | "name_required" | "name_too_long" | "duplicate_name"
        | "city_required" | "generic" | "unauthorized" | "no_org" | "forbidden";
      const message = (errKey === "name_required" || errKey === "name_too_long" ||
                       errKey === "duplicate_name" || errKey === "city_required" ||
                       errKey === "generic")
        ? tErr(errKey)
        : tErr("generic");

      if (result.field === "name") {
        setFieldError({ field: "name", message });
      } else {
        setBannerError(message);
      }
    });
  }

  return (
    <div className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-gray-900/5 space-y-5">
      {bannerError && <Alert variant="error" description={bannerError} />}

      {/* Company name */}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1.5">
          {t("nameLabel")} <span className="text-blue-600">*</span>
        </label>
        <input
          type="text"
          value={form.name}
          onChange={(e) => set("name", e.target.value)}
          aria-invalid={!!fieldError || undefined}
          className={`w-full rounded-lg border px-3 py-2 text-sm transition focus:outline-none focus:ring-2 ${
            fieldError
              ? "border-red-300 bg-red-50 focus:ring-red-400"
              : "border-gray-300 bg-white focus:border-blue-500 focus:ring-blue-500/30"
          }`}
        />
        {fieldError && (
          <p className="mt-1.5 flex items-center gap-1 text-xs text-red-600">
            <ExclamationCircleIcon className="h-3.5 w-3.5 flex-shrink-0" />
            {fieldError.message}
          </p>
        )}
      </div>

      {/* Arabic name + CR number */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="org-name-ar" className="block text-sm font-medium text-gray-700 mb-1.5">{t("details.nameAr")}</label>
          <input id="org-name-ar" type="text" dir="rtl" maxLength={100} value={form.nameAr} onChange={(e) => set("nameAr", e.target.value)} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30" />
        </div>
        <div>
          <label htmlFor="org-cr" className="block text-sm font-medium text-gray-700 mb-1.5">{t("details.crNumber")}</label>
          <input id="org-cr" type="text" dir="ltr" maxLength={30} value={form.crNumber} onChange={(e) => set("crNumber", e.target.value)} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30" />
        </div>
      </div>

      {/* Phone */}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1.5">
          {t("phoneLabel")}
        </label>
        <input
          type="tel"
          value={form.phone}
          onChange={(e) => set("phone", e.target.value)}
          className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
        />
      </div>

      {/* Address */}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1.5">
          {t("addressLabel")}
        </label>
        <input
          type="text"
          value={form.address}
          onChange={(e) => set("address", e.target.value)}
          className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
        />
      </div>

      {/* City + Area */}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">
            {t("cityLabel")} <span className="text-blue-600">*</span>
          </label>
          <input
            type="text"
            value={form.city}
            onChange={(e) => set("city", e.target.value)}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">
            {t("areaLabel")}
          </label>
          <input
            type="text"
            value={form.area}
            onChange={(e) => set("area", e.target.value)}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
        </div>
      </div>

      {/* Timezone + Currency */}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">
            {t("timezoneLabel")}
          </label>
          <select
            value={form.timezone}
            onChange={(e) => set("timezone", e.target.value)}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            {TIMEZONES.map((tz) => (
              <option key={tz.value} value={tz.value}>{tz.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1.5">
            {t("currencyLabel")}
          </label>
          <select
            value={form.currency}
            onChange={(e) => set("currency", e.target.value)}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            {CURRENCIES.map((c) => (
              <option key={c.value} value={c.value}>{c.label}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Logo */}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1.5">
          {t("logoLabel")}
        </label>
        <div
          onClick={() => inputRef.current?.click()}
          className="relative flex cursor-pointer items-center gap-4 rounded-lg border border-dashed border-gray-300 bg-gray-50 px-4 py-3 transition hover:border-blue-400 hover:bg-blue-50/30"
        >
          {previewLogoUrl ? (
            <Image
              src={previewLogoUrl}
              alt={t("logoLabel")}
              width={56}
              height={56}
              className="h-14 w-14 rounded-lg object-cover ring-1 ring-gray-200"
              unoptimized
            />
          ) : (
            <div className="flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-lg bg-white ring-1 ring-gray-200">
              <PhotoIcon className="h-7 w-7 text-gray-300" />
            </div>
          )}
          <div className="flex-1">
            <p className="text-sm font-medium text-gray-700">
              {logoFile ? logoFile.name : previewLogoUrl ? t("logoChange") : t("logoUpload")}
            </p>
            <p className="text-xs text-gray-500 mt-0.5">{t("logoHint")}</p>
          </div>
          {(logoFile || (form.logo && !removeLogo)) && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLogoFile(null);
                setRemoveLogo(true);
              }}
              className="rounded-full bg-white p-1.5 text-gray-400 ring-1 ring-gray-200 hover:bg-red-50 hover:text-red-600 transition"
              title={t("logoRemove")}
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          )}
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/svg+xml,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            if (f && f.size > 2 * 1024 * 1024) {
              toast.error(t("logoTooLarge"));
              return;
            }
            setLogoFile(f);
            setRemoveLogo(false);
          }}
        />
      </div>

      {/* ── Document / PDF customization ───────────────────────────────── */}
      <div className="pt-4 border-t border-gray-100">
        <h3 className="text-sm font-semibold text-gray-900">{t("pdf.heading")}</h3>
        <p className="text-xs text-gray-500 mt-0.5 mb-4">{t("pdf.subtitle")}</p>

        {/* Brand color + paper size */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">{t("pdf.brandColor")}</label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={form.pdfBrandColor}
                onChange={(e) => set("pdfBrandColor", e.target.value)}
                className="h-9 w-12 cursor-pointer rounded border border-gray-300 bg-white p-0.5"
              />
              <input
                type="text"
                value={form.pdfBrandColor}
                onChange={(e) => set("pdfBrandColor", e.target.value)}
                className="w-28 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm ltr-numbers focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">{t("pdf.paperSize")}</label>
            <select
              value={form.pdfPaperSize}
              onChange={(e) => set("pdfPaperSize", e.target.value)}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              <option value="A4">A4</option>
              <option value="Letter">Letter</option>
            </select>
          </div>
        </div>

        {/* Footer text EN + AR */}
        <div className="grid grid-cols-2 gap-4 mt-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">{t("pdf.footerText")}</label>
            <input
              type="text"
              value={form.pdfFooterText}
              onChange={(e) => set("pdfFooterText", e.target.value)}
              placeholder={t("pdf.footerPlaceholder")}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">{t("pdf.footerTextAr")}</label>
            <input
              type="text"
              dir="rtl"
              value={form.pdfFooterTextAr}
              onChange={(e) => set("pdfFooterTextAr", e.target.value)}
              placeholder={t("pdf.footerPlaceholderAr")}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>
        </div>

        {/* Section toggles */}
        <div className="mt-4 space-y-2.5">
          {([
            ["pdfShowLogo", "showLogo"],
            ["pdfShowSignature", "showSignature"],
            ["pdfShowPaymentHistory", "showPaymentHistory"],
            ["pdfShowNotes", "showNotes"],
          ] as const).map(([key, labelKey]) => (
            <label key={key} className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form[key]}
                onChange={(e) => set(key, e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
              />
              <span className="text-sm text-gray-700">{t(`pdf.${labelKey}`)}</span>
            </label>
          ))}
        </div>
      </div>

      {/* ── Terms + stamp ──────────────────────────────────────────────── */}
      <div className="pt-4 border-t border-gray-100 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-gray-900">{t("details.heading")}</h3>
          <p className="text-xs text-gray-500 mt-0.5">{t("details.subtitle")}</p>
        </div>

        {([
          ["pdfInvoiceTerms", "pdfInvoiceTermsAr", "invoiceTerms"],
          ["pdfReservationTerms", "pdfReservationTermsAr", "reservationTerms"],
        ] as const).map(([en, ar, label]) => (
          <div key={en} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {([[en, "ltr", label], [ar, "rtl", `${label}Ar`]] as const).map(([key, dir, text]) => (
              <div key={key}>
                <label htmlFor={key} className="block text-sm font-medium text-gray-700 mb-1.5">{t(`details.${text}`)}</label>
                <textarea
                  id={key}
                  dir={dir}
                  rows={5}
                  maxLength={2000}
                  value={form[key]}
                  onChange={(e) => set(key, e.target.value)}
                  placeholder={t(`details.${text}Placeholder`)}
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>
            ))}
          </div>
        ))}

        <div>
          <span className="block text-sm font-medium text-gray-700 mb-1.5">{t("details.stamp")}</span>
          <div className="flex items-center gap-4 rounded-lg border border-dashed border-gray-300 bg-gray-50 px-4 py-3">
            {stampUrl ? (
              <Image src={stampUrl} alt={t("details.stamp")} width={80} height={80} unoptimized className="h-20 w-20 rounded-lg bg-white object-contain ring-1 ring-gray-200" />
            ) : (
              <div className="flex h-20 w-20 flex-shrink-0 items-center justify-center rounded-lg bg-white ring-1 ring-gray-200">
                <PhotoIcon className="h-7 w-7 text-gray-300" />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <button type="button" onClick={() => stampRef.current?.click()} className="text-sm font-medium text-blue-700 hover:underline">
                {hasStamp ? t("details.stampChange") : t("details.stampUpload")}
              </button>
              <p className="text-xs text-gray-500 mt-0.5">{t("details.stampHint")}</p>
            </div>
            {hasStamp && (
              <button
                type="button"
                onClick={() => { setStampFile(null); setRemoveStamp(org.hasStamp); }}
                className="rounded-full bg-white p-1.5 text-gray-400 ring-1 ring-gray-200 hover:bg-red-50 hover:text-red-600 transition"
                title={t("details.stampRemove")}
                aria-label={t("details.stampRemove")}
              >
                <XMarkIcon className="h-4 w-4" />
              </button>
            )}
          </div>
          <input
            ref={stampRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              if (file.size > STAMP_MAX_BYTES) {
                toast.error(t("details.stampTooLarge"));
                return;
              }
              setStampFile({ file, url: URL.createObjectURL(file) });
              setRemoveStamp(false);
            }}
          />
        </div>
      </div>

      {/* Save */}
      <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-100">
        {dirty && (
          <button
            type="button"
            onClick={() => {
              setForm(org);
              setLogoFile(null);
              setRemoveLogo(false);
              setStampFile(null);
              setRemoveStamp(false);
              setFieldError(null);
              setBannerError(null);
            }}
            disabled={isPending}
            className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            {t("revert")}
          </button>
        )}
        <Button
          type="button"
          onClick={handleSave}
          loading={isPending}
          disabled={!dirty}
          leftIcon={<CheckIcon className="h-4 w-4" />}
        >
          {t("save")}
        </Button>
      </div>
    </div>
  );
}
