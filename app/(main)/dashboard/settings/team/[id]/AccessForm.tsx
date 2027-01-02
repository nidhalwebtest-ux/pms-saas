"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button, Select } from "@/components/ui";
import PermissionMatrix from "@/components/PermissionMatrix";
import { overridesFrom, type PermissionMap } from "@/lib/rbac";
import BuildingPicker, { type BuildingChoice } from "../BuildingPicker";
import { updateMemberAccess } from "../actions";

export default function AccessForm({
  memberId, roles, roleId: savedRole, permissions, buildings, assigned, canEditRole, canEditBuildings, allBuildingsAllowed, isMe,
}: {
  memberId: string;
  roles: { id: string; name: string; key: string | null; permissions: PermissionMap }[];
  roleId: string;
  /** What the employee can do today: the role plus their own exceptions. */
  permissions: PermissionMap;
  buildings: { id: string; name: string }[];
  assigned: string[];
  canEditRole: boolean;
  canEditBuildings: boolean;
  allBuildingsAllowed: boolean;
  isMe: boolean;
}) {
  const t = useTranslations("settings.team");
  const tRoles = useTranslations("settings.roles");
  const router = useRouter();
  const [roleId, setRoleId] = useState(savedRole);
  const [matrix, setMatrix] = useState(permissions);
  const [choice, setChoice] = useState<BuildingChoice>({ all: assigned.length === 0, propertyIds: assigned });
  const [pending, start] = useTransition();

  const base = roles.find((r) => r.id === roleId)?.permissions ?? permissions;
  const exceptions = Object.keys(overridesFrom(base, matrix)).length;
  const buildingsDirty = choice.all !== (assigned.length === 0)
    || (!choice.all && (choice.propertyIds.length !== assigned.length || choice.propertyIds.some((id) => !assigned.includes(id))));
  const dirty = roleId !== savedRole || Object.keys(overridesFrom(permissions, matrix)).length > 0 || buildingsDirty;

  function pickRole(id: string) {
    setRoleId(id);
    setMatrix(roles.find((r) => r.id === id)?.permissions ?? matrix); // a new role starts without exceptions
  }

  function save() {
    start(async () => {
      const res = await updateMemberAccess(memberId, { ...choice, ...(canEditRole ? { roleId, permissions: matrix } : {}) });
      if (!res.ok) { toast.error(res.error); return; }
      toast.success(t("access.saved"));
      router.refresh();
    });
  }

  return (
    <section className="rounded-xl bg-white shadow-sm ring-1 ring-gray-200">
      <div className="border-b border-gray-100 px-6 py-4">
        <h2 className="text-base font-semibold text-gray-900">{t("access.title")}</h2>
        <p className="text-sm text-gray-500">{t(isMe ? "access.ownNote" : canEditRole ? "access.hint" : "access.ownerOnlyNote")}</p>
      </div>
      <div className="space-y-6 p-6">
        <Select
          id="member-role" label={t("fields.role")} value={roleId} disabled={!canEditRole || pending} onChange={(e) => pickRole(e.target.value)}
          options={roles.map((r) => ({ value: r.id, label: r.key ? tRoles(r.key) : r.name }))} className="sm:max-w-sm" reserveMessageSpace={false}
        />

        <div>
          <h3 className="mb-2 text-sm font-medium text-gray-700">{t("buildings.title")}</h3>
          <BuildingPicker buildings={buildings} value={choice} onChange={setChoice} allowAll={allBuildingsAllowed} disabled={!canEditBuildings || pending} />
        </div>

        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-medium text-gray-700">{t("access.permissions")}</h3>
              <p className="text-xs text-gray-500">{exceptions ? t("list.exceptions", { count: exceptions }) : t("access.sameAsRole")}</p>
            </div>
            {canEditRole && exceptions > 0 && (
              <Button type="button" variant="secondary" size="sm" onClick={() => setMatrix(base)}>{t("access.reset")}</Button>
            )}
          </div>
          <PermissionMatrix value={matrix} onChange={setMatrix} base={base} readOnly={!canEditRole || pending} />
        </div>
      </div>
      {(canEditRole || canEditBuildings) && (
        <div className="sticky bottom-0 flex justify-end rounded-b-xl border-t border-gray-100 bg-white px-6 py-4">
          <Button type="button" onClick={save} loading={pending} disabled={!dirty || (!choice.all && !choice.propertyIds.length)}>{t("access.save")}</Button>
        </div>
      )}
    </section>
  );
}
