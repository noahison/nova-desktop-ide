import { Routes, Route, Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ModeProvider } from "@/lib/mode";
import AppShell, { ProOnly } from "@/components/nova/AppShell";
import Dashboard from "@/pages/Dashboard";
import Chat from "@/pages/Chat";
import Assistants from "@/pages/Assistants";
import Projects from "@/pages/Projects";
import Pulse from "@/pages/Pulse";
import Knowledge from "@/pages/Knowledge";
import Orchestrator from "@/pages/Orchestrator";
import Automation from "@/pages/Automation";
import PromptStudio from "@/pages/PromptStudio";
import CodeAgent from "@/pages/Code";
import Routing from "@/pages/Routing";
import Security from "@/pages/Security";
import Analytics from "@/pages/Analytics";
import LocalStatus from "@/pages/LocalStatus";
import SettingsPage from "@/pages/Settings";

function NotFound() {
  const { t } = useTranslation();
  return (
    <div className="py-20" data-testid="not-found">
      <div className="micro-label mb-2">404</div>
      <h1 className="text-[24px] font-medium">{t("shell.missingTitle")}</h1>
      <Link to="/" className="mt-4 inline-block text-[13px] text-ink-2 hover:text-ink" data-testid="not-found-home-link">
        {t("shell.missingHome")}
      </Link>
    </div>
  );
}

function ShellRoutes() {
  const { t } = useTranslation();
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/chat" element={<Chat />} />
        <Route path="/assistants" element={<Assistants />} />
        <Route path="/projects" element={<Projects />} />
        <Route path="/pulse" element={<Pulse />} />
        <Route path="/knowledge" element={<Knowledge />} />
        <Route path="/orchestrator" element={<ProOnly label={t("nav.orchestrator")}><Orchestrator /></ProOnly>} />
        <Route path="/automation" element={<Automation />} />
        <Route path="/prompts" element={<ProOnly label={t("nav.prompts")}><PromptStudio /></ProOnly>} />
        <Route path="/code" element={<CodeAgent />} />
        <Route path="/routing" element={<ProOnly label={t("nav.routing")}><Routing /></ProOnly>} />
        <Route path="/security" element={<ProOnly label={t("nav.security")}><Security /></ProOnly>} />
        <Route path="/analytics" element={<ProOnly label={t("nav.analytics")}><Analytics /></ProOnly>} />
        <Route path="/monitor" element={<LocalStatus />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

// One <Route> per page in src/pages; HashRouter already wraps this in main.tsx.
export default function App() {
  return (
    <ModeProvider>
      <ShellRoutes />
    </ModeProvider>
  );
}
