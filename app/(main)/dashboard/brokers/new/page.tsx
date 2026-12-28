import { getTranslations } from "next-intl/server";
import { assertCan } from "@/lib/access";
import { PageHeader } from "@/components/ui/FormComponents";
import BrokerForm from "@/components/dashboard/BrokerForm";

export default async function NewBrokerPage() {
  await assertCan("brokers", "CREATE");
  const t = await getTranslations("brokers");
  return (
    <div className="max-w-4xl mx-auto py-8 px-4">
      <PageHeader title={t("new")} description={t("subtitle")} listHref="/dashboard/brokers" />
      <BrokerForm />
    </div>
  );
}
