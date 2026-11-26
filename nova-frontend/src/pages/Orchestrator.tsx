import {Link} from "react-router-dom";
import {Bento,CardHead} from "@/components/nova/visual";
import {PageHeader} from "@/components/nova/primitives";
export default function Orchestrator(){return <div className="space-y-6"><PageHeader title="Orchestrator" description="Assistenten und Abläufe im Überblick"/><Bento><CardHead title="Deine nächsten Schritte"/><p className="text-ink-2">Richte Assistenten für den Chat ein und erstelle Aufgabenketten im Automation Studio. Du startest deine Abläufe selbst per Klick.</p><div className="mt-4 flex flex-wrap gap-4"><Link to="/assistants" className="text-amber">Assistenten verwalten →</Link><Link to="/automation" className="text-amber">Automation Studio öffnen →</Link></div></Bento></div>}
