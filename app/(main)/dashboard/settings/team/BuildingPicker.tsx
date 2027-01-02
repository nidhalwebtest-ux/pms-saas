"use client";

import { useTranslations } from "next-intl";
import { Checkbox } from "@/components/ui";

export interface BuildingChoice { all: boolean; propertyIds: string[] }

/** "All buildings" or a chosen list. `allowAll` is false for someone who only sees some buildings. */
export default function BuildingPicker({
  buildings, value, onChange, allowAll = true, disabled = false,
}: {
  buildings: { id: string; name: string }[];
  value: BuildingChoice;
  onChange: (v: BuildingChoice) => void;
  allowAll?: boolean;
  disabled?: boolean;
}) {
  const t = useTranslations("settings.team.buildings");
  const radio = (all: boolean, label: string, hint: string) => (
    <label className={`flex flex-1 items-start gap-2.5 rounded-lg border p-3 ${value.all === all ? "border-blue-500 bg-blue-50" : "border-gray-200"} ${disabled || (all && !allowAll) ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}>
      <input type="radio" name="building-access" checked={value.all === all} disabled={disabled || (all && !allowAll)} onChange={() => onChange({ ...value, all })} className="mt-0.5 h-4 w-4 accent-blue-600" />
      <span>
        <span className="block text-sm font-medium text-gray-900">{label}</span>
        <span className="block text-xs text-gray-500">{hint}</span>
      </span>
    </label>
  );
  return (
    <fieldset className="space-y-3">
      <legend className="sr-only">{t("title")}</legend>
      <div className="flex flex-col gap-3 sm:flex-row">
        {radio(true, t("allBuildings"), t("allHint"))}
        {radio(false, t("specific"), t("specificHint"))}
      </div>
      {!value.all && (
        buildings.length === 0 ? <p className="text-sm text-gray-500">{t("noBuildings")}</p> : (
          <div className="grid max-h-56 grid-cols-1 gap-2 overflow-y-auto rounded-lg border border-gray-200 p-3 sm:grid-cols-2">
            {buildings.map((b) => (
              <Checkbox
                key={b.id} label={b.name} disabled={disabled} checked={value.propertyIds.includes(b.id)}
                onChange={(e) => onChange({
                  ...value,
                  propertyIds: e.target.checked ? [...value.propertyIds, b.id] : value.propertyIds.filter((x) => x !== b.id),
                })}
              />
            ))}
          </div>
        )
      )}
    </fieldset>
  );
}
