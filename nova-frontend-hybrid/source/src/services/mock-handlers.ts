/** In-memory mock REST handlers for browser demo mode. */
import { summarizeChatTitle } from '@/lib/chat-title'
import { ApiError } from '@/services/errors'

const STORAGE_KEY = 'nova.demo.v1'

type Msg = {
  id: string
  role: 'user' | 'assistant' | 'error'
  text: string
  agentName?: string
  createdAt: string
  sources?: { title: string; url: string; domain?: string }[]
}

type DemoState = {
  workspace: string | null
  chats: { id: string; name: string; createdAt: string; updatedAt: string }[]
  messages: Record<string, Msg[]>
  documents: { id: string; collection: string; title: string; content: string }[]
  prompts: { id: string; name: string; versions: { version: number; body: string }[] }[]
  ragEnabled: boolean
  backgroundActive: boolean
  indexState: 'idle' | 'indexing' | 'ready' | 'error'
  indexProgress: number
  /** Demo-only: true while a web-enabled /chat is in flight (pollable via GET /status.webSearchActive). */
  webSearchActive: boolean
  settingsExtras: Record<string, string | number | boolean>
  pulseItems: { id: string; title: string; body: string; createdAt: string }[]
  schedules: {
    dailyLimit: number
    todayCount: number
    schedules: { workflowId: string; enabled: boolean; interval: string; dailyTime: string; input: string }[]
  }
  gitFiles: { path: string; status: string; diff: string }[]
  fileContents: Record<string, string>
  /** Demo toggle: when true, switching to Colibri fails with runtime-missing. */
  colibriRuntimeMissing: boolean
  /** Colibri MoE catalog (GET /inference/models/colibri). */
  colibriCatalog: {
    source: 'live' | 'static-fallback'
    upstreamSha: string
    message?: string
    models: {
      id: string
      name: string
      family: string
      repo: string
      revision?: string
      summary?: string
      engine: 'colibri'
      format: 'gguf' | 'colibri-int4' | 'safetensors' | 'fp8' | 'qpack' | 'unknown'
      sizeTier: 'sweet-spot' | 'workstation' | 'ultra' | 'other'
      downloadGb: number
      sizesEstimated?: boolean
      ramMinGb?: number
      ramGoodGb?: number
      vramHintGb?: number
      diskFreeGb?: number
      fit: 'vram' | 'tiered' | 'not-enough-disk' | 'not-enough-ram' | 'unknown'
      fitReason?: string
      estimatedTokPerSec?: number
      placementTier?: 'gpu' | 'hybrid' | 'ram' | 'ssd' | 'unavailable' | 'unknown'
      ultraWarning?: string
      installed?: boolean
      recommended?: boolean
    }[]
  }
  inference: {
    mode: 'local' | 'byok'
    status: string
    model: string | null
    port: number | null
    hardware: string
    /** Selection — mirrors config.localEngine (contract). */
    localEngine: 'llama' | 'colibri'
    /** Sidecar health for the active engine — NOT the selection id. */
    engine: { missing: boolean; message: string | null }
    gpuPreference: 'auto' | 'gpu' | 'off'
    activity?: {
      phase: 'idle' | 'web_search' | 'generating' | null
      detail?: string | null
      webResults?: number | null
    } | null
    colibri: {
      available: boolean
      runtimeMissing?: string[]
      message?: string | null
      plan?: {
        mode?: string
        fit: 'fits' | 'tiered' | 'streaming' | 'too-large' | 'unknown'
        tierMode?: 'gpu' | 'hybrid' | 'ram' | 'ssd' | 'unavailable' | 'unknown'
        hardware?: {
          cpu?: string
          gpu?: string
          gpuBackend?: string
          ramGb?: number
          ramFreeGb?: number
          vramGb?: number
          diskFreeGb?: number
        }
        estimatedTokPerSec?: number
        gpu?: string
        vramGb?: number
        ramGb?: number
        notes?: string[]
      } | null
    }
    modelPhase?: string | null
    download: {
      active: boolean
      percent: number
      downloadedMb: number
      totalMb: number
      speedMBs: number
      targetId?: string
      phase?: string
      error?: string | null
    }
    models: {
      id: string
      name: string
      sizeGb: number
      quant: string
      vramGb: number
      suitability: string[]
      installed: boolean
      compatibility: string
      engine?: 'llama' | 'colibri'
      format?: string
    }[]
  }
  config: {
    hasApiKey: boolean
    maskedApiKey: string
    keySource: 'safeStorage' | 'environment' | 'none'
    secureStorageAvailable: boolean
    model: string
    baseURL: string
    dailyLimitUsd: number
    inputPriceUsdPerMillion: number
    outputPriceUsdPerMillion: number
    allowUnknownModelPrices: boolean
    monthlyLimitUsd: number
    secretStorage: string
    localEngine: 'llama' | 'colibri'
  }
  logs: string[]
}

function now() {
  return new Date().toISOString()
}

function seed(): DemoState {
  const created = now()
  return {
    workspace: '/Users/demo/nova-project',
    chats: [
      { id: 'chat-1', name: 'Willkommen', createdAt: created, updatedAt: created },
      { id: 'chat-2', name: 'Refactor AppShell', createdAt: created, updatedAt: created },
    ],
    messages: {
      'chat-1': [
        {
          id: 'm1',
          role: 'assistant',
          text: 'NOVA ist bereit. Starte eine Aufgabe oder öffne einen Arbeitsordner.',
          agentName: 'NOVA',
          createdAt: created,
        },
      ],
      'chat-2': [
        {
          id: 'm2',
          role: 'user',
          text: 'Kannst du die Sidebar kompakter machen?',
          createdAt: created,
        },
        {
          id: 'm3',
          role: 'assistant',
          text: 'Ja. Ich würde die Labels bei schmaler Breite ausblenden und Icons behalten — soll ich das umsetzen?',
          agentName: 'Coder',
          createdAt: created,
        },
      ],
    },
    documents: [
      {
        id: 'doc-1',
        collection: 'notes',
        title: 'Architektur-Notizen',
        content: 'Zinc theme, state tabs, command palette, demo mock API.',
      },
      {
        id: 'doc-2',
        collection: 'documentation',
        title: 'API Vertrag',
        content: 'REST under /${token}/api. Preload: window.novaDesktop.',
      },
    ],
    prompts: [
      {
        id: 'prompt-1',
        name: 'Code Reviewer',
        versions: [{ version: 1, body: 'Review the diff for correctness and clarity.' }],
      },
    ],
    ragEnabled: true,
    backgroundActive: false,
    indexState: 'ready',
    indexProgress: 100,
    webSearchActive: false,
    settingsExtras: {},
    pulseItems: [
      {
        id: 'p1',
        title: 'Wochenbericht',
        body: 'Lokale Modelle und Agenten-Workflows bleiben der Fokus.',
        createdAt: created,
      },
    ],
    schedules: {
      dailyLimit: 10,
      todayCount: 1,
      schedules: [{ workflowId: 'wf-1', enabled: false, interval: 'daily', dailyTime: '09:00', input: '' }],
    },
    gitFiles: [
      {
        path: 'src/App.tsx',
        status: 'M',
        diff: '@@\n-export default function App() {}\n+export default function App() {\n+  return <Shell />\n+}\n',
      },
      {
        path: 'src/index.css',
        status: 'M',
        diff: '@@\n+:root { --muted: #b8b8c2; }\n',
      },
    ],
    fileContents: {
      'src/App.tsx': `import { AppShell } from '@/components/shell/AppShell'\n\nexport default function App() {\n  return <AppShell />\n}\n`,
      'src/main.tsx': `import { createRoot } from 'react-dom/client'\nimport App from './App'\n\ncreateRoot(document.getElementById('root')!).render(<App />)\n`,
      'package.json': `{\n  "name": "nova-frontend-v2",\n  "private": true\n}\n`,
      'README.md': `# NOVA Frontend v2\n\nInteractive browser demo.\n`,
    },
    colibriRuntimeMissing: false,
    colibriCatalog: {
      source: 'live',
      upstreamSha: '3f367b9bd0b426db1856948c0df94219e1b1a0b7',
      message: undefined,
      models: [
        {
          id: 'qwen3.6-35b-a3b-colibri',
          name: 'Qwen3.6 35B-A3B MoE',
          family: 'qwen3',
          repo: 'demo/Qwen3.6-35B-A3B',
          summary: 'Sweet-Spot MoE für 8–16 GB VRAM + 32 GB RAM.',
          engine: 'colibri',
          format: 'safetensors',
          sizeTier: 'sweet-spot',
          downloadGb: 22,
          ramMinGb: 24,
          ramGoodGb: 32,
          vramHintGb: 12,
          diskFreeGb: 240,
          fit: 'vram',
          fitReason: 'Läuft im VRAM — Gewichte passen auf die Demo-GPU.',
          estimatedTokPerSec: 28,
          placementTier: 'gpu',
          installed: false,
          recommended: true,
        },
        {
          id: 'olmoe-1b-7b-colibri',
          name: 'OLMoE 1B-7B (Demo Sweet Spot)',
          family: 'olmoe',
          repo: 'demo/OLMoE-1B-7B',
          summary: 'Kleineres MoE, RAM/NVMe-Tiering.',
          engine: 'colibri',
          format: 'fp8',
          sizeTier: 'sweet-spot',
          downloadGb: 18,
          ramMinGb: 16,
          ramGoodGb: 24,
          vramHintGb: 8,
          diskFreeGb: 240,
          fit: 'tiered',
          fitReason: 'Läuft per RAM/NVMe-Tiering — Hot Experts auf GPU, Rest im RAM.',
          estimatedTokPerSec: 18,
          placementTier: 'hybrid',
          installed: true,
          recommended: false,
        },
        {
          id: 'mixtral-8x22b-colibri',
          name: 'Mixtral 8×22B Workstation',
          family: 'mixtral',
          repo: 'demo/Mixtral-8x22B',
          summary: 'High-End Workstation MoE (~70B-Klasse).',
          engine: 'colibri',
          format: 'qpack',
          sizeTier: 'workstation',
          downloadGb: 58,
          sizesEstimated: true,
          ramMinGb: 48,
          ramGoodGb: 64,
          vramHintGb: 24,
          diskFreeGb: 240,
          fit: 'tiered',
          fitReason: 'Läuft per RAM/NVMe-Tiering — Workstation-Setup mit Hybrid-Placement.',
          estimatedTokPerSec: 9,
          placementTier: 'ram',
          installed: false,
        },
        {
          id: 'qwen2-72b-moe-colibri',
          name: 'Qwen2 72B MoE Workstation',
          family: 'qwen2',
          repo: 'demo/Qwen2-72B-MoE',
          summary: 'Workstation-Klasse; Demo: zu wenig RAM.',
          engine: 'colibri',
          format: 'colibri-int4',
          sizeTier: 'workstation',
          downloadGb: 45,
          ramMinGb: 64,
          ramGoodGb: 96,
          vramHintGb: 20,
          diskFreeGb: 240,
          fit: 'not-enough-ram',
          fitReason: 'Nicht genug RAM — mindestens 64 GB empfohlen, Demo hat ~32 GB.',
          estimatedTokPerSec: undefined,
          placementTier: 'unavailable',
          installed: false,
        },
        {
          id: 'glm-5-744b-colibri',
          name: 'GLM-5 744B Frontier',
          family: 'glm',
          repo: 'demo/GLM-5-744B',
          summary: 'Ultra / Frontier MoE mit NVMe-Tiering.',
          engine: 'colibri',
          format: 'safetensors',
          sizeTier: 'ultra',
          downloadGb: 420,
          ramMinGb: 128,
          ramGoodGb: 256,
          vramHintGb: 48,
          diskFreeGb: 240,
          fit: 'not-enough-disk',
          fitReason: 'Nicht genug Speicherplatz — Download 420 GB, frei nur ~240 GB.',
          ultraWarning:
            'Ultra / NVMe-Tiering (benötigt viel RAM & mehrere hundert GB freien NVMe-Speicher, niedrige Token-Rate)',
          estimatedTokPerSec: 1.2,
          placementTier: 'ssd',
          installed: false,
        },
        {
          id: 'kimi-k3-400b-colibri',
          name: 'Kimi-K3 400B Ultra',
          family: 'kimi',
          repo: 'demo/Kimi-K3-400B',
          summary: 'Ultra-Klasse, Demo mit genug Disk und Tiering.',
          engine: 'colibri',
          format: 'fp8',
          sizeTier: 'ultra',
          downloadGb: 220,
          ramMinGb: 96,
          ramGoodGb: 192,
          vramHintGb: 40,
          diskFreeGb: 520,
          fit: 'tiered',
          fitReason: 'Läuft per RAM/NVMe-Tiering — niedrige Token-Rate erwartet.',
          ultraWarning:
            'Ultra / NVMe-Tiering (benötigt viel RAM & mehrere hundert GB freien NVMe-Speicher, niedrige Token-Rate)',
          estimatedTokPerSec: 2.4,
          placementTier: 'ssd',
          installed: false,
        },
        {
          id: 'colibri-image-other',
          name: 'Colibri Vision Demo (Other)',
          family: 'vision',
          repo: 'demo/colibri-vision',
          summary: 'Unklare Größenklasse / Bildmodell.',
          engine: 'colibri',
          format: 'unknown',
          sizeTier: 'other',
          downloadGb: 6,
          sizesEstimated: true,
          diskFreeGb: 240,
          fit: 'unknown',
          fitReason: 'Fit konnte nicht ermittelt werden (Demo / kein Probe).',
          installed: false,
        },
      ],
    },
    inference: {
      mode: 'local',
      status: 'ready',
      model: 'qwen2.5-3b-instruct-q4_k_m',
      port: 3928,
      hardware: 'CPU',
      localEngine: 'llama',
      engine: { missing: false, message: null },
      gpuPreference: 'auto',
      activity: { phase: 'idle', detail: null },
      colibri: {
        available: true,
        message: 'Colibri-Laufzeit bereit (Demo).',
        plan: {
          mode: 'quality',
          fit: 'fits',
          tierMode: 'gpu',
          hardware: {
            cpu: 'Demo CPU 8C/16T',
            gpu: 'Demo GPU',
            gpuBackend: 'vulkan',
            ramGb: 32,
            ramFreeGb: 18.5,
            vramGb: 8,
            diskFreeGb: 240,
          },
          estimatedTokPerSec: 42,
          gpu: 'Demo GPU',
          vramGb: 6,
          ramGb: 16,
          notes: ['Demo-Hardwareplan (GPU)'],
        },
      },
      download: { active: false, percent: 0, downloadedMb: 0, totalMb: 0, speedMBs: 0 },
      models: [
        {
          id: 'qwen2.5-7b-instruct-q4_k_m',
          name: 'Qwen2.5 7B Instruct',
          sizeGb: 4.7,
          quant: 'Q4_K_M',
          vramGb: 6,
          suitability: ['Coding', 'Allround'],
          installed: false,
          compatibility: 'yellow',
          engine: 'llama',
          format: 'gguf',
        },
        {
          id: 'qwen2.5-3b-instruct-q4_k_m',
          name: 'Qwen2.5 3B Instruct',
          sizeGb: 2.1,
          quant: 'Q4_K_M',
          vramGb: 3,
          suitability: ['Schnell', 'Allround'],
          installed: true,
          compatibility: 'green',
          engine: 'llama',
          format: 'gguf',
        },
        {
          id: 'deepseek-coder-6.7b-q4',
          name: 'DeepSeek Coder 6.7B',
          sizeGb: 3.8,
          quant: 'Q4_K_M',
          vramGb: 5,
          suitability: ['Coding'],
          installed: false,
          compatibility: 'yellow',
          engine: 'llama',
          format: 'gguf',
        },
      ],
    },
    config: {
      hasApiKey: false,
      maskedApiKey: '',
      keySource: 'none',
      secureStorageAvailable: false,
      model: 'qwen2.5-3b-instruct-q4_k_m',
      baseURL: '',
      dailyLimitUsd: 5,
      inputPriceUsdPerMillion: 0,
      outputPriceUsdPerMillion: 0,
      allowUnknownModelPrices: true,
      monthlyLimitUsd: 25,
      secretStorage: 'electron-safeStorage',
      localEngine: 'llama',
    },
    logs: ['Demo log: UI bootstrapped', 'Workspace indexed (48 chunks)'],
  }
}

function loadDemo(): DemoState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return seed()
    const parsed = JSON.parse(raw) as Partial<DemoState>
    const base = seed()
    const merged: DemoState = {
      ...base,
      ...parsed,
      webSearchActive: Boolean(parsed.webSearchActive),
      colibriRuntimeMissing: Boolean(parsed.colibriRuntimeMissing),
      config: {
        ...base.config,
        ...(parsed.config ?? {}),
        localEngine:
          parsed.config?.localEngine === 'colibri' || parsed.config?.localEngine === 'llama'
            ? parsed.config.localEngine
            : base.config.localEngine,
      },
      inference: {
        ...base.inference,
        ...(parsed.inference ?? {}),
        localEngine:
          parsed.inference?.localEngine === 'colibri' || parsed.inference?.localEngine === 'llama'
            ? parsed.inference.localEngine
            : parsed.config?.localEngine === 'colibri' || parsed.config?.localEngine === 'llama'
              ? parsed.config.localEngine
              : base.inference.localEngine,
        engine:
          parsed.inference?.engine &&
          typeof parsed.inference.engine === 'object' &&
          !Array.isArray(parsed.inference.engine)
            ? {
                missing: Boolean((parsed.inference.engine as { missing?: boolean }).missing),
                message:
                  typeof (parsed.inference.engine as { message?: unknown }).message === 'string'
                    ? (parsed.inference.engine as { message: string }).message
                    : null,
              }
            : base.inference.engine,
        colibri: parsed.inference?.colibri ?? base.inference.colibri,
      },
      colibriCatalog: {
        ...base.colibriCatalog,
        ...(parsed.colibriCatalog ?? {}),
        models:
          parsed.colibriCatalog?.models && Array.isArray(parsed.colibriCatalog.models)
            ? base.colibriCatalog.models.map((seedModel) => {
                const saved = parsed.colibriCatalog!.models.find((m) => m.id === seedModel.id)
                return saved ? { ...seedModel, ...saved, id: seedModel.id } : seedModel
              })
            : base.colibriCatalog.models,
      },
    }
    return merged
  } catch {
    return seed()
  }
}

let demo = typeof window !== 'undefined' ? loadDemo() : seed()
let downloadTimer: number | null = null

type DemoTier = 'gpu' | 'hybrid' | 'ram' | 'ssd' | 'unavailable'

function demoHardware(tier: DemoTier): NonNullable<
  NonNullable<DemoState['inference']['colibri']['plan']>['hardware']
> {
  if (tier === 'unavailable') {
    return {
      cpu: 'Demo CPU 4C/8T',
      gpu: undefined,
      gpuBackend: 'none',
      ramGb: 8,
      ramFreeGb: 1.2,
      vramGb: 0,
      diskFreeGb: 12,
    }
  }
  if (tier === 'ram') {
    return {
      cpu: 'Demo CPU 12C/24T',
      gpu: undefined,
      gpuBackend: 'cpu',
      ramGb: 64,
      ramFreeGb: 40,
      vramGb: 0,
      diskFreeGb: 180,
    }
  }
  if (tier === 'ssd') {
    return {
      cpu: 'Demo CPU 8C/16T',
      gpu: 'Demo GPU 4GB',
      gpuBackend: 'vulkan',
      ramGb: 32,
      ramFreeGb: 10,
      vramGb: 4,
      diskFreeGb: 420,
    }
  }
  if (tier === 'hybrid') {
    return {
      cpu: 'Demo CPU 8C/16T',
      gpu: 'Demo GPU 6GB',
      gpuBackend: 'vulkan',
      ramGb: 32,
      ramFreeGb: 14,
      vramGb: 6,
      diskFreeGb: 220,
    }
  }
  return {
    cpu: 'Demo CPU 8C/16T',
    gpu: 'Demo GPU 8GB',
    gpuBackend: 'vulkan',
    ramGb: 32,
    ramFreeGb: 18.5,
    vramGb: 8,
    diskFreeGb: 240,
  }
}

function pickDemoTier(modelId: string | null): DemoTier {
  const model =
    demo.inference.models.find((row) => row.id === modelId) ??
    demo.inference.models.find((row) => row.installed)
  const vramGb = model?.vramGb ?? 4
  const sizeGb = model?.sizeGb ?? 3
  // Cover gpu / hybrid / ssd / unavailable across catalog models.
  if (vramGb >= 8 || sizeGb >= 6) return 'unavailable'
  if (vramGb >= 6 || sizeGb >= 4.5) return 'ssd'
  if (vramGb >= 5 || sizeGb >= 3.5) return 'ram'
  if (vramGb >= 4) return 'hybrid'
  return 'gpu'
}

function buildColibriPlan(modelId: string | null): NonNullable<DemoState['inference']['colibri']>['plan'] {
  const tier = pickDemoTier(modelId)
  const hardware = demoHardware(tier)
  const fit =
    tier === 'gpu'
      ? ('fits' as const)
      : tier === 'hybrid' || tier === 'ram'
        ? ('tiered' as const)
        : tier === 'ssd'
          ? ('streaming' as const)
          : ('too-large' as const)
  const mode =
    tier === 'gpu'
      ? 'quality'
      : tier === 'hybrid'
        ? 'balanced'
        : tier === 'ram'
          ? 'balanced'
          : tier === 'ssd'
            ? 'experimental-fast'
            : 'unavailable'
  const estimatedTokPerSec =
    tier === 'gpu' ? 42 : tier === 'hybrid' ? 28 : tier === 'ram' ? 14 : tier === 'ssd' ? 7 : undefined
  const notes =
    tier === 'gpu'
      ? ['Alle Gewichte auf der GPU — schnellster Demo-Pfad.']
      : tier === 'hybrid'
        ? ['Hybrid: heiße Experten auf GPU, warme im RAM.']
        : tier === 'ram'
          ? ['Vollständig im RAM / CPU — kein GPU-Budget nötig.']
          : tier === 'ssd'
            ? ['SSD-Streaming: kalte Experten von Disk — langsamer, spart VRAM.']
            : ['Modell/Hardware ungeeignet — kleineres Quant oder llama.cpp nutzen.']

  return {
    mode,
    fit,
    tierMode: tier,
    hardware,
    estimatedTokPerSec,
    gpu: hardware.gpu,
    vramGb: tier === 'unavailable' ? 0 : Math.min(hardware.vramGb ?? 0, 6) || undefined,
    ramGb: tier === 'gpu' ? 8 : tier === 'hybrid' ? 16 : tier === 'ram' ? 32 : 12,
    notes,
  }
}

function probeColibri() {
  if (demo.colibriRuntimeMissing) {
    return {
      available: false as const,
      runtimeMissing: ['python', 'colibri.exe'],
      message:
        'Colibri-Laufzeit fehlt: Python nicht gefunden. Bitte Runtime nachinstallieren oder Standard (llama.cpp) nutzen.',
      plan: {
        mode: 'unavailable',
        fit: 'too-large' as const,
        tierMode: 'unavailable' as const,
        hardware: demoHardware('unavailable'),
        notes: ['Demo: Laufzeit absichtlich als fehlend markiert.'],
      },
    }
  }
  const plan = buildColibriPlan(demo.inference.model)
  return {
    // Runtime itself is present; unsuitable models use tierMode/fit, not available:false.
    available: true as const,
    runtimeMissing: undefined as string[] | undefined,
    message:
      plan?.tierMode === 'unavailable'
        ? 'Colibri-Plan: Modell für Low-VRAM ungeeignet (Demo).'
        : 'Colibri-Laufzeit bereit (Demo).',
    plan,
  }
}

function syncInferenceEngine(localEngine: 'llama' | 'colibri') {
  demo.config.localEngine = localEngine
  demo.inference.localEngine = localEngine
  demo.inference.colibri = probeColibri()
  if (localEngine === 'colibri') {
    if (!demo.inference.colibri.available) {
      demo.inference.hardware = 'Colibri (Laufzeit fehlt)'
      demo.inference.engine = {
        missing: true,
        message: demo.inference.colibri.message ?? 'Colibri-Laufzeit fehlt.',
      }
      demo.inference.status = 'missing_binary'
    } else {
      const plan = demo.inference.colibri.plan
      const gpuName = plan?.hardware?.gpu || plan?.gpu
      demo.inference.hardware = gpuName
        ? `Colibri · ${gpuName}`
        : plan?.tierMode === 'ram'
          ? 'Colibri · RAM'
          : 'Colibri · CPU plan'
      demo.inference.engine = { missing: false, message: null }
      demo.inference.status =
        plan?.fit === 'too-large' || plan?.tierMode === 'unavailable' ? 'degraded' : 'ready'
    }
  } else {
    demo.inference.hardware = 'CPU'
    demo.inference.engine = { missing: false, message: null }
    demo.inference.status = 'ready'
  }
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(demo))
  } catch {
    /* ignore quota */
  }
}

function log(line: string) {
  demo.logs.unshift(line)
  demo.logs = demo.logs.slice(0, 40)
  persist()
}

/** Progressive typing helper for the chat UI in demo mode. */
export async function streamDemoAssistant(
  fullText: string,
  onChunk: (text: string) => void,
): Promise<string> {
  let out = ''
  const words = fullText.split(/(\s+)/)
  for (const word of words) {
    out += word
    onChunk(out)
    await new Promise((r) => setTimeout(r, 28 + Math.random() * 40))
  }
  return out
}

function startDownload(targetId?: string, options?: { colibri?: boolean }) {
  const llama =
    demo.inference.models.find((m) => m.id === targetId) ??
    (!options?.colibri ? demo.inference.models.find((m) => !m.installed) : undefined)
  const colibri = demo.colibriCatalog.models.find((m) => m.id === targetId)
  const sizeGb = options?.colibri ? colibri?.downloadGb : llama?.sizeGb
  const id = options?.colibri ? colibri?.id : llama?.id
  const name = options?.colibri ? colibri?.name : llama?.name
  const totalMb = Math.round((sizeGb ?? 2) * 1024)
  demo.inference.download = {
    active: true,
    percent: 0,
    downloadedMb: 0,
    totalMb,
    speedMBs: 18,
    targetId: id,
  }
  persist()
  if (downloadTimer) window.clearInterval(downloadTimer)
  downloadTimer = window.setInterval(() => {
    if (!demo.inference.download.active) return
    const next = Math.min(100, demo.inference.download.percent + 7 + Math.round(Math.random() * 5))
    demo.inference.download.percent = next
    demo.inference.download.downloadedMb = Math.round((next / 100) * totalMb)
    demo.inference.download.speedMBs = 12 + Math.round(Math.random() * 10)
    if (next >= 100) {
      demo.inference.download.active = false
      const doneId = demo.inference.download.targetId
      const foundLlama = demo.inference.models.find((m) => m.id === doneId)
      const foundColibri = demo.colibriCatalog.models.find((m) => m.id === doneId)
      if (foundLlama) foundLlama.installed = true
      if (foundColibri) foundColibri.installed = true
      log(`Modell ${foundColibri?.name ?? foundLlama?.name ?? name ?? doneId} heruntergeladen`)
      if (downloadTimer) window.clearInterval(downloadTimer)
      downloadTimer = null
    }
    persist()
    window.dispatchEvent(new CustomEvent('nova-demo-inference'))
  }, 350)
}

function tree() {
  return [
    {
      name: 'src',
      path: 'src',
      type: 'directory',
      children: [
        { name: 'App.tsx', path: 'src/App.tsx', type: 'file' },
        { name: 'main.tsx', path: 'src/main.tsx', type: 'file' },
        { name: 'index.css', path: 'src/index.css', type: 'file' },
      ],
    },
    { name: 'package.json', path: 'package.json', type: 'file' },
    { name: 'README.md', path: 'README.md', type: 'file' },
  ]
}

export async function demoHandle<T>(method: string, path: string, body?: unknown): Promise<T> {
  await new Promise((r) => setTimeout(r, 60 + Math.random() * 80))
  const clean = path.split('?')[0]
  const params = new URLSearchParams(path.includes('?') ? path.slice(path.indexOf('?') + 1) : '')
  const b = (body ?? {}) as Record<string, unknown>
  const ok = <V>(value: V) => value as unknown as T

  if (method === 'GET' && clean === '/status') {
    return ok({
      agent: 'stopped',
      heartbeat: demo.backgroundActive ? 'running' : 'stopped',
      autonomousAvailable: false,
      heartbeatAvailable: true,
      selfModificationAvailable: false,
      reason: 'Demo mode — interactive mock',
      monthlyEstimatedUsd: 0.42,
      dailyEstimatedUsd: 0.08,
      monthlyLimitUsd: demo.config.monthlyLimitUsd,
      dailyLimitUsd: demo.config.dailyLimitUsd,
      budgetState: 'ok',
      // Demo poll hint for the chat status line (assumption until contract).
      webSearchActive: Boolean(demo.webSearchActive),
    })
  }
  if (method === 'GET' && clean === '/config') return ok(demo.config)
  if (method === 'GET' && clean === '/licenses') {
    return ok({
      product: 'NOVA Desktop IDE',
      appLicense: 'MIT',
      generated: '2026-12-12',
      inventoryAvailable: true,
      inventoryFile: 'THIRD_PARTY_LICENSES.txt',
      counts: { backend: 0, 'nova-frontend-hybrid': 0 },
      copyleft: [],
      dual: [{ name: 'jszip', version: '3.10.2', license: '(MIT OR GPL-3.0-or-later)', source: 'backend' }],
      unknown: [],
      bundled: [
        { name: 'llama.cpp', license: 'MIT' },
        { name: 'Colibri', license: 'Apache-2.0' },
      ],
    })
  }
  if (method === 'POST' && clean === '/config') {
    if (b.localEngine === 'colibri' || b.localEngine === 'llama') {
      // Simulate async switch latency for loading UI.
      await new Promise((resolve) => window.setTimeout(resolve, 280))
      syncInferenceEngine(b.localEngine)
      log(`Local engine → ${b.localEngine}`)
      persist()
      window.dispatchEvent(new Event('nova-demo-inference'))
    }
    demo.config = {
      ...demo.config,
      ...(typeof b.model === 'string' ? { model: b.model } : {}),
      ...(typeof b.baseURL === 'string' ? { baseURL: b.baseURL } : {}),
      ...(typeof b.dailyLimitUsd === 'number' ? { dailyLimitUsd: b.dailyLimitUsd } : {}),
      ...(typeof b.monthlyLimitUsd === 'number' ? { monthlyLimitUsd: b.monthlyLimitUsd } : {}),
      ...(typeof b.apiKey === 'string' && b.apiKey
        ? { hasApiKey: true, maskedApiKey: `••••${String(b.apiKey).slice(-4)}`, keySource: 'safeStorage' as const }
        : {}),
    }
    persist()
    return ok(demo.config)
  }
  if (method === 'GET' && clean === '/chats') return ok(demo.chats)
  if (method === 'POST' && clean === '/chats') {
    const chat = {
      id: `chat-${Date.now()}`,
      name: typeof b.name === 'string' && b.name ? b.name : 'Neuer Chat',
      createdAt: now(),
      updatedAt: now(),
    }
    demo.chats.unshift(chat)
    demo.messages[chat.id] = []
    persist()
    return ok(chat)
  }
  if (method === 'POST' && clean === '/chats/rename') {
    const chat = demo.chats.find((c) => c.id === b.id)
    if (chat && typeof b.name === 'string') {
      chat.name = b.name
      chat.updatedAt = now()
    }
    persist()
    return ok({ saved: true })
  }
  if (method === 'DELETE' && clean === '/chats') {
    demo.chats = demo.chats.filter((c) => c.id !== b.id)
    delete demo.messages[String(b.id)]
    persist()
    return ok({ deleted: true })
  }
  if (method === 'GET' && clean === '/chats/messages') return ok(demo.messages[params.get('id') ?? ''] ?? [])
  if (method === 'GET' && clean === '/chats/files') return ok([])
  if (method === 'POST' && clean === '/chats/upload') {
    return ok({ id: `file-${Date.now()}`, name: b.name, mime: b.mime })
  }
  if (method === 'GET' && clean === '/agents') {
    return ok([
      { id: 'coder', name: 'Coder', description: 'Implementiert und refactort Code' },
      { id: 'planner', name: 'Planner', description: 'Erstellt strukturierte Pläne' },
      { id: 'reviewer', name: 'Reviewer', description: 'Prüft Änderungen' },
      { id: 'researcher', name: 'Researcher', description: 'Recherchiert Kontext' },
    ])
  }
  if (method === 'POST' && clean === '/chat') {
    const text = String(b.text ?? '')
    const chatId = typeof b.chatId === 'string' ? b.chatId : undefined
    const ragOn = Boolean(b.rag)
    const webOn = b.webSearch === true
    const forceWebFail = webOn && /web\s*fail|websuche\s*fehl|force_web_fail/i.test(text)
    // Simulate pollable phase sources while the request is in flight (client polls /inference + /code/index).
    demo.inference.status = 'starting'
    if (ragOn) {
      demo.indexState = 'indexing'
      demo.indexProgress = Math.max(demo.indexProgress, 35)
    }
    if (webOn) {
      demo.webSearchActive = true
      demo.inference.activity = { phase: 'web_search', detail: 'Websuche', webResults: 0 }
    } else {
      demo.inference.activity = { phase: 'generating', detail: null, webResults: null }
    }
    persist()
    await new Promise((resolve) => window.setTimeout(resolve, webOn ? 700 : 600))
    if (webOn && !forceWebFail) {
      demo.inference.activity = {
        phase: 'web_search',
        detail: '3 Webseiten gefunden, werte Ergebnisse aus…',
        webResults: 3,
      }
      persist()
      await new Promise((resolve) => window.setTimeout(resolve, 600))
      demo.inference.activity = { phase: 'generating', detail: null, webResults: 3 }
      persist()
      await new Promise((resolve) => window.setTimeout(resolve, 700))
    } else if (webOn && forceWebFail) {
      // Hard-fail: no generating phase / no LLM — return soft error answer.
      await new Promise((resolve) => window.setTimeout(resolve, 700))
    } else {
      await new Promise((resolve) => window.setTimeout(resolve, 1100))
    }
    demo.inference.status = 'ready'
    demo.webSearchActive = false
    demo.inference.activity = { phase: 'idle', detail: null, webResults: null }
    if (ragOn) {
      demo.indexState = 'ready'
      demo.indexProgress = 100
    }
    persist()

    const title = summarizeChatTitle(text)
    let sources: { title: string; url: string }[] = []
    let answer = buildAssistantReply(text, Boolean(b.automatic), typeof b.agentId === 'string' ? b.agentId : undefined)
    let webMeta: { attempted: boolean; used: boolean; error?: string } | undefined

    if (webOn && forceWebFail) {
      const err = 'Netzwerk-Timeout bei der Demo-Websuche'
      answer = `Websuche konnte keine Ergebnisse abrufen: ${err}`
      sources = []
      webMeta = { attempted: true, used: false, error: err }
    } else if (webOn) {
      sources = [
        { title: 'Aktuelle Übersicht', url: 'https://example.com/aktuell' },
        { title: 'Hintergrund & Tipps', url: 'https://docs.example.org/guide' },
        { title: 'Weitere Quellen', url: 'https://news.example.net/story' },
      ]
      // Model-authored trailing Quellen block (UI strips this; union with response.sources).
      answer += `\n\n(Web-Suche Demo: ${sources.length} Quellen berücksichtigt.)\n\n### Quellen\n- [Aktuelle Übersicht](https://example.com/aktuell)\n- Hintergrund & Tipps — https://docs.example.org/guide\n- https://news.example.net/story\n- Extra Fund — https://wiki.example.edu/extra`
      webMeta = { attempted: true, used: true }
    }

    if (chatId) {
      demo.messages[chatId] ??= []
      demo.messages[chatId].push({ id: `u-${Date.now()}`, role: 'user', text, createdAt: now() })
      demo.messages[chatId].push({
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: answer,
        agentName: typeof b.agentId === 'string' ? b.agentId : 'NOVA',
        createdAt: now(),
        ...(sources.length ? { sources } : {}),
      })
      const chat = demo.chats.find((c) => c.id === chatId)
      if (chat) {
        chat.updatedAt = now()
        // Simulate async assignChatTitle after the first assistant reply (contract §4).
        window.setTimeout(() => {
          const c = demo.chats.find((row) => row.id === chatId)
          if (c && (!c.name || c.name === 'Neuer Chat' || c.name === 'New chat')) {
            c.name = title || c.name
            persist()
          }
        }, 80)
      }
      persist()
    }
    return ok({
      answer,
      agent: { id: typeof b.agentId === 'string' ? b.agentId : 'nova', name: typeof b.agentId === 'string' ? b.agentId : 'NOVA' },
      automatic: Boolean(b.automatic),
      estimatedMonthlySpendUsd: 0.42,
      // Soft web failures stay streamable:false so the warning bubble is shown in full.
      streamable: !(webOn && forceWebFail),
      ...(webOn ? { sources, webSearch: webMeta } : {}),
    })
  }
  if (method === 'GET' && clean === '/code/workspace') return ok({ root: demo.workspace })
  if (method === 'POST' && clean === '/code/workspace') {
    demo.workspace = typeof b.root === 'string' ? b.root : demo.workspace
    demo.indexState = 'indexing'
    demo.indexProgress = 10
    persist()
    window.setTimeout(() => {
      demo.indexState = 'ready'
      demo.indexProgress = 100
      log('Workspace index ready')
      persist()
      window.dispatchEvent(new CustomEvent('nova-demo-index'))
    }, 1200)
    return ok({ root: demo.workspace })
  }
  if (method === 'GET' && clean === '/code/tree') {
    if (!demo.workspace) throw new ApiError(400, { error: 'Bitte zuerst einen Arbeitsordner festlegen.' })
    return ok(tree())
  }
  if (method === 'GET' && clean === '/code/file') {
    const filePath = params.get('path') ?? ''
    return ok({
      path: filePath,
      content: demo.fileContents[filePath] ?? `// demo content for ${filePath}\nexport {}\n`,
    })
  }
  if (method === 'POST' && clean === '/code/file') {
    const filePath = String(b.path ?? '')
    if (b.action === 'create' || b.action === 'write') {
      demo.fileContents[filePath] = String(b.content ?? '')
      persist()
      return ok({ path: filePath, bytes: demo.fileContents[filePath].length })
    }
    if (b.action === 'delete') {
      delete demo.fileContents[filePath]
      persist()
      return ok({ deleted: true })
    }
    return ok({ path: filePath })
  }
  if (method === 'GET' && clean === '/code/git') {
    if (!demo.workspace) throw new ApiError(400, { error: 'Kein Arbeitsordner.' })
    return ok({
      available: true,
      branch: 'main',
      files: demo.gitFiles.map(({ path: p, status }) => ({ path: p, status })),
      commits: [
        { hash: 'abc1234', subject: 'chore: bootstrap', date: now() },
        { hash: 'def5678', subject: 'feat: chat layout', date: now() },
      ],
    })
  }
  if (method === 'GET' && clean === '/code/git/diff') {
    const file = demo.gitFiles.find((f) => f.path === params.get('path'))
    return ok({ path: params.get('path'), diff: file?.diff ?? '' })
  }
  if (method === 'POST' && clean === '/code/git/message') return ok({ message: 'chore: update app shell', source: 'draft' })
  if (method === 'POST' && clean === '/code/git/commit') {
    demo.gitFiles = []
    persist()
    return ok({ hash: `c${Date.now().toString(16).slice(-7)}`, message: b.message, files: [] })
  }
  if (method === 'POST' && clean === '/code/plan') {
    const command = String(b.command ?? '')
    const risk = /install|add/.test(command)
      ? 'install'
      : /build|tsc/.test(command)
        ? 'build'
        : /test/.test(command)
          ? 'test'
          : 'read'
    return ok({ command, risk })
  }
  if (method === 'POST' && clean === '/code/exec') {
    const command = String(b.command ?? '')
    const stdout =
      command.includes('test')
        ? 'PASS src/App.test.tsx\n\nTests: 3 passed\n'
        : command.includes('build')
          ? 'vite v8 build\n✓ built in 210ms\n'
          : command.includes('git')
            ? 'On branch main\nnothing to commit\n'
            : `$ ${command}\nDemo command completed.\n`
    return ok({ command, exitCode: 0, stdout, stderr: '', risk: b.risk ?? 'read' })
  }
  if (method === 'POST' && clean === '/code/run') {
    demo.gitFiles = [
      {
        path: 'src/App.tsx',
        status: 'M',
        diff: '@@\n+  // agent edit\n',
      },
      ...demo.gitFiles.filter((f) => f.path !== 'src/App.tsx'),
    ]
    persist()
    return ok({
      summary: `Aufgabe erledigt: ${String(b.task).slice(0, 80)}`,
      finished: true,
      steps: [
        { action: 'plan', detail: 'Plan erstellt', ok: true },
        { action: 'edit', detail: 'src/App.tsx aktualisiert', ok: true },
        { action: 'test', detail: 'pnpm test — ok', ok: true },
      ],
      changes: [{ path: 'src/App.tsx', added: 3, removed: 1, preview: '+ // agent edit' }],
      tests: [{ command: 'pnpm test', exitCode: 0, output: '3 passed' }],
      corrections: 0,
      commit: b.allowCommit ? { hash: 'a1b2c3d', message: 'chore: agent task', files: ['src/App.tsx'] } : null,
    })
  }
  if (method === 'GET' && clean === '/code/rag') return ok({ enabled: demo.ragEnabled })
  if (method === 'POST' && clean === '/code/rag') {
    demo.ragEnabled = Boolean(b.enabled)
    persist()
    return ok({ enabled: demo.ragEnabled })
  }
  if (method === 'GET' && clean === '/code/index') {
    return ok({
      state: demo.indexState,
      root: demo.workspace,
      files: 12,
      chunks: 48,
      progress: demo.indexProgress,
    })
  }
  if (method === 'GET' && clean === '/inference') return ok(demo.inference)
  if (method === 'GET' && clean === '/inference/monitor') {
    return ok({ cpu: 12 + Math.round(Math.random() * 8), ramMb: 420, gpu: demo.inference.hardware })
  }
  if (method === 'GET' && clean === '/inference/models/suggestions') return ok({ models: demo.inference.models })
  if (method === 'GET' && clean === '/inference/models/search') {
    const q = (params.get('q') ?? '').toLowerCase()
    return ok({
      models: demo.inference.models.filter((m) => `${m.id} ${m.name}`.toLowerCase().includes(q)),
    })
  }
  if (method === 'GET' && clean === '/inference/models/colibri') {
    return ok({
      source: demo.colibriCatalog.source,
      upstreamSha: demo.colibriCatalog.upstreamSha,
      message: demo.colibriCatalog.message,
      models: demo.colibriCatalog.models,
    })
  }
  if (method === 'POST' && clean === '/inference/models/colibri/download') {
    const id = String(b.id ?? '')
    const model = demo.colibriCatalog.models.find((m) => m.id === id)
    if (!model) throw new ApiError(404, { error: 'Colibri-Modell nicht gefunden.' })
    if (model.fit === 'not-enough-disk') {
      throw new ApiError(400, {
        error:
          model.fitReason ||
          `Nicht genug Speicherplatz für ${model.name} (Download ${model.downloadGb} GB).`,
        code: 'not-enough-disk',
      })
    }
    if (demo.colibriRuntimeMissing || !demo.inference.colibri.available) {
      throw new ApiError(400, {
        error:
          demo.inference.colibri.message ||
          'Colibri-Laufzeit fehlt. Bitte Runtime nachinstallieren oder Standard (llama.cpp) nutzen.',
        code: 'colibri-runtime-missing',
      })
    }
    const engineSwitched = demo.inference.localEngine !== 'colibri'
    if (engineSwitched) {
      demo.inference.localEngine = 'colibri'
      demo.config.localEngine = 'colibri'
    }
    startDownload(id, { colibri: true })
    log(`Colibri-Download gestartet: ${model.name}`)
    persist()
    return ok({
      ...demo.inference,
      engineSwitched,
      message: engineSwitched
        ? 'Engine automatisch auf Colibri umgeschaltet (Download).'
        : undefined,
    })
  }
  if (method === 'POST' && clean === '/inference/models/colibri/activate') {
    const id = String(b.id ?? '')
    const model = demo.colibriCatalog.models.find((m) => m.id === id)
    if (!model) throw new ApiError(404, { error: 'Colibri-Modell nicht gefunden.' })
    if (model.fit === 'not-enough-disk') {
      throw new ApiError(400, {
        error: model.fitReason || 'Nicht genug Speicherplatz für dieses Modell.',
        code: 'not-enough-disk',
      })
    }
    if (demo.colibriRuntimeMissing || !demo.inference.colibri.available) {
      throw new ApiError(400, {
        error:
          demo.inference.colibri.message ||
          'Colibri-Laufzeit fehlt. Bitte Runtime nachinstallieren oder Standard (llama.cpp) nutzen.',
        code: 'colibri-runtime-missing',
      })
    }
    if (!model.installed) {
      throw new ApiError(400, { error: 'Modell ist noch nicht installiert. Bitte zuerst herunterladen.' })
    }
    const engineSwitched = demo.inference.localEngine !== 'colibri'
    demo.inference.localEngine = 'colibri'
    demo.config.localEngine = 'colibri'
    demo.inference.model = id
    demo.inference.status = 'ready'
    demo.inference.port = 3928
    log(`Colibri-Modell aktiviert: ${model.name}`)
    persist()
    return ok({
      ...demo.inference,
      ok: true,
      id,
      localEngine: 'colibri' as const,
      engineSwitched,
      message: engineSwitched
        ? 'Engine automatisch auf Colibri umgeschaltet.'
        : `Modell ${model.name} aktiviert.`,
    })
  }
  if (method === 'POST' && clean === '/inference/model') {
    demo.inference.model = String(b.id)
    demo.inference.status = 'ready'
    demo.inference.port = 3928
    log(`Modell geladen: ${b.id}`)
    persist()
    return ok(demo.inference)
  }
  if (method === 'POST' && clean === '/inference/setup') {
    // Mirror desktop: only `{ action: "start"|"cancel" }` — no extra fields.
    if (b.action !== 'start' && b.action !== 'cancel') {
      throw new ApiError(400, { error: 'Ungültige Modellaktion.' })
    }
    if (Object.keys(b).some((key) => key !== 'action')) {
      throw new ApiError(400, { error: 'Ungültige Modellaktion.' })
    }
    if (b.action === 'start') startDownload(demo.inference.model ?? undefined)
    else {
      demo.inference.download.active = false
      demo.inference.download.phase = 'cancelled'
      demo.inference.download.percent = 0
      demo.inference.download.downloadedMb = 0
      demo.inference.download.speedMBs = 0
      demo.inference.status = 'cancelled'
      demo.inference.modelPhase = 'cancelled'
      if (downloadTimer) window.clearInterval(downloadTimer)
      downloadTimer = null
    }
    persist()
    return ok(demo.inference)
  }
  if (method === 'POST' && clean === '/inference/mode') {
    demo.inference.mode = b.mode === 'byok' ? 'byok' : 'local'
    persist()
    return ok(demo.inference)
  }
  if (method === 'POST' && clean === '/inference/gpu') {
    demo.inference.gpuPreference = b.preference as 'auto' | 'gpu' | 'off'
    demo.inference.hardware = b.preference === 'off' ? 'CPU' : b.preference === 'gpu' ? 'CUDA' : 'CPU'
    persist()
    return ok(demo.inference)
  }
  if (method === 'POST' && clean === '/inference/byok') {
    demo.inference.mode = 'byok'
    demo.config.hasApiKey = Boolean(b.apiKey)
    if (typeof b.apiKey === 'string' && b.apiKey) demo.config.maskedApiKey = `••••${b.apiKey.slice(-4)}`
    if (typeof b.model === 'string') demo.config.model = b.model
    if (typeof b.baseURL === 'string') demo.config.baseURL = b.baseURL
    persist()
    return ok(demo.inference)
  }
  if (method === 'POST' && clean === '/inference/models/import') {
    const model = demo.inference.models[0]
    if (model) model.installed = true
    persist()
    return ok(demo.inference)
  }
  if (method === 'GET' && clean === '/dictation') {
    return ok({
      webSpeech: 'renderer',
      webSpeechNote: 'Browser demo: simulated dictation overlay.',
      local: { engine: 'whisper-cli', ready: true, reason: undefined },
    })
  }
  if (method === 'POST' && clean === '/dictation/transcribe') {
    return ok({ text: 'Dies ist eine Demo-Transkription aus dem Browser-Prototyp.' })
  }
  if (method === 'GET' && clean === '/documents') {
    const q = (params.get('q') ?? '').toLowerCase()
    return ok(
      demo.documents.filter(
        (d) => !q || d.title.toLowerCase().includes(q) || d.content.toLowerCase().includes(q),
      ),
    )
  }
  if (method === 'POST' && clean === '/documents') {
    const doc = {
      id: `doc-${Date.now()}`,
      collection: String(b.collection ?? 'notes'),
      title: String(b.title ?? 'Untitled'),
      content: String(b.content ?? ''),
    }
    demo.documents.unshift(doc)
    persist()
    return ok(doc)
  }
  if (method === 'DELETE' && clean === '/documents') {
    demo.documents = demo.documents.filter((d) => d.id !== b.id)
    persist()
    return ok({ deleted: true })
  }
  if (method === 'GET' && clean === '/memory') {
    const q = (params.get('q') ?? '').toLowerCase()
    const hits = demo.documents
      .filter((d) => !q || `${d.title} ${d.content}`.toLowerCase().includes(q))
      .map((d) => ({
        kind: 'document',
        id: d.id,
        title: d.title,
        content: d.content,
        created_at: now(),
        score: 0.82,
      }))
    return ok(hits)
  }
  if (method === 'GET' && clean === '/prompts') return ok(demo.prompts)
  if (method === 'POST' && clean === '/prompts') {
    const existing = demo.prompts.find((p) => p.name === b.name)
    if (existing) {
      existing.versions.push({ version: existing.versions.length + 1, body: String(b.body ?? '') })
      persist()
      return ok(existing)
    }
    const prompt = {
      id: `prompt-${Date.now()}`,
      name: String(b.name ?? 'Prompt'),
      versions: [{ version: 1, body: String(b.body ?? '') }],
    }
    demo.prompts.unshift(prompt)
    persist()
    return ok(prompt)
  }
  if (method === 'POST' && clean === '/prompts/test') {
    return ok({
      answer: `Demo prompt output for version ${b.version}.`,
      model: b.model,
      durationMs: 320,
      usage: null,
      estimatedTokensCharged: 120,
      estimatedMonthlySpendUsd: 0.42,
    })
  }
  if (method === 'GET' && clean === '/approvals') {
    return ok([{ id: 'ap-1', action: 'activate_skill', detail: 'Skill quarantine review', status: 'open' }])
  }
  if (method === 'POST' && clean === '/approvals/decision') {
    return ok({ id: b.id, decision: b.decision })
  }
  if (method === 'GET' && clean === '/audit') {
    return ok([
      { id: 'au-1', action: 'terminal.exec', decision: 'approved', detail: 'pnpm test' },
      { id: 'au-2', action: 'network', decision: 'denied', detail: 'external fetch blocked' },
    ])
  }
  if (method === 'GET' && clean === '/skills/quarantine') {
    return ok([{ id: 'skill-demo', name: 'demo-skill', status: 'quarantined' }])
  }
  if (method === 'GET' && clean === '/pulse/news') {
    return ok({ items: demo.pulseItems, status: { enabled: true } })
  }
  if (method === 'POST' && clean === '/pulse/settings') return ok({ enabled: Boolean(b.enabled) })
  if (method === 'POST' && clean === '/pulse/generate') {
    const item = {
      id: `p-${Date.now()}`,
      title: 'NOVA Pulse',
      body: `Bericht (${String(b.depth)}): Themen ${Array.isArray(b.topics) ? b.topics.join(', ') : ''}.\n\nHighlights:\n- Lokale Inferenzen stabil\n- Agenten-Routinen aktiv`,
      createdAt: now(),
    }
    demo.pulseItems.unshift(item)
    persist()
    return ok(item)
  }
  if (method === 'GET' && clean === '/background') return ok({ active: demo.backgroundActive })
  if (method === 'POST' && clean === '/background') {
    demo.backgroundActive = Boolean(b.active)
    persist()
    return ok({ active: demo.backgroundActive })
  }
  if (method === 'GET' && clean === '/workflows') {
    return ok([{ id: 'wf-1', name: 'Morgen-Briefing', graph: { nodes: [] } }])
  }
  if (method === 'GET' && clean === '/workflows/schedule') return ok(demo.schedules)
  if (method === 'POST' && clean === '/workflows/schedule') {
    const id = String(b.id ?? 'wf-1')
    const row = demo.schedules.schedules.find((s) => s.workflowId === id)
    if (row) {
      row.enabled = Boolean(b.enabled)
      if (typeof b.interval === 'string') row.interval = b.interval
      if (typeof b.dailyTime === 'string') row.dailyTime = b.dailyTime
    }
    persist()
    return ok(demo.schedules)
  }
  if (method === 'POST' && clean === '/workflows/schedule/limit') {
    demo.schedules.dailyLimit = Number(b.limit) || 10
    persist()
    return ok(demo.schedules)
  }
  if (method === 'GET' && clean === '/tasks') {
    return ok([
      { id: 't1', title: 'Frontend v2', status: 'running' },
      { id: 't2', title: 'Index workspace', status: 'done' },
    ])
  }
  if (method === 'GET' && clean === '/logs') return ok(demo.logs)
  if (method === 'GET' && clean === '/sidebar') return ok({ navigation: false, chat: false })
  if (method === 'GET' && clean === '/mode') return ok({ mode: 'pro' })
  if (method === 'POST' && clean === '/browser/task') {
    return ok({
      answer: `Inspected ${String((b as { task?: string }).task ?? '').slice(0, 80)} — demo page looks healthy.`,
      steps: [
        { action: 'navigate', detail: 'http://127.0.0.1:5174' },
        { action: 'extract', detail: 'title=NOVA Desktop IDE' },
      ],
    })
  }
  if (method === 'GET' && clean === '/skills/suggestions') {
    return ok({ suggestions: [{ id: 'review', label: 'Code review' }] })
  }
  if (method === 'POST' && clean === '/demo/settings') {
    const patch: Record<string, string | number | boolean> = {}
    for (const [key, value] of Object.entries(b)) {
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        patch[key] = value
      }
    }
    if (typeof b.colibriRuntimeMissing === 'boolean') {
      demo.colibriRuntimeMissing = b.colibriRuntimeMissing
      syncInferenceEngine(demo.config.localEngine)
      window.dispatchEvent(new Event('nova-demo-inference'))
    }
    demo.settingsExtras = { ...demo.settingsExtras, ...patch }
    persist()
    return ok(demo.settingsExtras)
  }
  if (method === 'GET' && clean === '/demo/settings') return ok(demo.settingsExtras)
  if (method === 'GET' && clean === '/update') {
    return ok({
      ok: true,
      current: '0.2.1',
      latest: '0.2.1',
      url: null,
      updateAvailable: false,
      error: null,
    })
  }
  if (method === 'POST' && clean === '/diagnostics/export') {
    return ok({ file: '', bytes: 0, redacted: true })
  }
  if (method === 'GET' && clean === '/diagnostics/paths') {
    return ok({ logsDir: '', modelsDir: '' })
  }
  if (method === 'GET' && clean === '/inference/models/files') {
    return ok({ root: 'C:\\Users\\demo\\.nova\\models', files: [] })
  }
  if (method === 'GET' && clean === '/inference/monitor') {
    return ok({
      model: { id: 'demo', label: 'Demo' },
      process: { vramPercent: null },
      session: { contextPercent: 0 },
    })
  }

  return ok({ ok: true, path: clean, method })
}

function buildAssistantReply(text: string, automatic: boolean, agentId?: string): string {
  const who = agentId ?? (automatic ? 'NOVA Smart Router' : 'NOVA')
  if (/git/i.test(text)) {
    return `${who}: Aktuell liegen Demo-Änderungen in src/App.tsx und src/index.css. Soll ich eine Commit-Nachricht entwerfen?`
  }
  if (/erklär|explain/i.test(text)) {
    return `${who}: Die App läuft als Browser-Prototyp mit Mock-API. Navigation, Chat, Code-Agent und Modelle sind vollständig klickbar.`
  }
  return `${who}: Verstanden — „${text.slice(0, 160)}“. Im Demo-Modus simuliere ich die Antwort und halte den Kontext in localStorage.`
}
