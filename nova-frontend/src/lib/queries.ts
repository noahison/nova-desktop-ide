import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api";

/** Shared cache keys. Same key means a revisit renders the last answer immediately. */
export const desktopKeys = {
  config: ["desktop-config"] as const,
  prompts: ["desktop-prompts"] as const,
  workflows: ["desktop-workflows"] as const,
};

const FRESH_MS = 30_000;

export type DesktopConfig = {
  hasApiKey: boolean;
  maskedApiKey: string;
  keySource: string;
  secureStorageAvailable: boolean;
  model: string;
  baseURL: string;
  dailyLimitUsd: number | null;
  inputPriceUsdPerMillion: number | null;
  outputPriceUsdPerMillion: number | null;
  allowUnknownModelPrices: boolean;
};

export type PromptVersion = { version: number; body: string; createdAt: string };
export type PromptRecord = { id: string; name: string; versions: PromptVersion[] };
export type WorkflowListItem = { id: string; name: string; graph: { nodes: unknown[]; edges: unknown[] } };

export function useDesktopConfig() {
  return useQuery({ queryKey: desktopKeys.config, queryFn: () => apiGet<DesktopConfig>("/config"), staleTime: FRESH_MS });
}

export function usePrompts() {
  return useQuery({ queryKey: desktopKeys.prompts, queryFn: () => apiGet<PromptRecord[]>("/prompts"), staleTime: FRESH_MS });
}

export function useWorkflows() {
  return useQuery({ queryKey: desktopKeys.workflows, queryFn: () => apiGet<WorkflowListItem[]>("/workflows"), staleTime: FRESH_MS });
}
