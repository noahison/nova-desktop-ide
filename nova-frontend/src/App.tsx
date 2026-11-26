import { Routes, Route, Link } from "react-router-dom";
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
import Routing from "@/pages/Routing";
import Security from "@/pages/Security";
import Analytics from "@/pages/Analytics";
import SettingsPage from "@/pages/Settings";

function NotFound() {
  return (
    <div className="py-20" data-testid="not-found">
      <div className="micro-label mb-2">404</div>
      <h1 className="text-[24px] font-medium">This view does not exist.</h1>
      <Link to="/" className="mt-4 inline-block text-[13px] text-amber hover:underline" data-testid="not-found-home-link">
        Back to dashboard
      </Link>
    </div>
  );
}

// One <Route> per page in src/pages; BrowserRouter already wraps this in main.tsx.
export default function App() {
  return (
    <ModeProvider>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/chat" element={<Chat />} />
          <Route path="/assistants" element={<Assistants />} />
          <Route path="/projects" element={<Projects />} />
          <Route path="/pulse" element={<Pulse />} />
          <Route path="/knowledge" element={<Knowledge />} />
          <Route path="/orchestrator" element={<ProOnly label="Multi-Agent Orchestrator"><Orchestrator /></ProOnly>} />
          <Route path="/automation" element={<ProOnly label="Automation Studio"><Automation /></ProOnly>} />
          <Route path="/prompts" element={<ProOnly label="Prompt Studio"><PromptStudio /></ProOnly>} />
          <Route path="/routing" element={<ProOnly label="Model Routing"><Routing /></ProOnly>} />
          <Route path="/security" element={<ProOnly label="Security Center"><Security /></ProOnly>} />
          <Route path="/analytics" element={<ProOnly label="Analytics & Logs"><Analytics /></ProOnly>} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </ModeProvider>
  );
}
