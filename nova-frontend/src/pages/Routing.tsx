import {Link} from "react-router-dom";
import {useTranslation} from "react-i18next";
import {Bento, CardHead} from "@/components/nova/visual";
import {PageHeader} from "@/components/nova/primitives";

export default function Routing(){
  const {t}=useTranslation();
  return <div className="space-y-6"><PageHeader title={t("nav.routing")} description={t("routing.description")}/><Bento><CardHead title={t("routing.single")}/><p className="text-ink-2">{t("routing.body")}</p><Link to="/settings" className="mt-4 inline-block text-amber">{t("routing.open")}</Link></Bento></div>;
}
