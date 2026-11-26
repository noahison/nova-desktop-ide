import {Link} from "react-router-dom";
import {Bento,CardHead} from "@/components/nova/visual";
import {PageHeader} from "@/components/nova/primitives";
export default function Routing(){return <div className="space-y-6"><PageHeader title="Modell-Routing" description="Lokale Modell- und Anbieterkonfiguration"/><Bento><CardHead title="Einzelner Anbieter"/><p className="text-ink-2">Modell, Endpunkt und Preisdaten werden in den Einstellungen verwaltet. Automatische Routing-Regeln und Fallback-Ketten sind derzeit nicht verbunden.</p><Link to="/settings" className="mt-4 inline-block text-amber">Einstellungen öffnen →</Link></Bento></div>}
