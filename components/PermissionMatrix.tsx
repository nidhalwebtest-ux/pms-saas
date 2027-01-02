"use client";

import { useTranslations } from "next-intl";
import { ChevronDownIcon } from "@heroicons/react/24/outline";
import {
  PERMISSION_GROUPS, PERMISSION_LEVELS, reportSlug,
  type EntityDef, type PermissionGroup, type PermissionLevel, type PermissionMap,
} from "@/lib/rbac";

/**
 * The permission grid, used for roles and for one employee's personal permissions.
 * With `base` (the role's own permissions) every entry that differs is marked, and the
 * groups start closed so the page stays short.
 */
export default function PermissionMatrix({
  value, onChange, readOnly = false, base,
}: {
  value: PermissionMap;
  onChange?: (next: PermissionMap) => void;
  readOnly?: boolean;
  base?: PermissionMap;
}) {
  const t = useTranslations("settings.rolePermissions");
  const tReports = useTranslations("reports");

  // Reports use their own i18n namespace; actions/CRUD live under rolePermissions.
  const label = (e: EntityDef) => {
    const slug = reportSlug(e.key);
    if (slug) return tReports(`items.${slug}`);
    return e.kind === "toggle" ? t(`actions.${e.key}`) : t(`entities.${e.key}`);
  };
  const subLabel = (e: EntityDef) => (reportSlug(e.key) ? tReports(`groups.${e.sub}`) : t(`actionGroups.${e.sub}`));
  const set = (keys: string[], level: PermissionLevel) => {
    if (!readOnly) onChange?.({ ...value, ...Object.fromEntries(keys.map((k) => [k, level])) });
  };
  const changed = (key: string) => !!base && value[key] !== base[key];

  const row = (e: EntityDef) => {
    const on = value[e.key] !== "NONE";
    return (
      <div className={`flex flex-col gap-2 px-5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 ${changed(e.key) ? "bg-warning-50" : ""}`}>
        <span className="flex items-center gap-2 text-sm text-gray-700">
          {label(e)}
          {changed(e.key) && (
            <span className="rounded-full bg-warning-100 px-2 py-0.5 text-[11px] font-medium text-warning-700">{t("changedFromRole")}</span>
          )}
        </span>
        {e.kind === "toggle" ? (
          <button
            type="button" role="switch" aria-checked={on} aria-label={label(e)} disabled={readOnly}
            onClick={() => set([e.key], on ? "NONE" : "FULL")}
            className={`relative inline-flex h-[20px] w-[36px] shrink-0 items-center rounded-full transition-colors ${on ? "bg-blue-600" : "bg-gray-200"} ${readOnly ? "cursor-not-allowed opacity-60" : ""}`}
          >
            <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${on ? "translate-x-[18px] rtl:-translate-x-[18px]" : "translate-x-[2px] rtl:-translate-x-[2px]"}`} />
          </button>
        ) : (
          <div role="group" aria-label={label(e)} className="inline-flex self-start rounded-lg ring-1 ring-gray-200 overflow-hidden divide-x rtl:divide-x-reverse divide-gray-200">
            {PERMISSION_LEVELS.map((lv) => {
              const active = value[e.key] === lv;
              const tone = !active ? "text-gray-500 hover:bg-gray-100"
                : lv === "NONE" ? "bg-gray-200 text-gray-700"
                : lv === "FULL" ? "bg-blue-600 text-white" : "bg-blue-500 text-white";
              return (
                <button
                  key={lv} type="button" disabled={readOnly} aria-pressed={active}
                  onClick={() => set([e.key], lv)}
                  className={`px-2.5 py-1 text-xs font-medium transition-colors ${tone} ${readOnly ? "cursor-not-allowed" : ""}`}
                >
                  {t(`levels.${lv}`)}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const bulk = (g: PermissionGroup) => {
    if (readOnly) return null;
    const keys = g.entities.map((e) => e.key);
    const btn = "rounded-lg border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-600 hover:bg-gray-50";
    return g.entities.some((e) => e.kind === "toggle") ? (
      <div className="flex items-center gap-1.5">
        <button type="button" onClick={() => set(keys, "FULL")} className={btn}>{t("allOn")}</button>
        <button type="button" onClick={() => set(keys, "NONE")} className={btn}>{t("allOff")}</button>
      </div>
    ) : (
      <label className="flex items-center gap-1.5 text-xs text-gray-400">
        {t("setAll")}
        <select
          value=""
          onChange={(e) => e.target.value && set(keys, e.target.value as PermissionLevel)}
          className="rounded-lg border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900 focus:border-blue-500 focus:outline-none"
        >
          <option value="" disabled>—</option>
          {PERMISSION_LEVELS.map((lv) => <option key={lv} value={lv}>{t(`levels.${lv}`)}</option>)}
        </select>
      </label>
    );
  };

  const rows = (g: PermissionGroup) => (
    <div className="divide-y divide-gray-100">
      {g.entities.map((e, i) => (
        <div key={e.key}>
          {e.kind === "toggle" && !!e.sub && e.sub !== g.entities[i - 1]?.sub && (
            <div className="px-5 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400">{subLabel(e)}</div>
          )}
          {row(e)}
        </div>
      ))}
    </div>
  );

  const card = "rounded-xl bg-white shadow-sm ring-1 ring-gray-200 overflow-hidden";
  const title = (g: PermissionGroup) => <h3 className="text-sm font-semibold text-gray-900">{t(`groups.${g.key}`)}</h3>;

  return (
    <div className={base ? "space-y-3" : "space-y-5"}>
      {PERMISSION_GROUPS.map((g) => {
        if (!base) {
          return (
            <div key={g.key} className={card}>
              <div className="flex items-center justify-between px-5 py-3 bg-gray-50 border-b border-gray-100">{title(g)}{bulk(g)}</div>
              {rows(g)}
            </div>
          );
        }
        const on = g.entities.filter((e) => value[e.key] !== "NONE").length;
        const diff = g.entities.filter((e) => changed(e.key)).length;
        return (
          <details key={g.key} className={`group ${card}`}>
            <summary className="flex cursor-pointer list-none items-center gap-3 bg-gray-50 px-5 py-3 [&::-webkit-details-marker]:hidden">
              <ChevronDownIcon className="h-4 w-4 shrink-0 text-gray-400 transition-transform group-open:rotate-180" />
              {title(g)}
              <span className="text-xs text-gray-500">{t("accessSummary", { granted: on, total: g.entities.length })}</span>
              {diff > 0 && (
                <span className="ms-auto rounded-full bg-warning-100 px-2 py-0.5 text-[11px] font-medium text-warning-700">{t("changedCount", { count: diff })}</span>
              )}
            </summary>
            {!readOnly && <div className="flex justify-end border-t border-gray-100 px-5 py-2">{bulk(g)}</div>}
            <div className="border-t border-gray-100">{rows(g)}</div>
          </details>
        );
      })}
    </div>
  );
}
