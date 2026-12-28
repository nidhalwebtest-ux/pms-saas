import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { assertCan } from "@/lib/access";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/ui/FormComponents";
import BrokerForm from "@/components/dashboard/BrokerForm";

export default async function EditBrokerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await assertCan("brokers", "EDIT");
  const t = await getTranslations("brokers");
  const broker = await prisma.broker.findFirst({
    where: { id, organizationId: access.organizationId },
    select: {
      id: true, name: true, nameAr: true, phone: true, email: true, notes: true,
      commissionType: true, commissionValue: true,
      bankAccountName: true, bankName: true, accountNumber: true, isActive: true,
    },
  });
  if (!broker) notFound();
  return (
    <div className="max-w-4xl mx-auto py-8 px-4">
      <PageHeader title={t("edit")} description={broker.name} listHref={`/dashboard/brokers/${id}`} />
      <BrokerForm broker={{ ...broker, commissionValue: Number(broker.commissionValue) }} />
    </div>
  );
}
