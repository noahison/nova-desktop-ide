import {Link} from "react-router-dom";
import {useTranslation} from "react-i18next";
import {Bento, CardHead} from "@/components/nova/visual";
import {PageHeader} from "@/components/nova/primitives";

export default function Orchestrator(){
  const {t}=useTranslation();
  return <div className="space-y-6"><PageHeader title={t("nav.orchestrator")} description={t("orchestrator.description")}/><Bento><CardHead title={t("orchestrator.next")}/><p className="text-ink-2">{t("orchestrator.body")}</p><div className="mt-4 flex flex-wrap gap-4"><Link to="/assistants" className="text-amber">{t("orchestrator.assistants")}</Link><Link to="/automation" className="text-amber">{t("orchestrator.studio")}</Link></div></Bento></div>;
}
