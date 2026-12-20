"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import type { LightingMode } from "@/lib/avatar-3d-engine";
import { useAvatar3D } from "@/lib/use-avatar-3d";
import { captureModelRestState, restoreModelRestState, type ModelRestState, type CubismRestModel } from "@/lib/model-rest-state";
import { attachModelWind, type WindInternalModel } from "@/lib/model-wind";
import { clampModelTransform, clearModelTransform, loadModelTransform, saveModelTransform, stepModelZoom, type ModelTransform } from "@/lib/model-position";
import { preloadLive2DModules, waitForCubismCore } from "@/lib/model-runtime";
import { loadModelPreviews, removeModelPreview, saveModelPreview } from "@/lib/model-preview-cache";
import { faceCrop, SNAPSHOT_PREVIEW_PATH, snapshotToBlob } from "@/lib/model-snapshot";
import { scheduleBackgroundWork } from "@/lib/startup-background";
import { readChatResponse } from "@/lib/chat-stream";
import { CHAT_CLIENT_TIMEOUT_MS } from "@/lib/chat-deadline";
import { AudioStreamingManager, type AudioContextLike } from "@/lib/audio-streaming";
import { startTiming, finishTiming, cancelTiming, type LocalTiming } from "@/lib/performance";
import { shouldPauseModelStartup, clearModelLoadState } from "@/lib/model-startup";
import { stepSimulation, easeDisplayed, desiredUploadPercent } from "@/lib/upload-progress";
import { singleFlightModel, preloadModelPackages } from "@/lib/model-preload";
import { subscribeModelLibrary } from "@/lib/model-library-realtime";
import { useConversationHistory } from "@/lib/use-conversation-history";
import { historyMessage, HISTORY_CACHE_KEY, type HistoryMessage, type HistoryConversation } from "@/lib/chat-history";
import { deleteCloudHistory } from "@/lib/chat-history-client";
import { authFetch, getAuthToken, isDevBypassLogin, setAuthToken } from "@/lib/auth/fetch";
import { displayAssistantText } from "@/lib/speech";
import { KineticText } from "@/components/KineticText";
import { KineticStore } from "@/lib/kinetic/types";
import { TtsSyncController } from "@/lib/kinetic/tts-sync";
import { TtsAlignmentTracker, parseAlignmentEvent } from "@/lib/kinetic/tts-align-client";
import { SttSyncController } from "@/lib/kinetic/stt-sync";
import { ScribeRealtimeClient } from "@/lib/scribe-realtime";
import { startPcmCapture, type PcmCapture } from "@/lib/pcm-capture";
import { decayCompanionState, type CompanionState, defaultCompanionState, normalizeMood, moodLabel } from "@/lib/companion";
import { detectLive2DEmotion, resolveLive2DExpression, resolveLive2DMotion } from "@/lib/live2d-emotion";
import { createExpressionStack, loadExpressionParameterSets, SAVED_EXPRESSION_STACK_FILE, SAVED_EXPRESSION_STACK_NAME } from "@/lib/live2d-expression-stack";
import { MODEL_CONFIG, type ModelKey } from "@/lib/models";
import { createModelResources, importModelFiles, loadModelCatalog, hydrateModelPackage, modelCatalogEntry, readModelSelection, resolveStartupModel, writeModelSelection, removeModelPackage, saveModelPackage, type ModelPackage, type ModelMotion } from "@/lib/local-models";
import { CloudModelError, getCloudModels, cloudModelPlaceholder, isCloudLibraryAllowed, uploadCloudModel, downloadCloudModel, deleteCloudModel, saveCloudModelPreference, saveCloudModelExpressions, type CloudLibrary } from "@/lib/cloud-models";
import { isLive2DCloudModel } from "@/lib/cloud-models-3d";
import { useVoicePreferences } from "@/lib/use-voice-preferences";
import { useCustomInstructions } from "@/lib/use-custom-instructions";
import { useUserProfile } from "@/lib/use-user-profile";
import { UserOnboardingModal, UserProfileSettingsCard } from "@/app/components/user-onboarding-modal";
import type { SpeechLanguage } from "@/lib/voice-preferences";
import { useSceneLibrary } from "@/lib/use-scene-library";
import { SceneManager } from "@/app/components/scene-manager";
import { SceneBackground } from "@/app/components/scene-background";
import { StorageSettings } from "@/app/components/storage-status";
import {
  CLOUD_TIER_REQUIRED_MESSAGE,
  LimitReachedModal,
  RequestSelectedModal,
  SorachanAdminPanel,
  TierMenuSummary,
  TierSettingsCard,
  formatPersonalMb,
  isQuotaDepleted,
  vivianQuotaExceededReply,
  type AccountChatQuota,
  type AccountSummary,
  type TierKey,
} from "@/app/components/tier-panel";
import {
  ArrowLeft,
  ArrowUp,
  ChevronRight,
  Globe,
  Info,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  Phone,
  Plus,
  Video,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  TahoeNavIcon,
  TahoeSection,
  TahoeSelect,
  TahoeSettingRow,
  TahoeToggle,
} from "@/app/components/settings-ui";
import { createVoiceActivity, updateVoiceActivity, type VoiceActivityState } from "@/lib/voice-activity";
import type { SceneDecision } from "@/lib/scenes";
import { useMotionValue } from "motion/react";
import CallScreen from "./shell/call-screen";
import roomMotion from "./shell/conversation-motion.module.css";
import { BottomTabs, Sidebar, SidebarButton, useChatDestination } from "./shell/shell";
import { VivianThemeSetting } from "./shell/theme";
import AnimatedFileUpload from "@/components/ui/smoothui/animated-file-upload";
import type { CoverflowCarouselItem } from "@/components/ui/smoothui/coverflow-carousel";
import { CharacterModelChoices, CharacterStudioInspector, CharacterStudioPreview, type CharacterStudioTab } from "@/app/components/character-studio";
import { CompanionQuickTools } from "@/app/components/companion-quick-tools";
import { useVivianLocale } from "@/lib/i18n/client";
import { APP_LOCALES, APP_LOCALE_NAMES, APP_LOCALE_TAGS } from "@/lib/i18n/locale";
import { COMPANION_MESSAGES } from "@/lib/i18n/companion";
import { InlineLoading, LoadingPage } from "@/app/components/loading-indicators";

async function availableModelPackage(pack: ModelPackage, cloud: CloudLibrary | Promise<CloudLibrary | null> | null, signal?: AbortSignal): Promise<ModelPackage | undefined> {
  return singleFlightModel(pack.id, (sharedSignal) => hydrateModelPackage(pack, {
    signal: sharedSignal,
    recover: cloud ? async () => {
      const library = await cloud;
      sharedSignal.throwIfAborted();
      const remote = library?.models.find((model) => model.id === pack.id);
      if (!remote || !library) throw new Error("หาไฟล์โมเดลในเครื่องไม่เจอแฮะ ลองต่อ Cloud หรือโยนไฟล์โมเดลเข้ามาใหม่อีกรอบนะ");
      const downloaded = await downloadCloudModel(remote, library.userId, sharedSignal);
      await saveModelPackage(downloaded).catch(() => {});
      return downloaded;
    } : undefined,
  }), signal);
}

type IconName = "config" | "info" | "wardrobe" | "chevron" | "mic" | "micOff" | "video" | "clip" | "message" | "send" | "close" | "memory" | "sound" | "language" | "status" | "scene" | "plus" | "search" | "sun" | "moon";

function Icon({ name, size = 24 }: { name: IconName; size?: number }) {
  const iconUrl = `/icons/${name}.svg`;
  return <span className="app-icon" style={{ width: size, height: size, maskImage: `url("${iconUrl}")`, WebkitMaskImage: `url("${iconUrl}")` }} aria-hidden="true" />;
}

type Message = HistoryMessage;
type Memory = { id: number; memory: string; category: string; importance: number };
const PANELS = ["conversations", "memories", "character", "scenes", "voice", "status", "settings"] as const;
type Panel = (typeof PANELS)[number];
type AvatarMode = "live2d" | "3d";
const AVATAR_MODE_STORAGE_KEY = "vivian-avatar-mode";
type Conversation = HistoryConversation;
function isModelVisible(pack: ModelPackage, accountId: string): boolean {
  return !pack.cloudOwner || pack.cloudOwner === accountId || pack.cloudOwner === "shared";
}
const CONVERSATIONS_KEY = HISTORY_CACHE_KEY;
function modelExpressionPreferenceKey(packageId: string, manifestPath: string): string {
  return `vivian-model-expressions:${packageId}:${manifestPath}`;
}
const LANGUAGE_OPTIONS: Array<{ code: SpeechLanguage; label: string; nativeName: string }> = [
  { code: "global", label: "ทุกภาษา (จับตามที่คุย)", nativeName: "Global" },
  { code: "th", label: "ภาษาไทย", nativeName: "TH" },
  { code: "en", label: "ภาษาอังกฤษ", nativeName: "EN" },
  { code: "ja", label: "ภาษาญี่ปุ่น", nativeName: "JP" },
  { code: "ko", label: "ภาษาเกาหลี", nativeName: "KR" },
  { code: "zh", label: "ภาษาจีน", nativeName: "CN" },
];
const BACKGROUNDS = { day: "/backgrounds/christmas-day-4x3.jpg", night: "/backgrounds/christmas-night-4x3.jpg" } as const;
const PRESET_SCENE_IMAGES = Object.values(BACKGROUNDS);
const APP_CODENAME = "None";
const SILENT_WAV = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
// server aborts tts at 14s; small margin so ui never stays stuck
const TTS_TIMEOUT_MS = 17000;
const STT_TIMEOUT_MS = 28000;
const AUDIO_UNLOCK_MS = 1200;
const PLAYBACK_START_MS = 2500;
const AUDIO_SYNC_SETTLE_MS = 140;
const MIN_RECORDING_MS = 550;
const MIN_SPEECH_MS = 320;

function abortAfter(ms: number) {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms);
  const controller = new AbortController();
  window.setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T) {
  let timer: number | undefined;
  return Promise.race([
    promise,
    new Promise<T>((resolve) => { timer = window.setTimeout(() => resolve(fallback), ms); }),
  ]).finally(() => { if (timer) window.clearTimeout(timer); });
}

type VivianView = "companion" | "setting" | "call";

export default function Companion({ accountEmail: initialAccountEmail, accountId: initialAccountId, view = "companion", onCloseCall, onCallReady }: { accountEmail: string; accountId: string; view?: VivianView; onCloseCall?: () => void; onCallReady?: () => void }) {
  const { locale, setLocale, t } = useVivianLocale(COMPANION_MESSAGES);
  const isSettings = view === "setting";
  const callOnly = view === "call";
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedPanel = searchParams.get("panel");
  const requestedSection = searchParams.get("section");
  const [accountEmail, setAccountEmail] = useState(initialAccountEmail);
  const [accountId, setAccountId] = useState(initialAccountId);
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  const [accountLoading, setAccountLoading] = useState(false);
  const accountRef = useRef<AccountSummary | null>(null);
  accountRef.current = account;
  const [requestModalOpen, setRequestModalOpen] = useState(false);
  const [limitModalOpen, setLimitModalOpen] = useState(false);

  // bearer token lives in localStorage; /login handles failures without bouncing back
  useEffect(() => {
    try {
      const match = window.location.hash.match(/#token=([^&]+)/);
      if (match?.[1]) {
        const token = decodeURIComponent(match[1]);
        window.history.replaceState(null, "", window.location.pathname);
        if (!setAuthToken(token)) {
          window.location.replace("/login?error=storage_unavailable");
          return;
        }
        queueMicrotask(() => setSessionReady(true));
        return;
      }
      if (!getAuthToken()) {
        window.location.replace("/login");
        return;
      }
      queueMicrotask(() => setSessionReady(true));
    } catch {
      window.location.replace("/login?error=storage_unavailable");
    }
  }, []);

  const sceneLibraryRef = useRef<{ refresh: () => Promise<void> } | null>(null);
  const syncUserProfileFromAccountRef = useRef<((accountData: AccountSummary) => void) | null>(null);

  async function refreshAccount(signal?: AbortSignal) {
    let hasToken = false;
    try {
      hasToken = Boolean(getAuthToken());
    } catch {
      hasToken = false;
    }
    if (!hasToken) return;
    if (isDevBypassLogin()) {
      setAccountEmail("dev preview (ไม่ต้องล็อกอิน)");
      return;
    }
    setAccountLoading(true);
    try {
      const response = await authFetch("/api/account", {
        cache: "no-store",
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000),
      });
      if (!response.ok) return;
      const data = await response.json() as AccountSummary;
      if (signal?.aborted) return;
      const previousTier = accountRef.current?.tier;
      setAccount(data);
      if (data.user?.email) setAccountEmail(data.user.email);
      if (data.user?.id) setAccountId(data.user.id);
      syncUserProfileFromAccountRef.current?.(data);
      if (previousTier === "free" && data.tier !== "free") {
        void getCloudModels(signal).then(setCloudLibrary).catch(() => {});
        void sceneLibraryRef.current?.refresh().catch(() => {});
      }
    } catch {
      // stay usable on local state if /api/account is down
    } finally {
      if (!signal?.aborted) setAccountLoading(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    const initial = window.setTimeout(() => {
      void refreshAccount(controller.signal);
    }, 0);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshAccount(controller.signal);
    };
    const onFocus = () => { void refreshAccount(controller.signal); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(initial);
      controller.abort();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const refreshAccountRef = useRef(refreshAccount);
  refreshAccountRef.current = refreshAccount;
  const refreshAccountStable = useCallback(() => refreshAccountRef.current(), []);
  const [avatarMode, setAvatarModeState] = useState<AvatarMode>("live2d");
  const [avatarModeReady, setAvatarModeReady] = useState(false);
  const avatarModeRef = useRef<AvatarMode>("live2d");
  avatarModeRef.current = avatarMode;
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(AVATAR_MODE_STORAGE_KEY);
      if (saved === "3d") queueMicrotask(() => setAvatarModeState("3d"));
    } catch { /* Optional preference persistence. */ }
    queueMicrotask(() => setAvatarModeReady(true));
  }, []);
  const switchAvatarMode = useCallback((next: AvatarMode) => {
    setAvatarModeState(next);
    try {
      window.localStorage.setItem(AVATAR_MODE_STORAGE_KEY, next);
    } catch { /* Optional preference persistence. */ }
  }, []);

  const [live2dCanvas, setLive2DCanvas] = useState<HTMLCanvasElement | null>(null);
  const [avatar3dCanvas, setAvatar3DCanvas] = useState<HTMLCanvasElement | null>(null);
  const modelFolder3dRef = useRef<HTMLInputElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pixiAppRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const modelRef = useRef<any>(null);
  const modelPresentationRef = useRef<{ modelId: string; model: NonNullable<typeof modelRef.current>; dispose: () => void } | null>(null);
  const modelRenderAbortRef = useRef<AbortController | null>(null);
  const [backgroundReady, setBackgroundReady] = useState(false);
  const modelSelectionAbortRef = useRef<AbortController | null>(null);
  const modelSelectionTimingRef = useRef<LocalTiming | undefined>(undefined);
  const startupTimingRef = useRef<LocalTiming | undefined>(undefined);
  const modelRestStateRef = useRef<ModelRestState | null>(null);
  const modelLoadIdRef = useRef(0);
  const modelTransformRef = useRef<ModelTransform>({ x: 0, y: 0, scale: 1 });
  const modelBaseScaleRef = useRef(1);
  const startupModelResolvedRef = useRef(false);
  const expressionActionRef = useRef(0);
  const motionActionRef = useRef(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recordingStartedAtRef = useRef(0);
  const voiceContextRef = useRef<AudioContext | null>(null);
  const voiceActivityRef = useRef<VoiceActivityState | null>(null);
  const voiceAnalyserRef = useRef<AnalyserNode | null>(null);
  const voiceSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const voiceMonitorRef = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioUnlockPromiseRef = useRef<Promise<void> | null>(null);
  const audioPrimedRef = useRef(false);
  const mediaSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const lipSyncFrameRef = useRef<number | null>(null);
  const speakIdRef = useRef(0);
  const audioUnlockedByUserRef = useRef(false);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const chatStreamAbortRef = useRef<AbortController | null>(null);
  const userInterruptedRef = useRef(false);
  const audioStreamingRef = useRef<AudioStreamingManager | null>(null);
  const [vivianKinetic] = useState(() => new KineticStore());
  const [ttsSync] = useState(() => new TtsSyncController());
  const [ttsTracker] = useState(() => new TtsAlignmentTracker());
  const kineticLoopRef = useRef<number | null>(null);
  const [userKinetic] = useState(() => new KineticStore());
  const [sttSync] = useState(() => new SttSyncController());
  const scribeRef = useRef<ScribeRealtimeClient | null>(null);
  const pcmCaptureRef = useRef<PcmCapture | null>(null);
  const sttClearTimerRef = useRef<number | null>(null);
  const [kineticActive, setKineticActive] = useState(false);
  const [kineticReplyId, setKineticReplyId] = useState<string | null>(null);
  const sendingRef = useRef(false);
  const resettingRef = useRef(false);
  const memoryGenerationRef = useRef(0);
  const speakingRef = useRef(false);
  const mutedRef = useRef(false);
  const recordingRef = useRef(false);
  const micEnabledRef = useRef(false);
  const interactedRef = useRef(false);
  const lastActivityRef = useRef(Date.now());
  const voiceIdRef = useRef("");
  const speechLanguageRef = useRef<SpeechLanguage>("th");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraActiveRef = useRef(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<"user" | "environment">("user");
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const [attachedFile, setAttachedFile] = useState<{ name: string; size: number; text: string } | null>(null);
  cameraActiveRef.current = cameraActive;
  const messagesRef = useRef<Message[]>([]);
  const companionRef = useRef<CompanionState>(defaultCompanionState());
  const [message, setMessage] = useState("");
  const [memories, setMemories] = useState<Memory[]>([]);
  const [recording, setRecording] = useState(false);
  const [liveMode, setLiveMode] = useState(false);
  const [callOpen, setCallOpen] = useState(callOnly);
  const [callArmed, setCallArmed] = useState(callOnly);
  const callOpenRef = useRef(false);
  callOpenRef.current = callOpen;
  const [muted, setMuted] = useState(false);
  const [sending, setSending] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  // MotionValue avoids 60fps react re-renders
  const micAmplitude = useMotionValue(0);
  const [sttPreview, setSttPreview] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(isSettings);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(isSettings ? "settings" : null);
  const personalityRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<Panel | null>(null);
  const sidebarOpenRef = useRef(false);
  const activeConversationRef = useRef("daily-talk");
  const [conversationSearch, setConversationSearch] = useState("");
  const [previewConversationId, setPreviewConversationId] = useState<string | null>(null);
  const [characterTab, setCharacterTab] = useState<CharacterStudioTab>("outfit");
  const routePanelOpen = !isSettings && sidebarOpen && panel !== null && panel !== "character" && panel === requestedPanel;
  const characterStudio = sidebarOpen && panel === "character";
  const [languageOpen, setLanguageOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const selectedModel: ModelKey = "Miss";
  const [modelPackages, setModelPackages] = useState<ModelPackage[]>([]);
  const [activeModelId, setActiveModelId] = useState<string | null>(null);
  const activeModelIdRef = useRef<string | null>(null);
  activeModelIdRef.current = activeModelId;
  const [modelsReady, setModelsReady] = useState(false);
  const [modelSelectionResolved, setModelSelectionResolved] = useState(false);
  const [modelImporting, setModelImporting] = useState(false);
  const [modelImportProgress, setModelImportProgress] = useState<{ label: string; percent: number | null } | null>(null);
  const [displayedImportPercent, setDisplayedImportPercent] = useState<number | null>(null);
  const importProgressRef = useRef<{ label: string; percent: number | null } | null>(null);
  importProgressRef.current = modelImportProgress;
  const displayedImportRef = useRef(0);
  const simulatedImportRef = useRef(0);
  const lastImportLabelRef = useRef<string | null>(null);
  const [modelUploadKey, setModelUploadKey] = useState(0);
  const [modelStatus, setModelStatus] = useState<"empty" | "loading" | "ready" | "error">("empty");
  const [startupModelPending, setStartupModelPending] = useState(false);
  const [modelSwitchPending, setModelSwitchPending] = useState(false);
  const [modelNotice, setModelNotice] = useState<string | null>(null);
  const modelCloudRequestRef = useRef<Promise<CloudLibrary | null> | null>(null);
  const [cloudLibrary, setCloudLibrary] = useState<CloudLibrary | null>(null);
  const modelPreloadAbortRef = useRef<AbortController | null>(null);
  const cloudLibraryRef = useRef<CloudLibrary | null>(null);
  cloudLibraryRef.current = cloudLibrary;
  const live2dBusyRef = useRef(false);
  const [modelPreviews, setModelPreviews] = useState<Record<string, string>>({});
  const [pendingModelId, setPendingModelId] = useState<string | null>(null);
  const snapshotMapRef = useRef<Promise<Map<string, Blob>> | null>(null);
  const modelPreviewUrlsRef = useRef(new Map<string, { path: string; url: string }>());
  const [textureQuality, setTextureQuality] = useState<"auto" | "original">("auto");
  const [modelReload, setModelReload] = useState(0);
  const [graphicsLost, setGraphicsLost] = useState(false);
  const [modelPaused, setModelPaused] = useState(false);
  const [textureSummary, setTextureSummary] = useState<{ render: number; source: number } | null>(null);
  const [activeExpression, setActiveExpression] = useState<string | null>(null);
  const [activeExpressions, setActiveExpressions] = useState<string[]>([]);
  const [activeExpressionsModelId, setActiveExpressionsModelId] = useState<string | null>(null);
  const activeExpressionsRef = useRef<string[]>([]);
  const activeExpressionModelRef = useRef<string | null>(null);
  const pendingExpressionPreferencesRef = useRef(new Map<string, string[]>());
  const expressionSaveQueuesRef = useRef(new Map<string, Promise<void>>());
  const expressionSaveVersionsRef = useRef(new Map<string, number>());
  const aiExpressionStacksRef = useRef(new Map<string, Map<string, string>>());
  const [activeMotion, setActiveMotion] = useState<string | null>(null);
  const modelFolderRef = useRef<HTMLInputElement>(null);
  const activePackage = modelPackages.find((pack) => pack.models.some((model) => model.id === activeModelId));
  const activeModel = activePackage?.models.find((model) => model.id === activeModelId);
  const modelCarouselEntries = useMemo(
    () => modelPackages.flatMap((pack) => pack.models.map((model) => ({ pack, model }))),
    [modelPackages],
  );
  const modelCarouselIndex = Math.max(0, modelCarouselEntries.findIndex(({ model }) => model.id === (pendingModelId ?? activeModelId)));
  const live2dBusy = startupModelPending || modelSwitchPending || modelStatus === "loading";
  live2dBusyRef.current = live2dBusy;

  // ease-out progress bar, throttled ~12fps so main thread stays responsive
  useEffect(() => {
    if (!modelImporting) {
      displayedImportRef.current = 0;
      simulatedImportRef.current = 0;
      lastImportLabelRef.current = null;
      return;
    }
    const reduced = typeof window !== "undefined" && typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf: number | undefined;
    let lastTick = 0;
    let lastPaint = 0;
    let lastSet = -1;
    const tick = (now: number) => {
      if (!lastTick) lastTick = now;
      const dt = Math.min(100, now - lastTick);
      lastTick = now;
      const current = importProgressRef.current;
      if (reduced) {
        const next = current?.percent ?? null;
        if (next !== lastSet) { lastSet = next ?? -1; setDisplayedImportPercent(next); }
        raf = requestAnimationFrame(tick);
        return;
      }
      if (current && current.label !== lastImportLabelRef.current) {
        lastImportLabelRef.current = current.label;
        simulatedImportRef.current = 0;
        displayedImportRef.current = 0;
      }
      simulatedImportRef.current = stepSimulation(simulatedImportRef.current, dt);
      const desired = desiredUploadPercent(simulatedImportRef.current, current?.percent ?? null);
      displayedImportRef.current = easeDisplayed(displayedImportRef.current, desired, dt);
      if (now - lastPaint >= 80) {
        lastPaint = now;
        const rounded = Math.round(displayedImportRef.current);
        if (rounded !== lastSet) { lastSet = rounded; setDisplayedImportPercent(rounded); }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      if (raf !== undefined) cancelAnimationFrame(raf);
    };
  }, [modelImporting]);

  // watchdog so a stalled model load doesn't lock the ui
  useEffect(() => {
    if (!live2dBusy) return;
    const timer = window.setTimeout(() => {
      if (!live2dBusyRef.current) return;
      setModelStatus("error");
      setStartupModelPending(false);
      setModelSwitchPending(false);
      setModelNotice((notice) => notice ?? "โมเดลนี้โหลดนานนิดนึง เดี๋ยวให้โหลดต่อข้างหลัง ระหว่างนี้ทักแชตคุยกับวิเวียนไปก่อนได้เลย!");
    }, 30_000);
    return () => window.clearTimeout(timer);
  }, [live2dBusy]);
  const modelCarouselItems: CoverflowCarouselItem[] = useMemo(() => modelCarouselEntries.map(({ pack, model }) => {
    const isFocused = model.id === (pendingModelId ?? activeModelId);
    let badge: CoverflowCarouselItem["badge"];
    if (isFocused && live2dBusy) {
      badge = <span className="model-load-badge is-loading" role="status"><span className="load-dot is-loading" aria-hidden="true" />{t("กำลังโหลด…")}</span>;
    } else if (isFocused && modelStatus === "ready") {
      badge = <span className="model-load-badge is-ready" role="status"><span className="load-dot is-ready" aria-hidden="true" />{t("พร้อมแล้ว")}</span>;
    } else if (isFocused && modelStatus === "error") {
      badge = <span className="model-load-badge is-error" role="status"><span className="load-dot is-error" aria-hidden="true" />{t("ยังโหลดไม่ติด")}</span>;
    }
    return {
      id: model.id,
      image: modelPreviews[model.id],
      alt: t("รูปโปรไฟล์ของ {v0}", { v0: model.name }),
      badge,
      content: <span className="grid gap-1"><strong className="text-base">{model.name}</strong><small className="text-white/85">{cloudLibrary?.models.some((entry) => entry.id === pack.id) ? t("อยู่บน Cloud") : t("อยู่ในเครื่องนี้")}</small></span>,
    };
  }), [cloudLibrary, live2dBusy, modelCarouselEntries, modelPreviews, modelStatus, pendingModelId, activeModelId, t]);
  const [preferencesReady, setPreferencesReady] = useState(false);
  const avatar3d = useAvatar3D({
    enabled: avatarModeReady && avatarMode === "3d",
    paused: callOpen || (isSettings && !characterStudio),
    accountId,
    preferencesReady,
    canvas: avatar3dCanvas,
    preview: characterStudio,
    cloudLibrary,
    setCloudLibrary,
    cloudRequestRef: modelCloudRequestRef,
    accountRef,
    refreshAccount: refreshAccountStable,
  });
  const [companion, setCompanion] = useState<CompanionState>(defaultCompanionState());
  const {
    customInstructions,
    savedCustomInstructions,
    updateCustomInstructions,
    saveCustomInstructions,
    savingCustomInstructions,
    customInstructionsDirty,
    customInstructionsSynced,
    customInstructionsNotice,
    customInstructionVersions,
    clearCustomInstructions,
    restoreCustomInstructions,
  } = useCustomInstructions();
  const {
    userProfile,
    savingUserProfile,
    userProfileNotice,
    onboardingOpen,
    setOnboardingOpen,
    saveUserProfile,
    dismissOnboarding,
    syncUserProfileFromAccount,
  } = useUserProfile(accountId);
  const userProfileRef = useRef(userProfile);
  userProfileRef.current = userProfile;
  syncUserProfileFromAccountRef.current = syncUserProfileFromAccount;
  const [editingMemoryId, setEditingMemoryId] = useState<number | null>(null);
  const [memoryDraft, setMemoryDraft] = useState("");
  const [memorySummary, setMemorySummary] = useState("");
  const [memorySummaryDraft, setMemorySummaryDraft] = useState("");
  const [editingMemorySummary, setEditingMemorySummary] = useState(false);
  const [memorySummaryBusy, setMemorySummaryBusy] = useState<"idle" | "generating" | "saving">("idle");
  const [memorySummaryNotice, setMemorySummaryNotice] = useState<string | null>(null);
  const [backgroundMode, setBackgroundMode] = useState<keyof typeof BACKGROUNDS>("day");
  const sceneLibrary = useSceneLibrary(PRESET_SCENE_IMAGES, accountId, backgroundReady);
  sceneLibraryRef.current = sceneLibrary;
  const activeCustomSceneId = sceneLibrary.preferences.activeSceneId;
  const selectedPreset = sceneLibrary.preferences.preset ?? backgroundMode;
  const { voiceId, language: speechLanguage, saveVoiceId, saveLanguage, notice: voiceNotice, refresh: refreshVoicePreferences } = useVoicePreferences();
  const [voiceIdInput, setVoiceIdInput] = useState("");
  useEffect(() => { queueMicrotask(() => setVoiceIdInput(voiceId)); }, [voiceId]);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const history = useConversationHistory(null, "", sending || resetting);
  const { openChat: openDrawerChat, newChat: newDrawerChat } = useChatDestination(history, sending || resetting || callOpen);
  const { messages, setMessages, conversations, activeConversationId, setActiveConversationId } = history;
  const [resetConfirming, setResetConfirming] = useState(false);
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [streak, setStreak] = useState(0);
  const lastVivianMessage = displayAssistantText(messages.filter((item) => item.from === "vivian").at(-1)?.text ?? "");
  const lastVivianId = messages.filter((item) => item.from === "vivian").at(-1)?.id;
  const showKinetic = kineticActive && (sending || (lastVivianId !== undefined && lastVivianId === kineticReplyId));
  messagesRef.current = messages;
  activeConversationRef.current = activeConversationId;
  sendingRef.current = sending;
  mutedRef.current = muted;
  voiceIdRef.current = voiceId;
  speechLanguageRef.current = speechLanguage;
  companionRef.current = companion;

  useEffect(() => {
    const hour = new Date().getHours();
    queueMicrotask(() => setBackgroundMode(hour >= 6 && hour < 18 ? "day" : "night"));
  }, []);

  function selectPresetScene(scene: keyof typeof BACKGROUNDS) {
    void sceneLibrary.updatePreferences({ preset: scene });
  }


  useEffect(() => {
    if (!sidebarOpen) return;
    if (panel === "memories") {
      void loadMemory();
      return;
    }
    if (panel !== "conversations") return;
    const refresh = window.setInterval(() => { void loadMemory(); }, 3000);
    return () => window.clearInterval(refresh);
  }, [sidebarOpen, panel]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    if (localStorage.getItem("vivian-avatar-mode") !== "3d") void preloadLive2DModules().catch(() => {});
    const localRequest = loadModelCatalog().catch(() => [] as ModelPackage[]);
    let cancelCloudStart: (() => void) | undefined;
    const cloudRequest = localRequest.then((local) => new Promise<CloudLibrary | null>((resolve) => {
      const start = () => {
        if (controller.signal.aborted) { resolve(null); return; }
        void getCloudModels(AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)])).then(resolve, () => resolve(null));
      };
      if (local.some((pack) => isModelVisible(pack, accountId))) cancelCloudStart = scheduleBackgroundWork(start);
      else start();
      controller.signal.addEventListener("abort", () => resolve(null), { once: true });
    }));
    modelCloudRequestRef.current = cloudRequest;
    void (async () => {
      const local = await localRequest;
      if (cancelled) return;
      const packages = local.filter((pack) => isModelVisible(pack, accountId));
      const saved = localStorage.getItem("vivian-local-model");
      const selection = readModelSelection(localStorage);
      let selected = resolveStartupModel(packages, saved, selection);
      const restoreStartup = (selected: string | null): boolean => {
        let paused = false;
        try {
          if (shouldPauseModelStartup(sessionStorage, selected)) {
            paused = true;
            setModelPaused(true);
            setModelStatus("error");
            setModelNotice("โมเดลโหลดสะดุดไปสองรอบอะ กด 'โหลดโมเดลใหม่อีกที' เพื่อใช้โหมดออโต้ดูนะ");
          }
        } catch { /* ignore storage errors */ }
        return paused;
      };
      const startupPaused = restoreStartup(selected);
      if (startupPaused) { startupModelResolvedRef.current = true; setStartupModelPending(false); }
      setModelPackages(packages);
      refreshSnapshots(packages);
      setActiveModelId(selected);
      if (selected && !startupModelResolvedRef.current) setStartupModelPending(true);
      setModelSelectionResolved(false);
      if (selected) setModelsReady(true);
      const cloud = await cloudRequest;
      if (cancelled) return;
      setCloudLibrary(cloud);
      if (!cloud) {
        setModelNotice((notice) => notice ?? "ตอนนี้ต่อ Cloud ไม่ติดแฮะ แต่โมเดลที่เซฟไว้ในเครื่องนี้ยังเล่นได้ปกติเลย!");
        return;
      }
      const live2dCloudModels = cloud.models.filter((model) => !Array.isArray(model.manifests) || model.manifests.some((entry) => /\.model3\.json$/i.test(entry.path)));
      setModelPackages((current) => {
        // keep hydrated object refs so catalog sync doesn't reload gpu assets
        const sharedIds = new Set(live2dCloudModels.filter((model) => model.scope === "shared").map((model) => model.id));
        const merged = current.filter((pack) => !pack.cloudOwner || live2dCloudModels.some((model) => model.id === pack.id))
          .map((pack) => sharedIds.has(pack.id) && pack.cloudOwner !== "shared" ? { ...pack, cloudOwner: "shared" } : pack);
        for (const pack of local.filter((entry) => sharedIds.has(entry.id))) {
          if (!merged.some((entry) => entry.id === pack.id)) merged.push({ ...pack, cloudOwner: "shared" });
        }
        for (const model of live2dCloudModels) if (!merged.some((pack) => pack.id === model.id)) merged.push(cloudModelPlaceholder(model));
        return merged;
      });
      const sharedCaches = local.filter((pack) => live2dCloudModels.some((model) => model.scope === "shared" && model.id === pack.id)).map((pack) => ({ ...pack, cloudOwner: "shared" }));
      const reconciledPackages = packages.filter((pack) => pack.cloudOwner !== "shared" || live2dCloudModels.some((model) => model.scope === "shared" && model.id === pack.id));
      const allPackages = [...reconciledPackages, ...sharedCaches.filter((pack) => !reconciledPackages.some((localPack) => localPack.id === pack.id)), ...live2dCloudModels.map(cloudModelPlaceholder).filter((pack) => !local.some((localPack) => localPack.id === pack.id))];
      const globalSelection = cloud.preference?.modelId;
      selected = globalSelection && allPackages.some((pack) => pack.models.some((model) => model.id === globalSelection))
        ? globalSelection : resolveStartupModel(allPackages, saved, selection);
      const cloudStartupPaused = restoreStartup(selected);
      if (cloudStartupPaused) { startupModelResolvedRef.current = true; setStartupModelPending(false); }
      setActiveModelId(selected);
      if (selected && !startupModelResolvedRef.current) setStartupModelPending(true);
      setModelSelectionResolved(true);
      refreshSnapshots(allPackages);
    })().catch(() => {
      if (!cancelled) setModelNotice("เข้าคลังโมเดลในเครื่องไม่ได้แฮะ ลองรีเฟรชอีกทีนะ");
    }).finally(() => { if (!cancelled) { setModelSelectionResolved(true); setModelsReady(true); } });
    return () => { cancelled = true; cancelCloudStart?.(); modelPreloadAbortRef.current?.abort(); controller.abort(); };
  }, [accountId]);

  useEffect(() => {
    if (!modelsReady || !modelSelectionResolved) return;
    if (activeModelId) writeModelSelection(localStorage, activeModelId);
    else localStorage.removeItem("vivian-local-model");
  }, [modelsReady, modelSelectionResolved, activeModelId]);

  useEffect(() => {
    if (pendingModelId && pendingModelId === activeModelId) queueMicrotask(() => setPendingModelId(null));
  }, [activeModelId, pendingModelId]);

  // only preload other models after active model hits first frame
  useEffect(() => {
    if (avatarMode !== "live2d" || modelStatus !== "ready" || !activeModelId) {
      stopBackgroundPreload();
      return;
    }
    startBackgroundPreload(modelPackages, activeModelId, cloudLibrary ?? modelCloudRequestRef.current);
    return () => {
      stopBackgroundPreload();
    };
  }, [avatarMode, modelStatus, activeModelId, modelPackages, cloudLibrary]);

  useEffect(() => {
    let disposed = false;
    let refreshTimer: number | undefined;
    const unsubscribe = subscribeModelLibrary(() => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        void (async () => {
          const cloud = await getCloudModels(AbortSignal.timeout(12_000)).catch(() => null);
          if (!cloud || disposed) return;
          setCloudLibrary(cloud);
          if (cloud.cloudAllowed === false) return;
          const live2dCloudModels = cloud.models.filter(isLive2DCloudModel);
          setModelPackages((current) => {
            const sharedIds = new Set(live2dCloudModels.filter((model) => model.scope === "shared").map((model) => model.id));
            const merged = current.filter((pack) => !pack.cloudOwner || pack.models.some((model) => model.id === activeModelIdRef.current) || live2dCloudModels.some((model) => model.id === pack.id))
              .map((pack) => sharedIds.has(pack.id) && pack.cloudOwner !== "shared" && !pack.models.some((model) => model.id === activeModelIdRef.current) ? { ...pack, cloudOwner: "shared" } : pack);
            for (const model of live2dCloudModels) if (!merged.some((pack) => pack.id === model.id)) merged.push(cloudModelPlaceholder(model));
            return merged;
          });
          refreshSnapshots(live2dCloudModels.map(cloudModelPlaceholder));
        })();
      }, 400);
    });
    return () => {
      disposed = true;
      unsubscribe();
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      modelPreloadAbortRef.current?.abort();
    };
  }, [accountId]);

  function cacheModelPreviews(pack: ModelPackage) {
    const updates: Record<string, string> = {};
    for (const model of pack.models) {
      if (!model.previewPath) continue;
      const current = modelPreviewUrlsRef.current.get(model.id);
      if (current?.path === model.previewPath) continue;
      const asset = pack.assets.find((entry) => entry.path === model.previewPath);
      if (!asset) continue;
      if (current) URL.revokeObjectURL(current.url);
      const url = URL.createObjectURL(asset.blob);
      modelPreviewUrlsRef.current.set(model.id, { path: model.previewPath, url });
      updates[model.id] = url;
    }
    if (Object.keys(updates).length) setModelPreviews((current) => ({ ...current, ...updates }));
  }

  function refreshSnapshots(packages: ModelPackage[]) {
    snapshotMapRef.current ??= loadModelPreviews();
    void snapshotMapRef.current
      .then((blobs) => {
        const known = new Set(packages.flatMap((pack) => pack.models.map((model) => model.id)));
        const updates: Record<string, string> = {};
        for (const [modelId, blob] of blobs) {
          if (!known.has(modelId) || !blob?.size) continue;
          if (modelPreviewUrlsRef.current.has(modelId)) continue;
          const url = URL.createObjectURL(blob);
          modelPreviewUrlsRef.current.set(modelId, { path: SNAPSHOT_PREVIEW_PATH, url });
          updates[modelId] = url;
        }
        if (Object.keys(updates).length) setModelPreviews((current) => ({ ...current, ...updates }));
      })
      .catch(() => {});
  }

  function cacheSnapshotPreview(modelId: string, blob: Blob) {
    const current = modelPreviewUrlsRef.current.get(modelId);
    if (current && current.path !== SNAPSHOT_PREVIEW_PATH) return;
    if (current) URL.revokeObjectURL(current.url);
    const url = URL.createObjectURL(blob);
    modelPreviewUrlsRef.current.set(modelId, { path: SNAPSHOT_PREVIEW_PATH, url });
    setModelPreviews((prev) => ({ ...prev, [modelId]: url }));
    void snapshotMapRef.current?.then((map) => { map.set(modelId, blob); }).catch(() => {});
    void saveModelPreview(modelId, blob);
  }

  function releaseModelPreviews(packageId: string) {
    const removedIds: string[] = [];
    for (const [modelId, preview] of modelPreviewUrlsRef.current) {
      if (!modelId.startsWith(`${packageId}:`)) continue;
      URL.revokeObjectURL(preview.url);
      modelPreviewUrlsRef.current.delete(modelId);
      removedIds.push(modelId);
    }
    if (removedIds.length) setModelPreviews((current) => {
      const next = { ...current };
      for (const modelId of removedIds) delete next[modelId];
      return next;
    });
  }

  useEffect(() => () => {
    for (const preview of modelPreviewUrlsRef.current.values()) URL.revokeObjectURL(preview.url);
    modelPreviewUrlsRef.current.clear();
  }, []);

  function applyModelTransform() {
    const model = modelRef.current;
    const canvas = live2dCanvas;
    if (!model || !canvas) return;
    const stage = canvas.parentElement?.getBoundingClientRect();
    if (!stage || !stage.width || !stage.height) return;
    modelTransformRef.current = clampModelTransform(modelTransformRef.current, stage.width, stage.height, characterStudio ? "bottom" : undefined);
    const base = modelBaseScaleRef.current || 1;
    model.scale.set(base * modelTransformRef.current.scale);
    model.x = stage.width / 2 + modelTransformRef.current.x;
    model.y = stage.height * 0.99 + modelTransformRef.current.y;
  }

  function persistModelTransform() {
    const activeId = activeModelIdRef.current;
    if (!activeId || modelPresentationRef.current?.modelId !== activeId) return;
    saveModelTransform(activeId, { ...modelTransformRef.current });
  }

  function resetModelTransform() {
    const modelId = activeModelIdRef.current;
    if (!modelId || modelPresentationRef.current?.modelId !== modelId || !live2dCanvas) return;
    modelTransformRef.current = { x: 0, y: 0, scale: 1 };
    applyModelTransform();
    persistModelTransform();
  }

  function zoomLive2DModel(direction: -1 | 1) {
    const modelId = activeModelIdRef.current;
    const stage = live2dCanvas?.parentElement?.getBoundingClientRect();
    if (!modelId || modelPresentationRef.current?.modelId !== modelId || !stage?.width || !stage.height) return;
    modelTransformRef.current = stepModelZoom(modelTransformRef.current, direction, stage.width, stage.height, characterStudio ? "bottom" : undefined);
    applyModelTransform();
    persistModelTransform();
  }

  function preloadPackage(pack: ModelPackage, cloud: CloudLibrary | Promise<CloudLibrary | null> | null, signal: AbortSignal) {
    return availableModelPackage(pack, cloud, signal).then((loaded) => {
      signal.throwIfAborted();
      if (loaded) cacheModelPreviews(loaded);
      return loaded;
    });
  }

  function stopBackgroundPreload() {
    modelPreloadAbortRef.current?.abort();
    modelPreloadAbortRef.current = null;
  }

  function startBackgroundPreload(
    packs: ModelPackage[],
    selectedId: string | null,
    cloud: CloudLibrary | Promise<CloudLibrary | null> | null,
  ) {
    stopBackgroundPreload();
    if (packs.length === 0) return;
    const controller = new AbortController();
    modelPreloadAbortRef.current = controller;
    void preloadModelPackages(
      packs,
      selectedId,
      (pack, signal) => preloadPackage(pack, cloud, signal),
      controller.signal,
      { isActiveBusy: () => live2dBusyRef.current },
    ).catch(() => {});
  }

  async function importModels(files: File[]) {
    if (modelImporting || !files.length) return;
    stopBackgroundPreload();
    startupModelResolvedRef.current = true;
    setStartupModelPending(false);
    setModelImporting(true);
    setModelImportProgress({ label: "กำลังเตรียมไฟล์โมเดลแป๊บ…", percent: null });
    const wasPaused = modelPaused;
    setModelPaused(true);
    setModelNotice(null);
    try {
      // let render effect release gpu textures before expanding next package
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const importingZip = files.length === 1 && /\.zip$/i.test(files[0].name);
      setModelImportProgress(importingZip ? { label: "กำลังแตกไฟล์โมเดล…", percent: 0 } : { label: "กำลังเช็กไฟล์โมเดลให้…", percent: null });
      let reportedExtraction = -1;
      const pack = await importModelFiles(files, importingZip ? (ratio) => {
        const percent = Math.min(99, Math.round(Math.max(0, Math.min(1, ratio)) * 100));
        if (percent <= reportedExtraction) return;
        reportedExtraction = percent;
        setModelImportProgress({ label: "กำลังแตกไฟล์โมเดล…", percent });
      } : undefined);
      setModelImportProgress({ label: "กำลังเซฟโมเดลลงเครื่องนี้…", percent: null });
      await saveModelPackage(pack);
      setModelPackages((current) => [...current.map(modelCatalogEntry), pack]);
      setActiveModelId(pack.models[0].id);
      void navigator.storage?.persist?.().catch(() => {});
      if (isCloudLibraryAllowed(cloudLibrary) && accountRef.current?.capabilities.canUseCloudModels !== false) {
        setModelImportProgress({ label: "กำลังเตรียมอัปขึ้น Cloud ส่วนตัว…", percent: null });
        await syncModelToCloud(pack, importingZip ? files[0] : undefined);
      }
    } catch (error) {
      if (error instanceof CloudModelError && error.code === "STORAGE_QUOTA_EXCEEDED") {
        setModelNotice("เซฟลงเครื่องนี้ให้แล้วนะ แต่พื้นที่ Cloud R2 ส่วนตัวเต็ม 512 MB แล้วอะ ลบอันเก่าออกก่อนค่อยอัปเพิ่มน้า");
      } else if (error instanceof CloudModelError && error.code === "TIER_REQUIRED") {
        setModelNotice(CLOUD_TIER_REQUIRED_MESSAGE);
      } else {
        setModelNotice(error instanceof Error ? error.message : "เอาโมเดลนี้เข้าไม่สำเร็จแฮะ ลองเช็กไฟล์อีกทีนะ");
      }
    } finally {
      setModelImporting(false);
      setModelImportProgress(null);
      setModelPaused(wasPaused);
    }
  }

  async function syncModelToCloud(pack: ModelPackage, originalZip?: File) {
    const saved = await uploadCloudModel(pack, (message) => {
      const match = /(\d{1,3})%/.exec(message);
      setModelImportProgress({ label: message.replace(/\s*\d{1,3}%\s*$/, "").trim(), percent: match ? Math.min(100, Number(match[1])) : null });
    }, originalZip);
    await saveModelPackage(saved.pack).catch(() => {});
    setModelPackages((current) => current.map((entry) => entry.id === pack.id ? saved.pack : entry));
    const selectedId = saved.pack.models.find((model) => model.manifestPath === activeModel?.manifestPath)?.id ?? saved.pack.models[0].id;
    setActiveModelId(selectedId);
    void saveCloudModelPreference(selectedId).catch(() => {});
    setCloudLibrary((current) => current ? {
      ...current,
      usage: saved.usage ?? current.usage,
      personalUsage: saved.personalUsage ?? current.personalUsage,
      models: [...current.models, { id: saved.pack.id, byteSize: saved.byteSize, scope: saved.scope, manifests: saved.pack.models.map((model) => ({ path: model.manifestPath, name: model.name })) }],
    } : current);
    await removeModelPackage(pack.id).catch(() => {});
    void refreshAccount();
    setModelNotice("เซฟโมเดลขึ้น Cloud ส่วนตัวให้เรียบร้อย จึ้ง!");
  }

  async function saveActiveModelToCloud() {
    if (!activePackage || modelImporting || !isCloudLibraryAllowed(cloudLibrary) || accountRef.current?.capabilities.canUseCloudModels === false) return;
    setModelImporting(true);
    setModelImportProgress({ label: "กำลังเตรียมอัปขึ้น Cloud ส่วนตัว…", percent: null });
    try { await syncModelToCloud(activePackage); }
    catch (error) {
      if (error instanceof CloudModelError && error.code === "TIER_REQUIRED") {
        setModelNotice(CLOUD_TIER_REQUIRED_MESSAGE);
      } else {
        setModelNotice(error instanceof Error ? error.message : "อัปโมเดลขึ้น Cloud ไม่ติดแฮะ ลองใหม่อีกรอบนะ");
      }
    }
    finally { setModelImporting(false); setModelImportProgress(null); }
  }

  async function chooseModel(id: string) {
    if (modelImporting) return;
    stopBackgroundPreload();
    startupModelResolvedRef.current = true;
    setStartupModelPending(false);
    const pack = modelPackages.find((entry) => entry.models.some((model) => model.id === id));
    if (!pack) return;
    setModelSwitchPending(true);
    modelSelectionAbortRef.current?.abort();
    const abort = new AbortController(); modelSelectionAbortRef.current = abort;
    cancelTiming(modelSelectionTimingRef.current);
    modelSelectionTimingRef.current = startTiming("model_select_to_first_frame");
    modelLoadIdRef.current++;
    modelRenderAbortRef.current?.abort();
    setModelNotice("กำลังโหลดไฟล์โมเดล…");
    try {
      const downloaded = await availableModelPackage(pack, cloudLibrary ?? modelCloudRequestRef.current, abort.signal);
      abort.signal.throwIfAborted();
      if (!downloaded) throw new Error("หาไฟล์โมเดลไม่เจอแฮะ");
      if (!downloaded.models.some((model) => model.id === id)) throw new Error("โมเดลนี้ไม่มีอยู่ในชุดไฟล์แล้วอะ ลองจิ้มตัวอื่นดูนะ");
      cacheModelPreviews(downloaded);
      setModelPackages((current) => current.map((entry) => entry.id === pack.id ? downloaded : modelCatalogEntry(entry)));
      setActiveModelId(id);
      writeModelSelection(localStorage, id);
      if (cloudLibrary?.cloudAllowed !== false && cloudLibrary?.models.some((model) => model.id === pack.id)) void saveCloudModelPreference(id).catch(() => {});
      setModelNotice(null);
      setModelPaused(false);
      setModelReload((value) => value + 1);
    } catch (error) {
      if (abort.signal.aborted) return;
      setPendingModelId(null);
      setModelSwitchPending(false);
      cancelTiming(modelSelectionTimingRef.current);
      setModelStatus(modelRef.current ? "ready" : "error");
      setModelNotice(error instanceof Error ? error.message : "โหลดโมเดลไม่ขึ้นแฮะ");
    } finally { if (modelSelectionAbortRef.current === abort) modelSelectionAbortRef.current = null; }
  }

  async function removeActiveModel() {
    if (!activePackage || modelImporting) return;
    stopBackgroundPreload();
    setModelImporting(true);
    try {
      if (cloudLibrary?.cloudAllowed !== false && cloudLibrary?.models.some((model) => model.id === activePackage.id)) {
        await deleteCloudModel(activePackage.id);
        setCloudLibrary((current) => current ? { ...current, models: current.models.filter((model) => model.id !== activePackage.id) } : current);
        void getCloudModels().then(setCloudLibrary).catch(() => {});
        void refreshAccount();
      }
      await removeModelPackage(activePackage.id);
      releaseModelPreviews(activePackage.id);
      for (const model of activePackage.models) clearModelTransform(model.id);
      void Promise.all(activePackage.models.map((model) => removeModelPreview(model.id))).catch(() => {});
      const remaining = modelPackages.filter((pack) => pack.id !== activePackage.id);
      setModelPackages(remaining);
      setActiveModelId(remaining[0]?.models[0]?.id ?? null);
      setModelNotice(null);
    } catch { setModelNotice("ลบโมเดลยังไม่สำเร็จ ลองกดอีกทีนะ"); }
    finally { setModelImporting(false); }
  }

  function toggleSavedExpression(expression: string) {
    if (!activeModel || !activePackage || !activeModel.expressions.includes(expression)) return;
    const current = activeExpressionModelRef.current === activeModel.id ? activeExpressionsRef.current : [];
    const next = current.includes(expression) ? current.filter((item) => item !== expression) : [...current, expression];
    if (next.length > 128) { setModelNotice("เลือกผสมสีหน้าได้สูงสุด 128 อันต่อโมเดลนะเธอ"); return; }
    saveExpressionSelection(next);
  }

  function saveExpressionSelection(next: string[]) {
    if (!activeModel || !activePackage) return;
    const key = modelExpressionPreferenceKey(activePackage.id, activeModel.manifestPath);
    activeExpressionModelRef.current = activeModel.id;
    activeExpressionsRef.current = next;
    setActiveExpressionsModelId(activeModel.id);
    pendingExpressionPreferencesRef.current.set(key, next);
    setActiveExpressions(next);
    setActiveExpression(null);
    setModelNotice(null);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Cloud preference remains available when configured. */ }
    setModelReload((value) => value + 1);

    if (!cloudLibraryRef.current || cloudLibraryRef.current.cloudAllowed === false || !cloudLibraryRef.current.models.some((model) => model.id === activePackage.id)) return;
    const saveVersion = (expressionSaveVersionsRef.current.get(key) ?? 0) + 1;
    expressionSaveVersionsRef.current.set(key, saveVersion);
    const previousSave = expressionSaveQueuesRef.current.get(key) ?? Promise.resolve();
    const request = previousSave.catch(() => {}).then(() => saveCloudModelExpressions(activePackage.id, activeModel.manifestPath, next));
    expressionSaveQueuesRef.current.set(key, request.then(() => {}, () => {}));
    void request.then((result) => {
      if (expressionSaveVersionsRef.current.get(key) !== saveVersion) return;
      pendingExpressionPreferencesRef.current.set(key, result.expressions);
      const currentLibrary = cloudLibraryRef.current;
      if (!currentLibrary) return;
      const updated: CloudLibrary = {
        ...currentLibrary,
        models: currentLibrary.models.map((model) => model.id === activePackage.id
          ? { ...model, expressionPreferences: { ...model.expressionPreferences, [activeModel.manifestPath]: result.expressions } }
          : model),
      };
      cloudLibraryRef.current = updated;
      setCloudLibrary(updated);
    }).catch(() => { if (expressionSaveVersionsRef.current.get(key) === saveVersion) setModelNotice("เซฟสีหน้าไว้ในเครื่องนี้ให้ละ แต่ยังซิงก์ขึ้นคลาวด์ไม่ติดนะ"); });
  }

  function clearSavedExpressions() {
    const selected = activeExpressionModelRef.current === activeModel?.id ? activeExpressionsRef.current : [];
    if (!selected.length) { resetReaction(); return; }
    saveExpressionSelection([]);
  }

  async function selectMotion(motion: ModelMotion | null) {
    const actionId = ++motionActionRef.current;
    const loadId = modelLoadIdRef.current;
    try {
      const manager = modelRef.current?.internalModel?.motionManager;
      if (!manager) return;
      manager.stopAllMotions();
      setModelNotice(null);
      setActiveMotion(motion ? `${motion.group}:${motion.index}` : null);
      if (!motion && modelRestStateRef.current) {
        restoreModelRestState(modelRef.current.internalModel.coreModel, modelRestStateRef.current);
      }
      if (motion) {
        const started = await modelRef.current.motion(motion.group, motion.index, 3);
        if (actionId !== motionActionRef.current || loadId !== modelLoadIdRef.current) return;
        if (!started) throw new Error("Motion unavailable");
      }
    } catch {
      if (actionId === motionActionRef.current && loadId === modelLoadIdRef.current) {
        setActiveMotion(null);
        setModelNotice("ท่าทางนี้เล่นไม่ได้แฮะ");
      }
    }
  }

  useEffect(() => {
    if (!sidebarOpen && !requestModalOpen && !limitModalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (requestModalOpen) { setRequestModalOpen(false); return; }
      if (limitModalOpen) { setLimitModalOpen(false); return; }
      if (!isSettings) { setPanel(null); setSidebarOpen(false); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isSettings, sidebarOpen, requestModalOpen, limitModalOpen]);

  useEffect(() => {
    const today = new Date().toISOString().slice(0, 10);
    const lastCheckIn = window.localStorage.getItem("vivian-checkin-date");
    const previousStreak = Number(window.localStorage.getItem("vivian-streak") ?? 0);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const nextStreak = lastCheckIn === today ? previousStreak : lastCheckIn === yesterday ? previousStreak + 1 : 1;
    if (lastCheckIn !== today) window.localStorage.setItem("vivian-checkin-date", today);
    window.localStorage.setItem("vivian-streak", String(nextStreak));
    queueMicrotask(() => {
      setStreak(nextStreak);
      setPreferencesReady(true);
    });
  }, []);

  useEffect(() => {
    startupTimingRef.current = startTiming("page_load_to_model_first_frame", 0);
    return scheduleBackgroundWork(() => setBackgroundReady(true));
  }, []);

  useEffect(() => {
    const unlock = () => {
      audioUnlockedByUserRef.current = true;
      void unlockAudio();
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    const cancelMemory = scheduleBackgroundWork(() => { void loadMemory(); });
    const onVisible = () => { lastActivityRef.current = Date.now(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelMemory();
      window.removeEventListener("pointerdown", unlock);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    if (avatarMode === "live2d") return;
    stopBackgroundPreload();
    modelSelectionAbortRef.current?.abort();
    modelRenderAbortRef.current?.abort();
    modelPresentationRef.current?.dispose();
    modelPresentationRef.current = null;
    modelRef.current = null;
    modelRestStateRef.current = null;
    pixiAppRef.current?.destroy(false, { children: true });
    pixiAppRef.current = null;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStartupModelPending(false);
    setModelSwitchPending(false);
  }, [avatarMode]);

  useEffect(() => {
    if (!live2dCanvas || !avatarModeReady || avatarMode !== "live2d" || !preferencesReady || !modelsReady || graphicsLost || modelPaused) return;
    stopBackgroundPreload();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setActiveExpression(null);
    setActiveMotion(null);
    if (!activeModel || !activePackage) {
      modelPresentationRef.current?.dispose(); modelPresentationRef.current = null;
      modelRef.current = null; modelRestStateRef.current = null;
      setModelStatus("empty"); setModelSwitchPending(false);
      startupModelResolvedRef.current = true; setStartupModelPending(false); return;
    }
    modelTransformRef.current = loadModelTransform(activeModel.id);
    modelBaseScaleRef.current = 1;
    setModelStatus("loading");
    setTextureSummary(null);
    const textureAbort = new AbortController();
    modelRenderAbortRef.current = textureAbort;
    let releaseResources: (() => void) | undefined;
    const compositeExpressionUrls = new Map<string, string>();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let app: any;
    let resizeModel = () => {};
    let queueResize = () => {};
    let handleOrientationChange = () => {};
    let resizeFrame: number | undefined;
    let resizeTimeout: number | undefined;
    let stageResizeObserver: ResizeObserver | undefined;
    let disposed = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let ownedModel: any;
    let promoted = false;
    let renderTiming: LocalTiming | undefined;
    const loadId = ++modelLoadIdRef.current;
    const clearBreadcrumb = () => {
      if (loadId !== modelLoadIdRef.current) return;
      try { clearModelLoadState(sessionStorage, activeModel.id); } catch { /* ignore */ }
    };
    const clearRecovery = () => {
      if (loadId !== modelLoadIdRef.current) return;
      try { clearModelLoadState(sessionStorage, activeModel.id, true); } catch { /* ignore */ }
    };
    window.addEventListener("pagehide", clearRecovery);
    try { sessionStorage.setItem("vivian-model-loading", activeModel.id); } catch { /* ignore */ }
    void (async () => {
      try {
        const hydrationPromise = availableModelPackage(activePackage, cloudLibraryRef.current ?? modelCloudRequestRef.current, textureAbort.signal);
        const [[PIXI, { Live2DModel, Cubism4ModelSettings }], , renderPackage] = await Promise.all([
          preloadLive2DModules(),
          waitForCubismCore(textureAbort.signal),
          hydrationPromise,
        ]);
        textureAbort.signal.throwIfAborted();
        if (disposed) return;
        const isAppleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
        // cap dpr on ios safari to avoid jetsam oom
        const appleResolution = Math.min(Math.max(window.devicePixelRatio || 1, 1), 1.25);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (window as any).PIXI = PIXI;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (Live2DModel as any).registerTicker(PIXI.Ticker);
        app = pixiAppRef.current;
        if (!app) {
          app = new PIXI.Application({
            view: live2dCanvas,
            backgroundAlpha: 0,
            antialias: !isAppleMobile,
            autoDensity: true,
            resolution: isAppleMobile ? appleResolution : Math.min(window.devicePixelRatio || 1, 2),
            powerPreference: isAppleMobile ? "low-power" : "high-performance",
          });
          app.ticker.maxFPS = isAppleMobile ? 30 : 60;
          pixiAppRef.current = app;
        }
        if (callOpenRef.current) {
          app.stop();
        }
        const maxTextureSize = app.renderer.gl.getParameter(app.renderer.gl.MAX_TEXTURE_SIZE) as number;
        live2dCanvas.dataset.gpuTextureLimit = String(maxTextureSize);
        const mobileDevice = isAppleMobile || /Android|Mobile/i.test(navigator.userAgent);
        if (!renderPackage) throw new Error("หาไฟล์โมเดลในเครื่องไม่เจอแฮะ ลองโหลดจาก Cloud หรือเอาไฟล์โมเดลเข้ามาใหม่อีกรอบนะ");
        cacheModelPreviews(renderPackage);
        if (renderPackage !== activePackage) {
          // swap in hydrated package so quality changes don't re-download
          setModelPackages((current) => current.map((entry) => entry.id === renderPackage.id ? renderPackage : entry));
          setModelNotice(null);
          return;
        }
        const renderModel = renderPackage.models.find((entry) => entry.id === activeModel.id || entry.manifestPath === activeModel.manifestPath);
        if (!renderModel) throw new Error("ตัวที่เลือกไว้เมื่อกี้เปลี่ยนไปแล้วอะ ลองจิ้มโมเดลใหม่อีกทีนะ");
        const preferenceKey = modelExpressionPreferenceKey(renderPackage.id, renderModel.manifestPath);
        const pendingExpressions = pendingExpressionPreferencesRef.current.get(preferenceKey);
        const cloudModel = cloudLibraryRef.current?.models.find((entry) => entry.id === renderPackage.id);
        const cloudHasPreference = Boolean(cloudModel?.expressionPreferences && Object.prototype.hasOwnProperty.call(cloudModel.expressionPreferences, renderModel.manifestPath));
        let savedExpressions = pendingExpressions ?? (cloudHasPreference ? cloudModel!.expressionPreferences![renderModel.manifestPath] : undefined);
        if (!savedExpressions) {
          try {
            const cached = JSON.parse(localStorage.getItem(preferenceKey) ?? "null");
            if (Array.isArray(cached) && cached.every((name) => typeof name === "string")) savedExpressions = cached;
          } catch { /* Optional local preference cache. */ }
        }
        const selectedExpressions = [...new Set((savedExpressions ?? []).filter((name) => renderModel.expressions.includes(name)))];
        activeExpressionsRef.current = selectedExpressions;
        activeExpressionModelRef.current = renderModel.id;
        setActiveExpressions(selectedExpressions);
        setActiveExpressionsModelId(renderModel.id);
        let shouldApplyStack = false;
        renderTiming = startTiming("model_load_to_first_frame");
        const resources = await createModelResources(renderPackage, renderModel, {
          maxDimension: textureQuality === "original"
            ? Math.min(maxTextureSize, isAppleMobile ? 2048 : mobileDevice ? 4096 : 8192)
            : Math.min(maxTextureSize, isAppleMobile ? 2048 : 4096),
          budgetBytes: (isAppleMobile ? 36 : mobileDevice ? 64 : 128) * 1024 * 1024,
          original: textureQuality === "original",
          signal: textureAbort.signal,
        });
        releaseResources = () => {
          resources.dispose();
          for (const url of compositeExpressionUrls.values()) URL.revokeObjectURL(url);
          compositeExpressionUrls.clear();
        };
        if (disposed || loadId !== modelLoadIdRef.current) { releaseResources(); return; }
        let manifest = resources.manifest;
        let resolveModelAsset = resources.resolve;
        if (selectedExpressions.length) {
          const expressionDefinitions = resources.manifest.FileReferences.Expressions ?? [];
          const parameterSets = await loadExpressionParameterSets(expressionDefinitions, resources.resolve);
          const stackSelections = selectedExpressions.filter((name) => parameterSets.has(name));
          if (stackSelections.length !== selectedExpressions.length) setModelNotice("มีบางสีหน้าที่เคยเซฟไว้หาไม่เจอในโมเดลชุดนี้แฮะ");
          const stack = createExpressionStack(parameterSets, stackSelections);
          if (stack) {
            shouldApplyStack = true;
            compositeExpressionUrls.set(SAVED_EXPRESSION_STACK_FILE, URL.createObjectURL(stack));
            const expressions = expressionDefinitions.filter((item) => item.Name !== SAVED_EXPRESSION_STACK_NAME);
            const emotionStackNames = new Map<string, string>();
            const emotionDefinitions: Array<{ Name: string; File: string }> = [];
            for (const [index, definition] of expressionDefinitions.entries()) {
              if (stackSelections.includes(definition.Name)) {
                emotionStackNames.set(definition.Name, SAVED_EXPRESSION_STACK_NAME);
                continue;
              }
              const combined = createExpressionStack(parameterSets, [...stackSelections, definition.Name]);
              if (!combined) continue;
              const name = `__VivianSavedEmotionStack${index}__`;
              const file = `__vivian_saved_emotion_stack_${index}.exp3.json`;
              compositeExpressionUrls.set(file, URL.createObjectURL(combined));
              emotionDefinitions.push({ Name: name, File: file });
              emotionStackNames.set(definition.Name, name);
            }
            emotionStackNames.set(SAVED_EXPRESSION_STACK_NAME, SAVED_EXPRESSION_STACK_NAME);
            aiExpressionStacksRef.current.set(renderModel.id, emotionStackNames);
            manifest = { ...resources.manifest, FileReferences: { ...resources.manifest.FileReferences, Expressions: [...expressions, { Name: SAVED_EXPRESSION_STACK_NAME, File: SAVED_EXPRESSION_STACK_FILE }, ...emotionDefinitions] } };
            resolveModelAsset = (reference) => compositeExpressionUrls.get(reference) ?? resources.resolve(reference);
          } else {
            setModelNotice("เอาสีหน้าที่เซฟไว้มาผสมกันไม่สำเร็จอะ");
            aiExpressionStacksRef.current.delete(renderModel.id);
          }
        } else {
          aiExpressionStacksRef.current.delete(renderModel.id);
        }
        const settings = new Cubism4ModelSettings(manifest);
        settings.resolveURL = resolveModelAsset;
        const model = await Live2DModel.from(settings, { autoInteract: false });
        ownedModel = model;
        if (disposed || loadId !== modelLoadIdRef.current) {
          model.destroy({ children: true, texture: true, baseTexture: true });
          ownedModel = undefined;
          releaseResources();
          return;
        }
        if (shouldApplyStack && !await model.expression(SAVED_EXPRESSION_STACK_NAME)) setModelNotice("ใส่สีหน้าที่เซฟไว้ให้โมเดลนี้ไม่ติดแฮะ");
        const stopWind = attachModelWind(live2dCanvas, model.internalModel as unknown as WindInternalModel);
        model.once("destroy", stopWind);
        for (const texture of model.textures) {
          if (!texture.valid) throw new Error("รูปภาพของโมเดลโหลดไม่ครบอะ กดโหลดโมเดลใหม่อีกทีนะ");
          texture.baseTexture.mipmap = PIXI.MIPMAP_MODES.OFF;
          texture.baseTexture.wrapMode = PIXI.WRAP_MODES.CLAMP;
        }
        const restState = captureModelRestState(model.internalModel.coreModel as CubismRestModel);
        if (resources.texturePlan.some((plan) => plan.source.width !== plan.render.width || plan.source.height !== plan.render.height)) {
          const source = Math.max(...resources.texturePlan.flatMap((plan) => [plan.source.width, plan.source.height]));
          const render = Math.max(...resources.texturePlan.flatMap((plan) => [plan.render.width, plan.render.height]));
          setTextureSummary({ render, source });
        }
        const bounds = model.getLocalBounds();
        resizeModel = () => {
          const stage = live2dCanvas.parentElement?.getBoundingClientRect();
          if (!stage) return;
          const width = Math.max(1, Math.round(stage.width));
          const height = Math.max(1, Math.round(stage.height));
          app.renderer.resolution = isAppleMobile ? appleResolution : Math.min(window.devicePixelRatio || 1, 2);
          app.renderer.resize(width, height);
          const baseScale = Math.min((width * (width > height ? .43 : .88)) / bounds.width, ((height - Math.min(124, height * .15)) * .88) / bounds.height);
          modelBaseScaleRef.current = baseScale;
          const transform = clampModelTransform(modelTransformRef.current, width, height, characterStudio ? "bottom" : undefined);
          modelTransformRef.current = transform;
          model.scale.set(baseScale * transform.scale);
          // pivot from measured bounds since artist origins vary
          model.anchor.set(0, 0);
          model.pivot.set(bounds.x + bounds.width / 2, bounds.y + bounds.height);
          model.x = width / 2 + transform.x;
          model.y = height * .99 + transform.y;
        };
        app.stage.addChild(model);
        queueResize = () => {
          if (resizeFrame) cancelAnimationFrame(resizeFrame);
          if (resizeTimeout) window.clearTimeout(resizeTimeout);
          resizeFrame = requestAnimationFrame(() => requestAnimationFrame(resizeModel));
          resizeTimeout = window.setTimeout(resizeModel, 240);
        };
        handleOrientationChange = () => {
          queueResize();
        };
        queueResize();
        resizeModel();
        textureAbort.signal.throwIfAborted();
        if (loadId !== modelLoadIdRef.current) throw new DOMException("Superseded model", "AbortError");
        const previous = modelPresentationRef.current;
        if (previous) previous.model.visible = false;
        try { app.renderer.render(app.stage); }
        catch (error) { if (previous) previous.model.visible = true; throw error; }
        if (app.renderer.gl.isContextLost()) throw new Error("หน่วยความจำภาพของเครื่องเต็มอะ ลองเปลี่ยนความชัดเป็น 'ออโต้' แล้วโหลดโมเดลใหม่ดูนะ");
        modelRef.current = model;
        modelRestStateRef.current = restState;
        modelPresentationRef.current = { modelId: activeModel.id, model, dispose: () => {
          stageResizeObserver?.disconnect();
          if (resizeFrame) cancelAnimationFrame(resizeFrame);
          if (resizeTimeout) window.clearTimeout(resizeTimeout);
          window.removeEventListener("resize", queueResize);
          window.removeEventListener("orientationchange", handleOrientationChange);
          window.visualViewport?.removeEventListener("resize", queueResize);
          app.stage.removeChild(model);
          model.destroy({ children: true, texture: true, baseTexture: true });
          releaseResources?.();
        } };
        promoted = true;
        previous?.dispose();
        finishTiming(renderTiming);
        finishTiming(modelSelectionTimingRef.current);
        finishTiming(startupTimingRef.current);
        window.dispatchEvent(new Event("vivian-model-first-frame"));
        setModelStatus("ready");
        setModelSwitchPending(false);
        startupModelResolvedRef.current = true;
        setStartupModelPending(false);
        clearRecovery();
        // fallback thumbnail via RenderTexture (full-frame readback is black on ios)
        if (!renderModel.previewPath) {
          void (async () => {
            try {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const Extract = (PIXI as any).Extract;
              if (!Extract) return;
              const extract = new Extract(app.renderer);
              const frame = extract.canvas(app.stage) as HTMLCanvasElement | undefined;
              if (!frame) return;
              const crop = faceCrop(
                { x: 0, y: 0, width: frame.width, height: frame.height },
                frame.width,
                frame.height,
              );
              const blob = await snapshotToBlob(frame, 360, 0.72, crop ?? undefined);
              if (!blob) return;
              if (disposed || loadId !== modelLoadIdRef.current) return;
              cacheSnapshotPreview(renderModel.id, blob);
            } catch { /* Card keeps its pink name fallback. */ }
          })();
        }
        window.addEventListener("resize", queueResize);
        window.addEventListener("orientationchange", handleOrientationChange);
        window.visualViewport?.addEventListener("resize", queueResize);
        if (typeof ResizeObserver !== "undefined" && live2dCanvas.parentElement) {
          stageResizeObserver = new ResizeObserver(queueResize);
          stageResizeObserver.observe(live2dCanvas.parentElement);
        }
      } catch (error) {
        clearRecovery();
        cancelTiming(renderTiming);
        if (!disposed && loadId === modelLoadIdRef.current) cancelTiming(modelSelectionTimingRef.current);
        if (modelPresentationRef.current && !promoted) {
          modelPresentationRef.current.model.visible = true;
          if (!app?.renderer.gl.isContextLost()) app?.renderer.render(app.stage);
        }
        if (ownedModel && !promoted) {
          app?.stage.removeChild(ownedModel);
          ownedModel.destroy({ children: true, texture: true, baseTexture: true });
          if (modelRef.current === ownedModel) { modelRef.current = null; modelRestStateRef.current = null; }
          ownedModel = undefined;
        }
        if (!disposed && loadId === modelLoadIdRef.current) {
          console.error("Live2D failed to load", error);
          setModelStatus("error");
          startupModelResolvedRef.current = true;
          setStartupModelPending(false);
          setModelSwitchPending(false);
          setModelNotice(error instanceof Error ? error.message : "เปิดโมเดลนี้ไม่ขึ้นแฮะ ลองเช็กดูนะว่าเป็น Live2D Cubism 4 และไฟล์ครบหรือเปล่า");
        }
        if (!promoted) releaseResources?.();
      }
    })();
    return () => {
      disposed = true;
      textureAbort.abort();
      if (modelRenderAbortRef.current === textureAbort) modelRenderAbortRef.current = null;
      clearBreadcrumb();
      modelLoadIdRef.current += 1;
      window.removeEventListener("pagehide", clearRecovery);
      if (!promoted) {
        if (resizeFrame) cancelAnimationFrame(resizeFrame);
        if (resizeTimeout) window.clearTimeout(resizeTimeout);
        window.removeEventListener("resize", queueResize);
        window.removeEventListener("orientationchange", handleOrientationChange);
        window.visualViewport?.removeEventListener("resize", queueResize);
      }
      cancelTiming(renderTiming);
      if (!promoted) {
        if (ownedModel && app) {
          app.stage.removeChild(ownedModel);
          ownedModel.destroy({ children: true, texture: true, baseTexture: true });
        }
        ownedModel = undefined;
        releaseResources?.();
      }
    };
  }, [live2dCanvas, characterStudio, avatarModeReady, avatarMode, preferencesReady, modelsReady, activeModel, activePackage, cloudLibrary, textureQuality, modelReload, graphicsLost, modelPaused]);

  useEffect(() => {
    if (avatarMode !== "live2d" || !live2dCanvas) return;
    const canvas = live2dCanvas;
    const lost = (event: Event) => {
      event.preventDefault();
      pixiAppRef.current?.stop();
      setGraphicsLost(true);
      setModelStatus("error");
      setModelNotice("ระบบภาพของเครื่องสะดุดไปแป๊บ เดี๋ยวพอหายแล้ววิเวียนโหลดโมเดลให้ใหม่นะ");
    };
    const restored = () => {
      if (!callOpenRef.current) {
        pixiAppRef.current?.start();
      }
      setGraphicsLost(false);
      setModelNotice(null);
      setModelReload((value) => value + 1);
    };
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    return () => {
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
    };
  }, [avatarMode, live2dCanvas]);

  useEffect(() => {
    if (avatarMode !== "live2d") return;
    if (callOpen) {
      pixiAppRef.current?.stop();
      stopLipSync();
    } else if (!graphicsLost && !document.hidden) {
      pixiAppRef.current?.start();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callOpen, avatarMode, graphicsLost]);

  useEffect(() => {
    if (avatarMode !== "live2d" || !live2dCanvas) return;
    const canvas = live2dCanvas;
    const canTransform = () => Boolean(!graphicsLost && activeModelId && activeModelIdRef.current === activeModelId
      && modelPresentationRef.current?.modelId === activeModelId && modelRef.current);
    const pointers = new Map<number, { x: number; y: number }>();
    let dragStart: { pointerId: number; x: number; y: number; offsetX: number; offsetY: number } | null = null;
    let dragMoved = 0;
    let pinchStart: { distance: number; midX: number; midY: number; scale: number; offsetX: number; offsetY: number } | null = null;
    let lastTapAt = 0;
    let dragging = false;
    let gestureChanged = false;
    let pinched = false;
    let wheelPersistTimer: number | undefined;

    const setCursor = () => {
      canvas.style.cursor = dragging ? "grabbing" : "grab";
    };

    const stageSize = () => {
      const stage = canvas.parentElement?.getBoundingClientRect();
      return { width: Math.max(0, stage?.width ?? 0), height: Math.max(0, stage?.height ?? 0) };
    };

    const apply = () => {
      const model = modelRef.current;
      if (!model || !canTransform()) return;
      const { width, height } = stageSize();
      if (!width || !height) return;
      modelTransformRef.current = clampModelTransform(modelTransformRef.current, width, height, characterStudio ? "bottom" : undefined);
      model.x = width / 2 + modelTransformRef.current.x;
      model.y = height * 0.99 + modelTransformRef.current.y;
      model.scale.set((modelBaseScaleRef.current || 1) * modelTransformRef.current.scale);
    };

    const persist = () => {
      if (!activeModelId || !canTransform()) return;
      saveModelTransform(activeModelId, { ...modelTransformRef.current });
    };

    const reset = () => {
      modelTransformRef.current = { x: 0, y: 0, scale: 1 };
      apply();
      persist();
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || pointers.size >= 2 || !canTransform()) return;
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        /* Pointer capture is best-effort. */
      }
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 1) {
        gestureChanged = false;
        pinched = false;
        dragStart = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, offsetX: modelTransformRef.current.x, offsetY: modelTransformRef.current.y };
        dragMoved = 0;
        pinchStart = null;
        dragging = true;
      } else if (pointers.size === 2) {
        pinched = true;
        lastTapAt = 0;
        const [a, b] = [...pointers.values()];
        pinchStart = {
          distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
          midX: (a.x + b.x) / 2,
          midY: (a.y + b.y) / 2,
          scale: modelTransformRef.current.scale,
          offsetX: modelTransformRef.current.x,
          offsetY: modelTransformRef.current.y,
        };
        dragStart = null;
        dragging = true;
      }
      setCursor();
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!canTransform() || !pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pinchStart && pointers.size >= 2) {
        gestureChanged = true;
        const [a, b] = [...pointers.values()].slice(0, 2);
        const distance = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;
        modelTransformRef.current.scale = pinchStart.scale * (distance / pinchStart.distance);
        modelTransformRef.current.x = pinchStart.offsetX + (midX - pinchStart.midX);
        modelTransformRef.current.y = pinchStart.offsetY + (midY - pinchStart.midY);
        const { width, height } = stageSize();
        modelTransformRef.current = clampModelTransform(modelTransformRef.current, width, height, characterStudio ? "bottom" : undefined);
        apply();
        return;
      }
      if (dragStart && dragStart.pointerId === event.pointerId) {
        dragMoved = Math.max(dragMoved, Math.hypot(event.clientX - dragStart.x, event.clientY - dragStart.y));
        gestureChanged ||= dragMoved >= 3;
        modelTransformRef.current.x = dragStart.offsetX + (event.clientX - dragStart.x);
        modelTransformRef.current.y = dragStart.offsetY + (event.clientY - dragStart.y);
        const { width, height } = stageSize();
        modelTransformRef.current = clampModelTransform(modelTransformRef.current, width, height, characterStudio ? "bottom" : undefined);
        apply();
      }
    };

    const onPointerUp = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId)) return;
      try {
        canvas.releasePointerCapture?.(event.pointerId);
      } catch {
        /* Already released when the gesture ended. */
      }
      if (pointers.size === 0) {
        if (gestureChanged) persist();
        if (event.type === "pointerup" && canTransform() && dragMoved < 8 && !pinched) {
          const now = Date.now();
          if (now - lastTapAt < 350) reset();
          lastTapAt = now;
        }
        dragStart = null;
        pinchStart = null;
        dragging = false;
      } else if (pointers.size === 1) {
        const [id, pos] = [...pointers.entries()][0];
        dragStart = { pointerId: id, x: pos.x, y: pos.y, offsetX: modelTransformRef.current.x, offsetY: modelTransformRef.current.y };
        dragMoved = 0;
        pinchStart = null;
      }
      setCursor();
    };

    const onDoubleClick = (event: MouseEvent) => {
      if (!canTransform()) return;
      event.preventDefault();
      reset();
    };

    const onWheel = (event: WheelEvent) => {
      if (!canTransform()) return;
      event.preventDefault();
      const zoom = Math.exp(-event.deltaY * 0.0012 * (event.ctrlKey || event.metaKey ? 1.6 : 1));
      modelTransformRef.current.scale *= zoom;
      const { width, height } = stageSize();
      modelTransformRef.current = clampModelTransform(modelTransformRef.current, width, height, characterStudio ? "bottom" : undefined);
      apply();
      if (wheelPersistTimer !== undefined) window.clearTimeout(wheelPersistTimer);
      wheelPersistTimer = window.setTimeout(persist, 200);
    };

    canvas.style.cursor = "grab";
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("lostpointercapture", onPointerUp);
    canvas.addEventListener("dblclick", onDoubleClick);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("lostpointercapture", onPointerUp);
      canvas.removeEventListener("dblclick", onDoubleClick);
      canvas.removeEventListener("wheel", onWheel);
      canvas.style.cursor = "";
      pointers.clear();
      if (wheelPersistTimer !== undefined) window.clearTimeout(wheelPersistTimer);
    };
  }, [activeModelId, avatarMode, characterStudio, graphicsLost, live2dCanvas]);

  useEffect(() => () => {
    modelSelectionAbortRef.current?.abort();
    cancelTiming(modelSelectionTimingRef.current); cancelTiming(startupTimingRef.current);
  }, []);

  useEffect(() => {
    if (!live2dCanvas) return;
    let attached = true;
    queueMicrotask(() => { if (attached) setGraphicsLost(false); });
    return () => {
      attached = false;
      modelRenderAbortRef.current?.abort();
      modelPresentationRef.current?.dispose();
      modelPresentationRef.current = null;
      modelRef.current = null;
      modelRestStateRef.current = null;
      // React owns the canvas; destroy the old renderer without removing its DOM node.
      pixiAppRef.current?.destroy(false, { children: true });
      pixiAppRef.current = null;
    };
  }, [live2dCanvas]);

  useEffect(() => () => {
    micEnabledRef.current = false;
    stopRecording();
    scribeRef.current?.stop();
    scribeRef.current = null;
    pcmCaptureRef.current?.stop();
    pcmCaptureRef.current = null;
    if (sttClearTimerRef.current !== null) { window.clearTimeout(sttClearTimerRef.current); sttClearTimerRef.current = null; }
    chatStreamAbortRef.current?.abort();
    chatStreamAbortRef.current = null;
    audioStreamingRef.current?.dispose();
    audioStreamingRef.current = null;
    if (kineticLoopRef.current !== null) { cancelAnimationFrame(kineticLoopRef.current); kineticLoopRef.current = null; }
  }, []);

  async function loadMemory() {
    if (resettingRef.current) return;
    const generation = memoryGenerationRef.current;
    try {
      const response = await authFetch("/api/memory", { cache: "no-store" });
      const data = await response.json();
      if (generation !== memoryGenerationRef.current || resettingRef.current) return;
      if (Array.isArray(data.memories)) setMemories(data.memories);
      if (typeof data.memorySummary === "string") setMemorySummary(data.memorySummary);
      const next = normalizeCompanion(data.companion);
      if (next) setCompanion(next);
    } catch { /* Vivian stays usable while Supabase is unavailable. */ }
  }
  function normalizeCompanion(raw: unknown): CompanionState | null {
    if (!raw || typeof raw !== "object") return null;
    const item = raw as Record<string, unknown>;
    const mood = String(item.mood ?? "calm");
    return decayCompanionState({
      affinity: Number(item.affinity ?? 22),
      trust: Number(item.trust ?? 18),
      familiarity: Number(item.familiarity ?? 8),
      mood: normalizeMood(mood),
      moodIntensity: Number(item.moodIntensity ?? item.mood_intensity ?? 35),
      conversationSummary: String(item.conversationSummary ?? item.conversation_summary ?? ""),
      lastIdleAt: typeof item.lastIdleAt === "string" ? item.lastIdleAt : typeof item.last_idle_at === "string" ? item.last_idle_at : null,
      lastInteractionAt: typeof item.lastInteractionAt === "string" ? item.lastInteractionAt : typeof item.last_interaction_at === "string" ? item.last_interaction_at : null,
    });
  }
  function markActivity() {
    lastActivityRef.current = Date.now();
  }
  function clearUserKinetic() {
    if (sttClearTimerRef.current !== null) { window.clearTimeout(sttClearTimerRef.current); sttClearTimerRef.current = null; }
    sttSync.reset();
    userKinetic.clear();
  }
  function startRealtimeStt(stream: MediaStream, generation: number) {
    clearUserKinetic();
    sttSync.setLanguage(speechLanguageRef.current);
    const client = new ScribeRealtimeClient({
      language: speechLanguageRef.current,
      fetchToken: async () => {
        const response = await authFetch("/api/stt/token", { method: "POST", signal: abortAfter(8000) });
        const data = await response.json().catch(() => null) as { token?: string } | null;
        if (!response.ok || !data?.token) throw new Error("Scribe token unavailable");
        return data.token;
      },
      callbacks: {
        onPartial: (text) => { if (generation !== memoryGenerationRef.current) return; sttSync.partial(text); userKinetic.set(sttSync.frame()); },
        onCommitted: (text) => { if (generation !== memoryGenerationRef.current) return; sttSync.commit(text); userKinetic.set(sttSync.frame()); },
        onWords: (words, text) => { if (generation !== memoryGenerationRef.current) return; if (sttSync.commit(text, words)) userKinetic.set(sttSync.frame()); },
      },
    });
    scribeRef.current = client;
    client.start();
    void startPcmCapture(stream, (pcm) => client.sendAudio(pcm)).then((capture) => {
      if (scribeRef.current === client && recordingRef.current) pcmCaptureRef.current = capture;
      else capture.stop();
    }).catch((error) => { console.warn("Realtime capture unavailable; using batch STT", error); client.stop(); if (scribeRef.current === client) scribeRef.current = null; });
  }
  function stopKinetic() {
    if (kineticLoopRef.current !== null) { cancelAnimationFrame(kineticLoopRef.current); kineticLoopRef.current = null; }
    ttsSync.interrupt();
    ttsTracker.reset();
    vivianKinetic.clear();
    setKineticActive(false);
  }
  function startKineticLoop(streamer: AudioStreamingManager) {
    if (kineticLoopRef.current !== null) cancelAnimationFrame(kineticLoopRef.current);
    const tick = () => {
      kineticLoopRef.current = null;
      if (ttsSync.currentTurnId === null) return;
      const position = streamer.getPlaybackPositionSec();
      if (ttsSync.isEnded && ttsSync.wordCount === 0) return;
      if (ttsSync.isFinished(position)) {
        vivianKinetic.set(ttsSync.frame(Number.MAX_SAFE_INTEGER).map((word) => ({ ...word, state: "past" as const })));
        return;
      }
      const frame = ttsSync.frame(position);
      vivianKinetic.set(frame);
      if (frame.length) setKineticActive(true);
      kineticLoopRef.current = requestAnimationFrame(tick);
    };
    kineticLoopRef.current = requestAnimationFrame(tick);
  }
  function stopSpeech() {
    stopKinetic();
    speakIdRef.current += 1;
    userInterruptedRef.current = true;
    chatStreamAbortRef.current?.abort();
    chatStreamAbortRef.current = null;
    audioStreamingRef.current?.interrupt();
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    speakingRef.current = false;
    setSpeaking(false);
    stopLipSync();
    resetReaction();
  }
  function unlockAudio(): Promise<void> {
    const AudioContextClass = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return Promise.resolve();
    audioContextRef.current ??= new AudioContextClass();
    if (audioPrimedRef.current && audioContextRef.current.state === "running") return Promise.resolve();
    if (audioUnlockPromiseRef.current) return withTimeout(audioUnlockPromiseRef.current, AUDIO_UNLOCK_MS, undefined);
    const context = audioContextRef.current;
    const audio = audioRef.current ?? new Audio();
    audio.setAttribute("playsinline", "true");
    audio.preload = "auto";
    if (!audio.src) audio.src = SILENT_WAV;
    audio.muted = true;
    audioRef.current = audio;
    const unlock = (async () => {
      if (context.state !== "running") await withTimeout(context.resume().then(() => undefined), 800, undefined);
      try {
        await withTimeout(audio.play().then(() => undefined), AUDIO_UNLOCK_MS, undefined);
        audio.pause();
        audio.currentTime = 0;
      } catch { /* Safari may reject empty or delayed unlock; chat must still continue. */ }
      audio.muted = false;
      audioPrimedRef.current = true;
    })();
    audioUnlockPromiseRef.current = unlock.finally(() => { audioUnlockPromiseRef.current = null; });
    return audioUnlockPromiseRef.current;
  }
  function startStreamingLipSync() {
    if (callOpenRef.current) return;
    const streamer = audioStreamingRef.current;
    const analyser = streamer?.getAnalyser();
    if (!streamer || !analyser) return;
    stopLipSync();
    const samples = new Uint8Array(analyser.fftSize);
    const spectrum = new Uint8Array(analyser.frequencyBinCount);
    const apple = usesNativeAppleAudio();
    let smoothed = 0;
    let silentFrames = 0;
    const startedAt = performance.now();
    const update = () => {
      if (!streamer.isPlaying() && !speakingRef.current) { setMouthOpen(0); lipSyncFrameRef.current = null; return; }
      analyser.getByteTimeDomainData(samples);
      analyser.getByteFrequencyData(spectrum);
      let rms = 0;
      for (const sample of samples) { const delta = (sample - 128) / 128; rms += delta * delta; }
      rms = Math.sqrt(rms / samples.length);
      let energy = 0;
      for (let index = 1; index < spectrum.length; index += 1) energy += spectrum[index];
      const spectralLevel = spectrum.length > 1 ? energy / ((spectrum.length - 1) * 255) : 0;
      const level = Math.min(1, rms * 4.8 + spectralLevel * 1.8);
      let target: number;
      if (level > 0.002) {
        silentFrames = 0;
        target = Math.max(0, Math.min(.9, Math.pow(level, .72)));
      } else if (apple && ++silentFrames > 10) {
        const elapsed = (performance.now() - startedAt) / 1000;
        target = Math.min(.62, .08 + (Math.sin(elapsed * 17) * .5 + .5) * .34 + (Math.sin(elapsed * 31) * .5 + .5) * .12);
      } else {
        target = 0;
      }
      smoothed += (target - smoothed) * (target > smoothed ? .5 : .18);
      setMouthOpen(smoothed);
      lipSyncFrameRef.current = requestAnimationFrame(update);
    };
    lipSyncFrameRef.current = requestAnimationFrame(update);
  }
  function getAudioStreamer(): AudioStreamingManager {
    if (!audioStreamingRef.current) {
      audioStreamingRef.current = new AudioStreamingManager({
        onPlaybackStart: () => {
          speakingRef.current = true;
          setSpeaking(true);
          startStreamingLipSync();
        },
        onPlaybackEnd: () => {
          speakingRef.current = false;
          setSpeaking(false);
          stopLipSync();
        },
        onInterrupt: () => {
          speakingRef.current = false;
          setSpeaking(false);
          stopLipSync();
        },
        onError: (_turnId, error, audioStarted) => {
          if (!audioStarted) {
            speakingRef.current = false;
            setSpeaking(false);
            stopLipSync();
            console.warn("Streaming TTS unavailable; falling back", error.message);
          } else {
            console.warn("Streaming TTS ended early", error.message);
          }
        },
      });
    }
    if (audioContextRef.current) {
      audioStreamingRef.current.setContext(audioContextRef.current as unknown as AudioContextLike);
    }
    return audioStreamingRef.current;
  }
  function setMouthOpen(value: number) {
    const mouth = Math.max(0, Math.min(1, value));
    if (avatarModeRef.current === "3d") {
      avatar3d.setMouthOpen(mouth);
      return;
    }
    const coreModel = modelRef.current?.internalModel?.coreModel;
    if (!coreModel) return;
    try {
      coreModel.setParameterValueById("ParamMouthOpenY", mouth);
      try { coreModel.setParameterValueById("ParamMouthForm", (mouth - .5) * .18); } catch { /* optional param */ }
    } catch (error) { console.warn("Live2D mouth parameter unavailable", error); }
  }
  function resetReaction() {
    expressionActionRef.current += 1;
    setActiveExpression(null);
    if (avatarModeRef.current === "3d") {
      avatar3d.clearReaction();
      return;
    }
    const expressionManager = modelRef.current?.internalModel?.motionManager?.expressionManager;
    try {
      if (expressionManager) {
        // clear selection too so the same expression can be re-enabled
        expressionManager.reserveExpressionIndex = -1;
        expressionManager.currentExpression = expressionManager.defaultExpression;
        expressionManager.resetExpression();
      }
    } catch (error) { console.warn("Live2D default expression unavailable", error); }
    const saved = activeExpressionModelRef.current === activeModelIdRef.current ? activeExpressionsRef.current : [];
    const hasSavedStack = activeModelIdRef.current ? aiExpressionStacksRef.current.get(activeModelIdRef.current)?.has(SAVED_EXPRESSION_STACK_NAME) : false;
    if (saved.length && hasSavedStack) void modelRef.current?.expression(SAVED_EXPRESSION_STACK_NAME).catch((error: unknown) => console.warn("Saved Live2D expressions unavailable", error));
  }
  function stopLipSync() {
    if (lipSyncFrameRef.current !== null) cancelAnimationFrame(lipSyncFrameRef.current);
    lipSyncFrameRef.current = null;
    setMouthOpen(0);
  }
  function usesNativeAppleAudio() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }
  function startNativeLipSync(audio: HTMLAudioElement) {
    if (callOpenRef.current) return;
    // don't route ios audio through AudioContext or safari plays silent
    stopLipSync();
    let smoothed = 0;
    let previousTime = audio.currentTime;
    const update = () => {
      if (audio.paused || audio.ended) { setMouthOpen(0); lipSyncFrameRef.current = null; return; }
      const delta = Math.max(0, audio.currentTime - previousTime);
      previousTime = audio.currentTime;
      const pulse = .08 + (Math.sin(audio.currentTime * 17) * .5 + .5) * .34 + (Math.sin(audio.currentTime * 31) * .5 + .5) * .12;
      const target = delta > .12 ? 0 : Math.min(.62, pulse);
      smoothed += (target - smoothed) * (target > smoothed ? .42 : .2);
      setMouthOpen(smoothed);
      lipSyncFrameRef.current = requestAnimationFrame(update);
    };
    lipSyncFrameRef.current = requestAnimationFrame(update);
  }
  function startLipSync(audio: HTMLAudioElement) {
    if (callOpenRef.current) return;
    if (usesNativeAppleAudio()) { startNativeLipSync(audio); return; }
    const context = audioContextRef.current;
    if (!context) return;
    stopLipSync();
    const analyser = analyserRef.current ?? context.createAnalyser();
    if (!analyserRef.current) {
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = .72;
      analyserRef.current = analyser;
    }
    if (!mediaSourceRef.current) {
      const source = context.createMediaElementSource(audio);
      source.connect(analyser);
      analyser.connect(context.destination);
      mediaSourceRef.current = source;
    }
    const samples = new Uint8Array(analyser.fftSize);
    const spectrum = new Uint8Array(analyser.frequencyBinCount);
    let smoothed = 0;
    const update = () => {
      if (audio.paused || audio.ended) { setMouthOpen(0); lipSyncFrameRef.current = null; return; }
      analyser.getByteTimeDomainData(samples);
      analyser.getByteFrequencyData(spectrum);
      let rms = 0;
      for (const sample of samples) { const delta = (sample - 128) / 128; rms += delta * delta; }
      rms = Math.sqrt(rms / samples.length);
      let energy = 0;
      for (let index = 1; index < spectrum.length; index += 1) energy += spectrum[index];
      const spectralLevel = spectrum.length > 1 ? energy / ((spectrum.length - 1) * 255) : 0;
      const level = Math.min(1, rms * 4.8 + spectralLevel * 1.8);
      const target = Math.max(0, Math.min(.9, Math.pow(level, .72)));
      smoothed += (target - smoothed) * (target > smoothed ? .5 : .18);
      setMouthOpen(smoothed);
      lipSyncFrameRef.current = requestAnimationFrame(update);
    };
    lipSyncFrameRef.current = requestAnimationFrame(update);
  }
  async function speak(text: string, replyTiming?: LocalTiming): Promise<boolean> {
    if (mutedRef.current) { cancelTiming(replyTiming); return false; }
    const speakId = ++speakIdRef.current;
    const abort = new AbortController();
    ttsAbortRef.current = abort;
    speakingRef.current = true;
    setSpeaking(true);
    const timeout = window.setTimeout(() => abort.abort(), TTS_TIMEOUT_MS);
    let objectUrl: string | null = null;
    const ttsTiming = startTiming("tts_request_to_audio_start");
    const downloadTiming = startTiming("tts_request_to_audio_ready");
    let playbackTiming: LocalTiming | undefined;
    try {
      const [ready] = await Promise.all([
        authFetch("/api/tts", { method: "POST", headers: { "Content-Type": "application/json" }, signal: abort.signal, body: JSON.stringify({ text, voiceId: voiceIdRef.current, language: speechLanguageRef.current }) }).then(async (response) => {
          const blob = response.ok ? await withTimeout(response.blob(), TTS_TIMEOUT_MS, null) : null;
          if (blob?.size && speakId === speakIdRef.current) {
            finishTiming(downloadTiming, { serverTiming: response.headers.get("server-timing") ?? "unavailable" });
            playbackTiming = startTiming("audio_ready_to_playback");
          }
          return { response, blob };
        }),
        withTimeout(unlockAudio(), AUDIO_UNLOCK_MS, undefined),
      ]);
      const { response, blob } = ready;
      if (speakId !== speakIdRef.current) return false;
      if (!response.ok) {
        const error = await response.json().catch(() => null) as { error?: string; code?: string } | null;
        throw new Error(error?.code ?? error?.error ?? "TTS failed");
      }
      if (!blob || blob.size === 0) throw new Error("TTS failed");
      const audio = audioRef.current ?? new Audio();
      audioRef.current?.pause();
      if (audioRef.current?.src) audioRef.current.removeAttribute("src");
      objectUrl = URL.createObjectURL(blob);
      audio.src = objectUrl;
      audio.setAttribute("playsinline", "true");
      audio.muted = false;
      audio.defaultMuted = false;
      audio.volume = 1;
      audio.onended = () => {
        if (speakId === speakIdRef.current) { speakingRef.current = false; setSpeaking(false); }
        stopLipSync();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
      audio.onerror = () => {
        if (speakId === speakIdRef.current) { speakingRef.current = false; setSpeaking(false); }
        stopLipSync();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
      audioRef.current = audio;
      const started = await withTimeout(audio.play().then(() => true), PLAYBACK_START_MS, false);
      if (speakId !== speakIdRef.current) return false;
      if (!started) {
        stopLipSync();
        throw new Error("TTS playback did not start");
      }
      finishTiming(ttsTiming); finishTiming(replyTiming); finishTiming(playbackTiming);
      // start after play() so first frame doesn't see paused and bail
      startLipSync(audio);
      await new Promise<void>((resolve) => window.setTimeout(resolve, AUDIO_SYNC_SETTLE_MS));
      return speakId === speakIdRef.current;
    } catch (error) {
      if (speakId === speakIdRef.current) {
        speakingRef.current = false;
        setSpeaking(false);
        if ((error as { name?: string }).name !== "AbortError") {
          resetReaction();
          console.error("TTS unavailable", error);
        }
      }
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      return false;
    } finally {
      cancelTiming(ttsTiming); cancelTiming(replyTiming); cancelTiming(downloadTiming); cancelTiming(playbackTiming);
      window.clearTimeout(timeout);
      if (ttsAbortRef.current === abort) ttsAbortRef.current = null;
    }
  }
  function handleChatQuotaReached(
    tier: TierKey,
    nextQuota?: AccountChatQuota,
    unsentText?: string,
    restoreDraft = false,
    removeUserMessageId?: string,
  ) {
    if (nextQuota) {
      setAccount((prev) => (prev ? { ...prev, chatQuota: nextQuota } : prev));
    } else {
      setAccount((prev) =>
        prev
          ? { ...prev, chatQuota: { ...prev.chatQuota, allowed: false, remaining: 0 } }
          : prev,
      );
    }
    setErrorNotice(null);
    resetReaction();
    const vivianReply = vivianQuotaExceededReply(tier);
    setMessages((current) => [
      ...(removeUserMessageId ? current.filter((item) => item.id !== removeUserMessageId) : current),
      historyMessage("vivian", vivianReply),
    ]);
    if (restoreDraft && unsentText) {
      setMessage(unsentText);
    }
    setLimitModalOpen(true);
    void playReaction(vivianReply, unsentText ?? "", false);
  }
  async function sendMessage(overrideText?: string, options: { image?: string } = {}) {
    const text = (overrideText ?? message).trim();
    let imageToSend = options.image ?? attachedImage;
    const fileToSend = attachedFile;
    if (cameraActiveRef.current) {
      const liveFrame = captureCurrentFrame();
      if (liveFrame) {
        imageToSend = liveFrame;
      }
    }
    if (sendingRef.current || resettingRef.current || !history.ready) return;
    if (!text && !imageToSend && !fileToSend) return;
    if (text && await handleExpressionCommand(text)) {
      setMessage("");
      setAttachedImage(null);
      setAttachedFile(null);
      markActivity();
      return;
    }
    const currentAccount = accountRef.current;
    if (currentAccount && currentAccount.tier !== "sorachan" && isQuotaDepleted(currentAccount.chatQuota)) {
      handleChatQuotaReached(currentAccount.tier, currentAccount.chatQuota, text, overrideText === undefined);
      return;
    }
    if (speakingRef.current) stopSpeech();
    userInterruptedRef.current = false;
    markActivity();
    interactedRef.current = true;
    const displayText = text || (imageToSend ? "[ส่งรูป]" : fileToSend ? `[แนบไฟล์ ${fileToSend.name}]` : "");
    const userMessage = historyMessage("me", displayText);
    const nextMessages = [...messagesRef.current, userMessage];
    setMessages(nextMessages);
    setMessage("");
    setAttachedImage(null);
    setAttachedFile(null);
    setSending(true);
    sendingRef.current = true;
    const sceneGeneration = sceneLibrary.getGeneration();
    const replyMessageId = crypto.randomUUID();
    const requestConversationId = activeConversationRef.current;
    const firstTokenTiming = startTiming("send_to_first_token");
    const replyTiming = startTiming("send_to_reply");
    const shouldStreamAudio = !mutedRef.current;
    const turnId = crypto.randomUUID();
    stopKinetic();
    setKineticReplyId(replyMessageId);
    const chatAbort = new AbortController();
    chatStreamAbortRef.current = chatAbort;
    let streamWatchdog: number | undefined;
    const armWatchdog = (ms: number) => {
      if (streamWatchdog !== undefined) window.clearTimeout(streamWatchdog);
      streamWatchdog = window.setTimeout(() => chatAbort.abort(), ms);
    };
    armWatchdog(CHAT_CLIENT_TIMEOUT_MS);

    let streamer: AudioStreamingManager | null = null;
    if (shouldStreamAudio) {
      void unlockAudio();
      streamer = getAudioStreamer();
      streamer.startTurn(turnId, audioContextRef.current as unknown as AudioContextLike | null);
      ttsSync.startTurn(turnId);
      ttsTracker.reset();
      ttsTracker.setLanguage(speechLanguageRef.current);
      startKineticLoop(streamer);
    }

    type ChatPayload = {
      scene?: SceneDecision;
      text?: string;
      error?: string;
      code?: string;
      requiredTier?: TierKey;
      quota?: AccountChatQuota;
      chatQuota?: AccountChatQuota;
      memories?: Memory[];
      companion?: CompanionState;
    };
    let resolveReply!: (value: { data: ChatPayload; ok: boolean }) => void;
    let rejectReply!: (reason: unknown) => void;
    let replySettled = false;
    const replyPromise = new Promise<{ data: ChatPayload; ok: boolean }>((resolve, reject) => {
      resolveReply = (value) => { if (!replySettled) { replySettled = true; resolve(value); } };
      rejectReply = (reason) => { if (!replySettled) { replySettled = true; reject(reason); } };
    });

    try {
      const response = await authFetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
        signal: chatAbort.signal,
        body: JSON.stringify({
          mode: "chat",
          conversationId: requestConversationId,
          conversationCreate: !history.isCloudConversation(requestConversationId),
          conversationTitle: conversations.find((item) => item.id === requestConversationId)?.title ?? (text.slice(0, 42) || "Daily Talk"),
          userMessageId: userMessage.id,
          assistantMessageId: replyMessageId,
          messages: nextMessages.map((item, index) => ({
            role: item.from === "me" ? "user" : "assistant",
            content: index === nextMessages.length - 1 && fileToSend
              ? `${item.text}\n\n[ไฟล์แนบ: ${fileToSend.name}]\n${fileToSend.text}`.trim()
              : item.text,
          })),
          image: imageToSend ?? undefined,
          character: selectedModel,
          language: speechLanguageRef.current,
          streamAudio: shouldStreamAudio,
          voiceId: voiceIdRef.current,
          turnId,
          userProfile: typeof userProfileRef !== "undefined" ? userProfileRef.current : undefined,
        }),
      });
      const streamPromise = readChatResponse<ChatPayload>(
        response,
        (provider, timing) => {
          const elapsed = performance.now() - (firstTokenTiming?.start ?? performance.now());
          finishTiming(firstTokenTiming, {
            provider, ...(timing ?? {}),
            ...(timing ? { transportAndClientMs: Math.max(0, elapsed - timing.preparationMs - timing.providerMs) } : {}),
          });
        },
        (event) => {
          const eventType = event.event;
          if (eventType === "reply") {
            armWatchdog(TTS_TIMEOUT_MS);
            resolveReply({
              data: event.data as ChatPayload,
              ok: Number(event.status) >= 200 && Number(event.status) < 300,
            });
            return;
          }
          if (!streamer || mutedRef.current) return;
          if (eventType === "audio_chunk") {
            armWatchdog(TTS_TIMEOUT_MS);
            if (audioContextRef.current) {
              streamer.setContext(audioContextRef.current as unknown as AudioContextLike);
            }
            streamer.enqueueChunk({
              turnId: String(event.turnId ?? ""),
              seq: Number(event.seq ?? 0),
              audio: String(event.audio ?? ""),
              sampleRate: typeof event.sampleRate === "number" ? event.sampleRate : undefined,
            });
          } else if (eventType === "audio_alignment") {
            const alignment = parseAlignmentEvent(event);
            if (alignment && streamer.acceptsTurn(alignment.turnId)) ttsSync.addWords(turnId, ttsTracker.ingest(alignment));
          } else if (eventType === "audio_alignment_end") {
            const eventTurnId = String(event.turnId ?? "");
            if (typeof event.sentence === "number" && streamer.acceptsTurn(eventTurnId)) {
              ttsSync.addWords(turnId, ttsTracker.markSentenceEnd(event.sentence));
            }
          } else if (eventType === "audio_reset") {
            streamer.resetAttempt(String(event.turnId ?? ""));
            ttsTracker.reset();
            ttsSync.resetAttempt(turnId);
          } else if (eventType === "audio_turn_end") {
            if (streamWatchdog !== undefined) { window.clearTimeout(streamWatchdog); streamWatchdog = undefined; }
            const eventTurnId = String(event.turnId ?? "");
            if (streamer.acceptsTurn(eventTurnId)) ttsSync.addWords(turnId, ttsTracker.flushAll());
            streamer.markTurnComplete(eventTurnId);
            ttsSync.end(turnId);
          } else if (eventType === "audio_error") {
            if (streamWatchdog !== undefined) { window.clearTimeout(streamWatchdog); streamWatchdog = undefined; }
            streamer.markTurnError(String(event.turnId ?? ""), String(event.error ?? "Audio streaming failed"));
          }
        },
      ).then((res) => {
        if (streamWatchdog !== undefined) { window.clearTimeout(streamWatchdog); streamWatchdog = undefined; }
        resolveReply(res);
        return res;
      }).catch((err) => {
        if (streamWatchdog !== undefined) { window.clearTimeout(streamWatchdog); streamWatchdog = undefined; }
        rejectReply(err);
        if (streamer && !streamer.hasStartedPlayback()) {
          streamer.markTurnError(turnId, err instanceof Error ? err.message : "Audio stream aborted");
        }
        throw err;
      });
      void streamPromise.catch(() => {});

      const { data, ok } = await replyPromise;
      finishTiming(replyTiming);
      if (!ok && data?.code === "QUOTA_EXCEEDED") {
        if (streamWatchdog !== undefined) { window.clearTimeout(streamWatchdog); streamWatchdog = undefined; }
        if (chatStreamAbortRef.current === chatAbort) chatStreamAbortRef.current = null;
        streamer?.interrupt();
        cancelTiming(firstTokenTiming);
        const serverQuota = data.quota ?? data.chatQuota;
        const effectiveTier = serverQuota?.tier ?? accountRef.current?.tier ?? "free";
        handleChatQuotaReached(effectiveTier, serverQuota, text, overrideText === undefined, userMessage.id);
        return;
      }
      if (!ok || !data?.text) throw new Error(data?.code ?? data?.error ?? "Chat request failed");
      const updatedQuota = data.chatQuota ?? data.quota;
      if (updatedQuota) {
        setAccount((prev) => (prev ? { ...prev, chatQuota: updatedQuota } : prev));
      } else if (!accountRef.current) {
        void refreshAccount();
      }
      sceneLibrary.applyChatScene(data.scene, sceneGeneration);
      const reply = data.text;
      setErrorNotice(null);

      // wait for tts playback to start so bubble and voice arrive together
      if (!mutedRef.current) {
        if (streamer) {
          const replyToAudioTiming = startTiming("reply_to_audio_start");
          const playbackResult = await withTimeout(
            streamer.waitForPlaybackStart(),
            TTS_TIMEOUT_MS,
            { started: false, interrupted: false },
          );
          if (chatAbort.signal.aborted || playbackResult.interrupted) {
            cancelTiming(replyToAudioTiming);
            return;
          }
          if (playbackResult.started || streamer.hasStartedPlayback()) {
            finishTiming(replyToAudioTiming);
          } else {
            cancelTiming(replyToAudioTiming);
            streamer.interrupt();
            await speak(reply, startTiming("reply_to_audio_start"));
          }
        } else {
          await speak(reply, startTiming("reply_to_audio_start"));
        }
      }

      if (chatAbort.signal.aborted && userInterruptedRef.current) return;
      setMessages((current) => [...current, historyMessage("vivian", reply, replyMessageId)]);
      const nextCompanion = normalizeCompanion(data.companion);
      if (nextCompanion) setCompanion(nextCompanion);
      if (data.memories?.length) setMemories(data.memories.filter((item: Memory) => typeof item.id === "number"));
      setSending(false);
      sendingRef.current = false;
      void playReaction(reply, text, false);
      void loadMemory();
    } catch (error) {
      if (chatAbort.signal.aborted && userInterruptedRef.current) {
        return;
      }
      streamer?.interrupt();
      if (error instanceof Error && error.message === "QUOTA_EXCEEDED") {
        handleChatQuotaReached(accountRef.current?.tier ?? "free", undefined, text, overrideText === undefined, userMessage.id);
        return;
      }
      console.error("Vivian response unavailable", error);
      resetReaction();
      const message = error instanceof Error && error.message.includes("RATE_LIMITED") ? "ใจเย็นน รัวแชตเกินไปแล้ว พักแป๊บค่อยพิมพ์ใหม่นะ"
        : error instanceof Error && error.message === "SEARCH_UNAVAILABLE" ? "ตอนนี้ค้นเน็ตให้ไม่ได้แฮะ แอปแอบงอแงนิดนึง"
        : error instanceof Error && error.message === "CHAT_NOT_CONFIGURED" ? "ห้องแชตยังไม่พร้อมคุยเลย เดี๋ยวรอก่อนนะ"
        : "เน็ตหลุดเฉย ช็อตฟีลสุด... รอแป๊บนะ เดี๋ยวกลับมา";
      setErrorNotice(message);
      setMessages((current) => [...current, historyMessage("vivian", t(message))]);
    } finally {
      if (streamWatchdog !== undefined) window.clearTimeout(streamWatchdog);
      if (chatStreamAbortRef.current === chatAbort) chatStreamAbortRef.current = null;
      cancelTiming(firstTokenTiming); cancelTiming(replyTiming);
      setSending(false);
      sendingRef.current = false;
    }
  }
  async function handleExpressionCommand(text: string) {
    const match = text.match(/^\/(?:expression|exp)(?:\s+(.+))?$/i);
    if (!match) return false;
    const argument = match[1]?.trim() ?? "";
    const is3D = avatarModeRef.current === "3d";
    const expressions = is3D ? avatar3d.activeExpressionsList : (activeModel?.expressions ?? []);
    if (argument.toLowerCase() === "list") {
      setMessages((current) => [...current, historyMessage("me", text), historyMessage("vivian", t("นี่ มีสีหน้าให้เลือกแค่นี้แหละ: {v0} อยากได้อันไหนก็จิ้มเอาเลย", { v0: expressions.join(", ") }))]);
      return true;
    }
    if (!argument || argument.toLowerCase() === "default" || argument.toLowerCase() === "reset") {
      if (is3D) avatar3d.clearSavedExpressions();
      else clearSavedExpressions();
      setMessages((current) => [...current, historyMessage("me", text), historyMessage("vivian", t("กลับมาหน้าปกติละนะ"))]);
      return true;
    }
    const expression = expressions.find((item) => item.trim().toLowerCase() === argument.toLowerCase());
    if (!expression) {
      setMessages((current) => [...current, historyMessage("me", text), historyMessage("vivian", t("ไม่มีสีหน้าชื่อนั้นอะ ลองพิมพ์ /expression list เช็กดูก่อนสิ"))]);
      return true;
    }
    try {
      if (is3D) {
        if (!avatar3d.hasAvatar()) throw new Error("3D model is not ready");
        const selected = avatar3d.activeExpressionsModelId === avatar3d.activeModel?.id ? avatar3d.activeExpressions : [];
        if (!selected.includes(expression)) avatar3d.saveExpressionSelection([...selected, expression]);
      } else {
        if (!modelRef.current) throw new Error("Live2D model is not ready");
        const selected = activeExpressionModelRef.current === activeModel?.id ? activeExpressionsRef.current : [];
        if (!selected.includes(expression)) saveExpressionSelection([...selected, expression]);
      }
      setMessages((current) => [...current, historyMessage("me", text), historyMessage("vivian", t("โอเค จำหน้า {v0} ไว้ให้ละนะ", { v0: expression.trim() }))]);
    } catch (error) {
      console.warn("Manual avatar expression unavailable", error);
      resetReaction();
      setMessages((current) => [...current, historyMessage("me", text), historyMessage("vivian", t("ยังเปลี่ยนหน้าไม่ได้อะ โมเดลยังไม่มาเลย"))]);
    }
    return true;
  }
  async function playReaction(reply: string, userText: string, idle = false) {
    const { mood, moodIntensity: intensity } = companionRef.current;
    const emotion = detectLive2DEmotion({ reply, userText, mood, intensity, idle });
    if (avatarModeRef.current === "3d") {
      if (!avatar3d.hasAvatar()) return;
      try {
        const result = avatar3d.playEmotionReaction(emotion, intensity);
        if (result.expression) setActiveExpression(result.expression);
      } catch (error) {
        resetReaction();
        console.warn("3D reaction unavailable; keeping neutral state", error);
      }
      return;
    }
    const model = modelRef.current;
    if (!model) return;
    const supportedExpressions = activeModel?.expressions ?? [];
    const expression = resolveLive2DExpression(emotion, supportedExpressions);
    try {
      if (expression) {
        const expressionStacks = activeModel ? aiExpressionStacksRef.current.get(activeModel.id) : undefined;
        const stackedName = expressionStacks?.get(expression);
        if (expressionStacks?.has(SAVED_EXPRESSION_STACK_NAME) && !stackedName) {
          await model.expression(SAVED_EXPRESSION_STACK_NAME);
        } else {
          const applied = await model.expression(stackedName ?? expression);
          if (applied) setActiveExpression(expression);
        }
      }
      else if (!supportedExpressions.length) resetReaction();
      const definitions = model.internalModel?.motionManager?.definitions ?? {};
      const groups = Object.keys(definitions).filter((name) => Array.isArray(definitions[name]) && definitions[name].length);
      const motionName = resolveLive2DMotion(emotion, groups);
      if (motionName) await model.motion(motionName, 0, intensity >= 70 ? 3 : 2);
    } catch (error) {
      resetReaction();
      console.warn("Live2D reaction unavailable; keeping neutral state", error);
    }
  }
  async function startRecording() {
    if (resettingRef.current || recordingRef.current || recorderRef.current) return;
    const generation = memoryGenerationRef.current;
    if (speakingRef.current) stopSpeech();
    markActivity();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      // stop late-resolving stream if user released ptt during permission prompt
      if (generation !== memoryGenerationRef.current || !micEnabledRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const chunks: BlobPart[] = [];
      const preferredMimeTypes = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"];
      const mimeType = preferredMimeTypes.find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 128000 });
      recorder.ondataavailable = (event) => event.data.size && chunks.push(event.data);
      recorder.onstop = async () => {
        recordingRef.current = false;
        setRecording(false);
        stream.getTracks().forEach((track) => track.stop());
        if (voiceMonitorRef.current !== null) cancelAnimationFrame(voiceMonitorRef.current);
        voiceMonitorRef.current = null;
        voiceSourceRef.current?.disconnect();
        voiceSourceRef.current = null;
        voiceAnalyserRef.current = null;
        void voiceContextRef.current?.close().catch(() => {});
        voiceContextRef.current = null;
        const realtime = scribeRef.current;
        scribeRef.current = null;
        pcmCaptureRef.current?.stop();
        pcmCaptureRef.current = null;
        const resumeListening = () => {
          if (generation !== memoryGenerationRef.current || resettingRef.current || !micEnabledRef.current || recordingRef.current) return;
          if (speakingRef.current || sendingRef.current) {
            window.setTimeout(resumeListening, 250);
            return;
          }
          void startRecording();
        };
        if (generation !== memoryGenerationRef.current) { realtime?.stop(); clearUserKinetic(); recorderRef.current = null; streamRef.current = null; return; }
        const durationMs = Date.now() - recordingStartedAtRef.current;
        const actualMimeType = recorder.mimeType || mimeType || "audio/webm";
        const extension = actualMimeType.includes("mp4") ? "m4a" : "webm";
        if (durationMs < MIN_RECORDING_MS || !chunks.length || (voiceActivityRef.current && !voiceActivityRef.current.heardSpeech)) {
          realtime?.stop();
          clearUserKinetic();
          setSttPreview("ยังไม่ได้ยินเสียงชัด ๆ เลย พูดใกล้ไมค์อีกนิดน้า");
          window.setTimeout(() => setSttPreview(null), 2500);
          recorderRef.current = null;
          streamRef.current = null;
          window.setTimeout(resumeListening, 250);
          return;
        }
        if (realtime) {
          const realtimeText = await realtime.commit();
          realtime.stop();
          if (generation !== memoryGenerationRef.current) { clearUserKinetic(); return; }
          const fullUtterance = sttSync.committedText() || realtimeText?.trim() || "";
          if (fullUtterance) {
            userKinetic.set(sttSync.frame());
            void sendMessage(fullUtterance);
            sttClearTimerRef.current = window.setTimeout(clearUserKinetic, 4500);
            recorderRef.current = null;
            streamRef.current = null;
            window.setTimeout(resumeListening, 250);
            return;
          }
          clearUserKinetic();
        }
        const form = new FormData();
        form.append("file", new Blob(chunks, { type: actualMimeType }), `vivian-recording.${extension}`);
        const speechEnd = voiceActivityRef.current?.quietSince;
        const start = speechEnd === null || speechEnd === undefined ? performance.now() : Math.max(0, performance.now() - (Date.now() - speechEnd));
        const transcriptTiming = startTiming("speech_end_to_transcript", start);
        const endpointTiming = startTiming("speech_end_to_stt_request", start);
        const sttTiming = startTiming("stt_request_to_transcript");
        finishTiming(endpointTiming);
        try {
          form.append("language", speechLanguageRef.current);
          const response = await authFetch("/api/stt", { method: "POST", body: form, signal: abortAfter(STT_TIMEOUT_MS) });
          const data = await response.json() as { text?: string; error?: string };
          if (generation !== memoryGenerationRef.current) return;
          if (!response.ok) throw new Error(data.error ?? "STT failed");
          if (data.text?.trim()) {
            finishTiming(transcriptTiming);
            finishTiming(sttTiming, { serverTiming: response.headers.get("server-timing") ?? "unavailable" });
            clearUserKinetic();
            sttSync.setLanguage(speechLanguageRef.current);
            sttSync.commit(data.text);
            userKinetic.set(sttSync.frame());
            void sendMessage(data.text);
            sttClearTimerRef.current = window.setTimeout(clearUserKinetic, 5000);
          } else throw new Error("STT returned no speech");
        } catch (error) {
          console.warn("STT unavailable", error);
          setSttPreview("เมื่อกี้ฟังไม่ชัดเลยอะ ลองพูดใหม่อีกทีได้ป่ะ");
          window.setTimeout(() => setSttPreview(null), 3000);
        } finally {
          cancelTiming(transcriptTiming); cancelTiming(sttTiming);
          recorderRef.current = null;
          streamRef.current = null;
          window.setTimeout(resumeListening, 250);
        }
      };
      voiceActivityRef.current = null;
      recorder.start();
      recorderRef.current = recorder;
      streamRef.current = stream;
      recordingStartedAtRef.current = Date.now();
      recordingRef.current = true;
      setRecording(true);
      startRealtimeStt(stream, generation);
      const AudioContextClass = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioContextClass) {
        const voiceContext = new AudioContextClass();
        voiceContextRef.current = voiceContext;
        void voiceContext.resume().catch(() => {});
        const analyser = voiceContext.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = .75;
        voiceSourceRef.current = voiceContext.createMediaStreamSource(stream);
        voiceSourceRef.current.connect(analyser);
        voiceAnalyserRef.current = analyser;
        const samples = new Uint8Array(analyser.fftSize);
        const activity = createVoiceActivity();
        voiceActivityRef.current = activity;
        const monitor = () => {
          if (!recordingRef.current || recorderRef.current !== recorder) return;
          analyser.getByteTimeDomainData(samples);
          let sum = 0;
          for (const sample of samples) { const delta = sample - 128; sum += delta * delta; }
          const rms = Math.sqrt(sum / samples.length) / 128;
          micAmplitude.set(Math.min(1, rms * 7));
          if (updateVoiceActivity(activity, rms, Date.now())) { stopRecording(); return; }
          voiceMonitorRef.current = requestAnimationFrame(monitor);
        };
        voiceMonitorRef.current = requestAnimationFrame(monitor);
      }
    } catch {
      micAmplitude.set(0);
      micEnabledRef.current = false;
      setLiveMode(false);
      resetReaction();
      setMessages((current) => [...current, historyMessage("vivian", t("ยังไม่ได้กดอนุญาตให้ใช้ไมค์เลย เปิดสิทธิ์ให้ก่อนนะ"))]);
    }
  }
  function stopRecording() {
    micAmplitude.set(0);
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") {
      scribeRef.current?.stop();
      scribeRef.current = null;
      pcmCaptureRef.current?.stop();
      pcmCaptureRef.current = null;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      if (voiceMonitorRef.current !== null) cancelAnimationFrame(voiceMonitorRef.current);
      voiceMonitorRef.current = null;
      voiceSourceRef.current?.disconnect();
      voiceSourceRef.current = null;
      voiceAnalyserRef.current = null;
      void voiceContextRef.current?.close().catch(() => {});
      voiceContextRef.current = null;
      recordingRef.current = false;
      setRecording(false);
      return;
    }
    recorder.stop();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if (voiceMonitorRef.current !== null) cancelAnimationFrame(voiceMonitorRef.current);
    voiceMonitorRef.current = null;
    voiceSourceRef.current?.disconnect();
    voiceSourceRef.current = null;
    voiceAnalyserRef.current = null;
    void voiceContextRef.current?.close().catch(() => {});
    voiceContextRef.current = null;
    recordingRef.current = false;
    setRecording(false);
  }
  function toggleRecording() {
    if (micEnabledRef.current) {
      micEnabledRef.current = false;
      setLiveMode(false);
      stopRecording();
    } else {
      micEnabledRef.current = true;
      setLiveMode(true);
      void startRecording();
    }
  }

  function captureCurrentFrame(): string | null {
    const video = videoRef.current;
    if (!video) return null;
    const vw = video.videoWidth || 640;
    const vh = video.videoHeight || 480;
    if (!vw || !vh) return null;

    try {
      const canvas = document.createElement("canvas");
      const maxDim = 800;
      let width = vw;
      let height = vh;
      if (width > maxDim || height > maxDim) {
        if (width > height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(video, 0, 0, width, height);
      return canvas.toDataURL("image/jpeg", 0.75);
    } catch (err) {
      console.warn("captureCurrentFrame error", err);
      return null;
    }
  }

  useEffect(() => {
    const video = videoRef.current;
    if (cameraActive && video && videoStreamRef.current) {
      if (video.srcObject !== videoStreamRef.current) {
        video.srcObject = videoStreamRef.current;
      }
      video.muted = true;
      video.play().catch((err) => console.warn("Camera play failed", err));
    }
  }, [cameraActive]);

  async function startCamera(facing: "user" | "environment" = cameraFacing) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: facing },
        audio: false,
      });
      videoStreamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        video.muted = true;
        await video.play().catch((err) => console.warn("Initial camera play failed", err));
      }
      setCameraFacing(facing);
      setCameraActive(true);
      cameraActiveRef.current = true;
    } catch (err) {
      console.error("Camera access failed", err);
      setErrorNotice("เปิดกล้องไม่ได้แฮะ ลองกดอนุญาตใช้กล้องก่อนน้า");
    }
  }

  function stopCamera() {
    videoStreamRef.current?.getTracks().forEach((track) => track.stop());
    videoStreamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    cameraActiveRef.current = false;
  }

  async function toggleCamera() {
    if (cameraActive) {
      stopCamera();
    } else {
      await startCamera();
    }
  }

  async function switchCamera() {
    const nextFacing = cameraFacing === "user" ? "environment" : "user";
    videoStreamRef.current?.getTracks().forEach((track) => track.stop());
    videoStreamRef.current = null;
    await startCamera(nextFacing);
  }

  // Attachments stay in memory only: nothing is uploaded to Supabase or R2.
  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.type.startsWith("image/")) {
      const reader = new FileReader();
      reader.onload = () => {
        const rawData = reader.result as string;
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement("canvas");
          const maxDim = 800;
          let width = img.width;
          let height = img.height;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(img, 0, 0, width, height);
            setAttachedImage(canvas.toDataURL("image/jpeg", 0.75));
          } else {
            setAttachedImage(rawData);
          }
        };
        img.onerror = () => setAttachedImage(rawData);
        img.src = rawData;
      };
      reader.readAsDataURL(file);
      setAttachedFile(null);
      return;
    }
    const TEXT_EXT = /\.(txt|md|markdown|csv|json|jsonl|log|ya?ml|ts|tsx|js|jsx|py|html|css|scss|sql|env|ini|toml|xml|sh)$/i;
    const looksText = file.type.startsWith("text/") || TEXT_EXT.test(file.name) || file.type === "application/json";
    if (!looksText) {
      setErrorNotice("ไฟล์แบบนี้ยังอ่านไม่ได้น้า ตอนนี้รับรูปกับไฟล์ข้อความก่อน");
      return;
    }
    if (file.size > 512 * 1024) {
      setErrorNotice("ไฟล์ใหญ่ไปนิดนึง ขอไม่เกิน 512 KB นะ");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result ?? "");
      const text = raw.length > 20000 ? `${raw.slice(0, 20000)}\n…(ตัดไฟล์ที่เกิน 20,000 ตัวอักษร)` : raw;
      setAttachedFile({ name: file.name, size: file.size, text });
      setAttachedImage(null);
    };
    reader.onerror = () => setErrorNotice("อ่านไฟล์นี้ไม่สำเร็จ ลองไฟล์อื่นนะ");
    reader.readAsText(file);
  }

  async function saveMemory(memory: Memory) {
    const response = await authFetch("/api/memory", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: memory.id, memory: memoryDraft, category: memory.category, importance: memory.importance }) });
    if (!response.ok) return setErrorNotice("เซฟความจำตรงนี้ไม่ติดแฮะ ลองอีกทีนะ");
    const data = await response.json() as { memory?: Memory };
    if (data.memory) setMemories((current) => current.map((item) => item.id === memory.id ? data.memory! : item));
    setEditingMemoryId(null);
  }

  async function generateMemorySummary() {
    if (memorySummaryBusy !== "idle" || resettingRef.current) return;
    const generation = memoryGenerationRef.current;
    setMemorySummaryBusy("generating");
    setMemorySummaryNotice(null);
    try {
      const response = await authFetch("/api/memory/consolidate", { method: "POST" });
      const data = await response.json().catch(() => null) as { summary?: string; updated?: boolean; code?: string; error?: string } | null;
      if (generation !== memoryGenerationRef.current || resettingRef.current) return;
      if (response.status === 409 && data?.code === "SUMMARY_CHANGED") {
        setMemorySummaryNotice("ความจำเปลี่ยนระหว่างสรุป จึงไม่ได้บันทึกทับ");
        await loadMemory();
        return;
      }
      if (!response.ok || typeof data?.summary !== "string") {
        setMemorySummaryNotice("สรุปความจำตอนนี้ไม่ติดแฮะ ลองกดใหม่อีกทีนะ");
        return;
      }
      setMemorySummary(data.summary);
      setMemorySummaryDraft(data.summary);
      setEditingMemorySummary(false);
      setMemorySummaryNotice(data.updated === false
        ? (data.summary ? "ยังไม่มีข้อมูลใหม่พอ เลยเก็บสรุปเดิมไว้" : "ยังไม่มีข้อมูลพอให้สรุป")
        : "อัปเดตสรุปความจำให้แล้ว");
    } catch {
      if (generation === memoryGenerationRef.current) {
        setMemorySummaryNotice("สรุปความจำตอนนี้ไม่ติดแฮะ ลองกดใหม่อีกทีนะ");
      }
    } finally {
      if (generation === memoryGenerationRef.current) setMemorySummaryBusy("idle");
    }
  }

  async function saveMemorySummaryEdit() {
    if (memorySummaryBusy !== "idle" || resettingRef.current) return;
    const generation = memoryGenerationRef.current;
    setMemorySummaryBusy("saving");
    setMemorySummaryNotice(null);
    try {
      const response = await authFetch("/api/memory/consolidate", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ summary: memorySummaryDraft }),
      });
      const data = await response.json().catch(() => null) as { summary?: string } | null;
      if (generation !== memoryGenerationRef.current || resettingRef.current) return;
      if (!response.ok || typeof data?.summary !== "string") {
        setMemorySummaryNotice("เซฟสรุปความจำไม่ติดแฮะ ลองอีกทีนะ");
        return;
      }
      setMemorySummary(data.summary);
      setMemorySummaryDraft(data.summary);
      setEditingMemorySummary(false);
      setMemorySummaryNotice("เซฟสรุปความจำให้แล้ว");
    } catch {
      if (generation === memoryGenerationRef.current) {
        setMemorySummaryNotice("เซฟสรุปความจำไม่ติดแฮะ ลองอีกทีนะ");
      }
    } finally {
      if (generation === memoryGenerationRef.current) setMemorySummaryBusy("idle");
    }
  }

  async function resetVivian(): Promise<void> {
    if (sendingRef.current || resettingRef.current || !history.ready) return;
    setResetConfirming(false);
    resettingRef.current = true;
    memoryGenerationRef.current += 1;
    setResetting(true);
    setResetNotice(null);
    stopSpeech();
    micEnabledRef.current = false;
    setLiveMode(false);
    stopRecording();
    stopCamera();
    try {
      await history.pause();
      const response = await authFetch("/api/memory", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scope: "all" }) });
      if (!response.ok) throw new Error("Reset failed");
      const data = await response.json() as { ok?: boolean };
      if (data.ok !== true) throw new Error("Reset unconfirmed");
      // reset keeps custom instructions intact
      for (const key of [CONVERSATIONS_KEY, "vivian-active-conversation", "vivian-checkin-date", "vivian-streak"]) window.localStorage.removeItem(key);
      const id = crypto.randomUUID();
      window.localStorage.setItem("vivian-active-conversation", id);
      setActiveConversationId(id);
      history.clear();
      setMessages([]);
      setMemories([]);
      setMemorySummary("");
      setMemorySummaryDraft("");
      setEditingMemorySummary(false);
      setMemorySummaryNotice(null);
      setCompanion(defaultCompanionState());
      setStreak(0);
      setMessage("");
      setAttachedImage(null);
      setAttachedFile(null);
      setSttPreview(null);
      scribeRef.current?.stop();
      scribeRef.current = null;
      pcmCaptureRef.current?.stop();
      pcmCaptureRef.current = null;
      clearUserKinetic();
      setEditingMemoryId(null);
      setMemoryDraft("");
      setConversationSearch("");
      setErrorNotice(null);
      markActivity();
      interactedRef.current = false;
      setResetNotice("รีเซ็ตให้เรียบร้อย! มาเริ่มนับหนึ่งคุยกันใหม่เลย");
    } catch {
      setResetNotice("ยังล้างออกไม่หมดแฮะ แชตในเครื่องนี้ยังอยู่ ลองกดใหม่อีกทีน้า");
    } finally {
      resettingRef.current = false;
      setResetting(false);
      history.resume();
    }
  }

  function openPanel(next: Panel) {
    if ((next === "scenes" || next === "character") && (!isSettings || requestedPanel !== next)) {
      router.push(`/setting?panel=${next}`);
      return;
    }
    panelRef.current = next;
    sidebarOpenRef.current = true;
    if (next !== "conversations") setPreviewConversationId(null);
    setPanel(next);
    setSidebarOpen(true);
    if (next === "conversations") void history.refresh();
  }
  function openMenuHub() {
    panelRef.current = null;
    setPanel(null);
    sidebarOpenRef.current = true;
    setSidebarOpen(true);
  }
  function backToNavigation(event: ReactMouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    openMenuHub();
  }
  function closeMenu() {
    if (isSettings) { openMenuHub(); return; }
    panelRef.current = null;
    sidebarOpenRef.current = false;
    setPreviewConversationId(null);
    setPanel(null);
    setSidebarOpen(false);
  }
  function dismissRoutePanel() {
    closeMenu();
    const url = new URL(window.location.href);
    url.searchParams.delete("panel");
    window.history.replaceState(null, "", url);
  }
  function closeNavigation(event: ReactMouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    if (routePanelOpen) dismissRoutePanel();
    else closeMenu();
  }
  useEffect(() => { panelRef.current = panel; sidebarOpenRef.current = sidebarOpen; }, [panel, sidebarOpen]);
  useEffect(() => {
    if (callOnly) return;
    const next = PANELS.find((key) => key === requestedPanel);
    const initialPanel = next ?? (isSettings ? "settings" : null);
    if (!initialPanel) return;
    queueMicrotask(() => {
      setPanel(initialPanel);
      setSidebarOpen(true);
    });
  }, [callOnly, isSettings, requestedPanel]);
  useEffect(() => {
    if (!isSettings || panel !== "settings" || requestedSection !== "personality") return;
    const frame = window.requestAnimationFrame(() => personalityRef.current?.scrollIntoView({ block: "start" }));
    return () => window.cancelAnimationFrame(frame);
  }, [isSettings, panel, requestedSection]);
  useEffect(() => {
    // URL-backed panels already have a browser entry from their shortcut.
    if (isSettings || !sidebarOpen || !panel || panel === requestedPanel || !window.matchMedia("(max-width: 760px)").matches) return;
    window.history.pushState({ vivianMenu: true, panel }, "");
    const onHardwareBack = () => {
      if (panelRef.current) {
        panelRef.current = null;
        setPanel(null);
        setSidebarOpen(true);
      } else if (sidebarOpenRef.current) {
        sidebarOpenRef.current = false;
        setSidebarOpen(false);
      }
    };
    window.addEventListener("popstate", onHardwareBack);
    return () => window.removeEventListener("popstate", onHardwareBack);
  }, [isSettings, requestedPanel, sidebarOpen, panel]);
  function selectConversation(conversation: Conversation) {
    if (sending || resettingRef.current || !history.ready) return;
    stopSpeech();
    setErrorNotice(null);
    setActiveConversationId(conversation.id);
    window.localStorage.setItem("vivian-active-conversation", conversation.id);
    setMessages(conversation.messages);
    closeMenu();
  }
  function newConversation() {
    if (sending || resettingRef.current || !history.ready) return;
    stopSpeech();
    setPreviewConversationId(null);
    setErrorNotice(null);
    const id = crypto.randomUUID();
    setActiveConversationId(id);
    window.localStorage.setItem("vivian-active-conversation", id);
    setMessages([]);
    closeMenu();
  }
  async function deleteConversation(id: string) {
    if (sending || resettingRef.current) return;
    setErrorNotice(null);
    await history.pause();
    try {
      await deleteCloudHistory(id).catch(() => null);
      history.removeConversation(id);
    } finally {
      history.resume();
    }
    if (previewConversationId === id) setPreviewConversationId(null);
  }
  const navigation: Array<{ key: Panel; label: string; icon: IconName }> = [
    { key: "conversations", label: t("ประวัติแชต"), icon: "message" },
    { key: "memories", label: t("ความจำ"), icon: "memory" },
    { key: "character", label: t("ตัวละคร"), icon: "wardrobe" },
    { key: "scenes", label: t("ฉากหลัง"), icon: "scene" },
    { key: "voice", label: t("เสียงพูด"), icon: "sound" },
    { key: "status", label: t("สิทธิ์ & พื้นที่"), icon: "status" },
    { key: "settings", label: t("ตั้งค่า"), icon: "config" },
  ];
  const accountLabel = accountEmail === "dev preview (ไม่ต้องล็อกอิน)" ? t("dev preview (ไม่ต้องล็อกอิน)") : accountEmail;
  const currentLanguageLabel = speechLanguage === "global" ? t("ทุกภาษา") : t(LANGUAGE_OPTIONS.find((option) => option.code === speechLanguage)?.label ?? speechLanguage.toUpperCase());
  const panelDescriptions: Record<Panel, string> = {
    conversations: t("ดูประวัติการคุย ค้นหาแชตเก่า หรือเปิดแชตขึ้นมาคุยต่อ"),
    memories: t("ความสัมพันธ์ ความรู้สึก และสิ่งที่ Vivian จดจำเกี่ยวกับเธอ"),
    character: t("เลือกโมเดล Live2D / 3D สีหน้า และท่าทางของ Vivian"),
    scenes: t("เปลี่ยนบรรยากาศฉากหลังและจัดการฉากส่วนตัว"),
    voice: t("เสียงพูดของ Vivian ภาษาที่ใช้คุย และการฟังไมโครโฟน"),
    status: t("แพ็กเกจ โควตาข้อความ และพื้นที่คลาวด์ส่วนตัว"),
    settings: t("โปรไฟล์คู่คุย นิสัยส่วนตัว และข้อมูลบัญชีของเธอ"),
  };
  useEffect(() => {
    if (!sidebarOpen && !languageOpen && !infoOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (languageOpen) { setLanguageOpen(false); return; }
      if (infoOpen) { setInfoOpen(false); return; }
      if (onboardingOpen || requestModalOpen || limitModalOpen) return;
      if (characterStudio) {
        if (!drawerOpen && !callOpen) router.push("/setting");
        return;
      }
      if (sidebarOpen) closeMenu();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sidebarOpen, languageOpen, infoOpen, onboardingOpen, requestModalOpen, limitModalOpen, characterStudio, drawerOpen, callOpen, router]);
  function connectCall() {
    setCallArmed(false);
    void unlockAudio();
    if (!micEnabledRef.current) { micEnabledRef.current = true; setLiveMode(true); void startRecording(); }
  }
  function startCall(fromGesture: boolean) {
    if (!isSettings) closeMenu();
    closeComposer();
    setCallOpen(true);
    if (fromGesture) connectCall(); else setCallArmed(true);
  }
  function endCall() {
    setCallOpen(false);
    setCallArmed(false);
    stopSpeech();
    if (micEnabledRef.current) { micEnabledRef.current = false; setLiveMode(false); stopRecording(); }
    onCloseCall?.();
  }
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("call") !== "1") return;
    window.history.replaceState(null, "", window.location.pathname);
    queueMicrotask(() => startCall(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function closeComposer() {
    setAttachedImage(null);
    setAttachedFile(null);
    setMessage("");
  }

  const avatarLoading = avatarMode === "3d"
    ? avatar3d.isBusy
    : (startupModelPending || modelSwitchPending || modelStatus === "loading");
  const quickStageRef = useRef<HTMLElement>(null);
  const canTransformPreview = (!isSettings || characterStudio) && !avatarLoading && !callOpen && (
    avatarMode === "3d"
      ? Boolean(avatar3dCanvas) && avatar3d.modelStatus === "ready" && !avatar3d.graphicsLost
      : Boolean(live2dCanvas) && modelStatus === "ready" && !graphicsLost
  );
  function zoomPreviewModel(direction: -1 | 1) {
    if (!canTransformPreview) return;
    if (avatarMode === "3d") avatar3d.zoomModelTransform(direction);
    else zoomLive2DModel(direction);
  }
  function resetPreviewModel() {
    if (!canTransformPreview) return;
    if (avatarMode === "3d") avatar3d.resetModelTransform();
    else resetModelTransform();
  }

  useEffect(() => {
    if (callOnly && sessionReady && callOpen) onCallReady?.();
  }, [callOnly, sessionReady, callOpen, onCallReady]);

  const callOverlay = callOpen ? (
    <CallScreen name="Vivian" armed={callArmed} listening={liveMode} speaking={speaking} thinking={sending}
      speakerOn={!muted} onConnect={connectCall} onToggleMic={toggleRecording}
      onToggleSpeaker={() => setMuted((value) => { const next = !value; if (next) stopSpeech(); return next; })}
      onEnd={endCall} />
  ) : null;
  if (!sessionReady) return callOnly ? null : <LoadingPage label={t("กำลังตรวจสอบการเข้าสู่ระบบ…")} />;
  if (callOnly) return callOverlay;

  const preferenceDialog = !isSettings && sidebarOpen && !routePanelOpen && !characterStudio;
  const characterBlocked = drawerOpen || callOpen || languageOpen || infoOpen || onboardingOpen || requestModalOpen || limitModalOpen;
  const navInert = characterBlocked || preferenceDialog || characterStudio;
  const quickToolsAvailable = !isSettings && !sidebarOpen && !characterBlocked;

  return <main className={`companion-shell${callOpen ? " is-calling" : ""}${isSettings ? " is-settings-surface" : ""}${characterStudio ? " is-character-studio" : ""}`}>
    {(!isSettings || characterStudio) && <section ref={quickStageRef} className={`companion-stage ${roomMotion.companionStage} ${MODEL_CONFIG[selectedModel].background} ${!sending && !recording ? "is-idle" : ""}`} data-character-preview={characterStudio ? "" : undefined}
      data-companion-quick-preview={quickToolsAvailable ? "" : undefined}
      aria-label={characterStudio ? t("พรีวิวตัวละคร") : undefined}
      aria-labelledby={characterStudio ? undefined : "vivian-companion-heading"}
      aria-keyshortcuts={characterStudio || quickToolsAvailable ? "Shift+F10 ContextMenu" : undefined}
      tabIndex={characterStudio || quickToolsAvailable ? 0 : undefined}
      inert={drawerOpen || callOpen || (characterStudio && characterBlocked)}>
      <SceneBackground key={accountId} source={sceneLibrary.scenes.find((scene) => scene.id === activeCustomSceneId)?.imageUrl ?? BACKGROUNDS[selectedPreset]} preview={sceneLibrary.scenes.find((scene) => scene.id === activeCustomSceneId)?.thumbnailUrl} timing={sceneLibrary.selectionTiming} />
      {avatarMode === "3d"
        ? <canvas key="avatar-3d" className="live2d-canvas" data-avatar-mode="3d" ref={setAvatar3DCanvas} />
        : <canvas key="avatar-live2d" className="live2d-canvas" data-avatar-mode="live2d" ref={setLive2DCanvas} />}
      {avatarLoading && <InlineLoading className="vivian-model-loading"
        label={avatarMode === "3d" ? t("กำลังโหลดโมเดล 3D…") : t("กำลังโหลดโมเดล Live2D…")}
      />}
      {characterStudio && !characterBlocked && <CharacterStudioPreview
        active
        canTransform={canTransformPreview}
        loading={avatarLoading}
        hasModel={avatarMode === "3d" ? Boolean(avatar3d.activeModel) : Boolean(activeModel)}
        tab={characterTab}
        onTabChange={setCharacterTab}
        onZoom={zoomPreviewModel}
        onReset={resetPreviewModel}
      />}
      {quickToolsAvailable && <CompanionQuickTools stageRef={quickStageRef} canTransform={canTransformPreview} loading={avatarLoading} onZoom={zoomPreviewModel} onReset={resetPreviewModel} />}
      {!characterStudio && <>
      <header className="companion-brand">
        <h1 id="vivian-companion-heading" className="sr-only">{t("Vivian Companion")}</h1>
        <SidebarButton className="companion-menu-button" open={drawerOpen} onClick={() => setDrawerOpen(true)} />
      </header>
      <div className="companion-top-actions">
        <button className={`companion-call${cameraActive ? " is-on" : ""}`} type="button" onClick={() => void toggleCamera()} aria-pressed={cameraActive} aria-label={cameraActive ? t("ปิดกล้อง") : t("เปิดกล้องให้ Vivian มองเห็น")}><Video size={22} aria-hidden="true" /></button>
        <button className="companion-call" type="button" onClick={() => startCall(true)} aria-label={t("โทรหา Vivian")}><Phone size={22} aria-hidden="true" /></button>
      </div>
      <div className="camera-pip" style={{ display: cameraActive ? "flex" : "none" }} aria-label={t("Live Camera Vision")}>
        <div className="camera-pip-header">
          <div className="live-badge">
            <span className="live-dot" aria-hidden="true" />
            <span>{cameraFacing === "environment" ? t("กล้องหลัง") : t("กล้องสด")}</span>
          </div>
          <div style={{ display: "flex", gap: 4 }}>
            <button type="button" onClick={switchCamera} aria-label={t("สลับกล้อง")} title={t("สลับกล้องหน้า/หลัง")}>
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 7H4m0 0l4-4M4 7l4 4M4 17h16m0 0-4 4m4-4-4-4"/>
              </svg>
            </button>
            <button type="button" onClick={stopCamera} aria-label={t("ปิดกล้อง")}>×</button>
          </div>
        </div>
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="camera-video-feed"
          style={{ transform: cameraFacing === "environment" ? "none" : "scaleX(-1)" }}
          onLoadedMetadata={(e) => {
            e.currentTarget.play().catch((err) => console.warn("Video play on metadata blocked", err));
          }}
        />
      </div>
      {errorNotice && <button className="error-notice" type="button" onClick={() => setErrorNotice(null)}>{t(errorNotice)} ×</button>}
      <div className="companion-conversation">
        <div className="speech-stack" role="region" aria-label={t("บทสนทนากับ Vivian")} tabIndex={lastVivianMessage || sttPreview || sending ? 0 : undefined}>
          <KineticText store={userKinetic} variant="user" label={t("เธอพูดว่า")} />
          {sttPreview && <div className="speech-preview"><small>{t("เธอพูดว่า")}</small>{t(sttPreview)}</div>}
          <output className={`vivian-speech ${sending && !speaking && !showKinetic ? "is-thinking" : ""}`} aria-live="polite">
            {showKinetic
              ? <><KineticText store={vivianKinetic} variant="vivian" /><span className="sr-only">{lastVivianMessage}</span></>
              : sending && !speaking
              ? <span className="speech-transition" key="thinking"><span>{t("Vivian กำลังนึกคำอยู่")}</span><span className="thinking-dots" aria-hidden="true"><i/><i/><i/></span></span>
              : !sending && lastVivianMessage
                ? <span className="speech-transition" key={lastVivianMessage}>{lastVivianMessage}</span>
                : null}
          </output>
        </div>

        {(attachedImage || attachedFile) && <div className="companion-attachments">
          {attachedImage && (
            <div className="attachment-preview" aria-label={t("รูปที่แนบมา")}>
              <img src={attachedImage} alt={t("ตัวอย่างรูปที่แนบ")} />
              <span>{t("แนบรูปเรียบร้อย")}</span>
              <button type="button" onClick={() => setAttachedImage(null)} aria-label={t("ลบรูป")}>×</button>
            </div>
          )}
          {attachedFile && (
            <div className="attachment-preview is-file" aria-label={t("ไฟล์ที่แนบมา")}>
              <span className="attachment-file-badge" aria-hidden="true">{t("ไฟล์")}</span>
              <span>{attachedFile.name} · {Math.max(1, Math.round(attachedFile.size / 1024))} {t("KB")}</span>
              <button type="button" onClick={() => setAttachedFile(null)} aria-label={t("ลบไฟล์")}>×</button>
            </div>
          )}
        </div>}
        <div className="orb-dock">
          <form className="composer-pill is-open" onSubmit={(event) => { event.preventDefault(); void sendMessage(); }}>
            <button className="circle-control" type="button" onClick={() => fileInputRef.current?.click()} aria-label={t("แนบรูปหรือไฟล์")}><Plus size={22} aria-hidden="true"/></button>
            <input
              value={message}
              enterKeyHint="send"
              onChange={(event) => setMessage(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  void sendMessage();
                }
              }}
              placeholder={recording ? t("กำลังฟังอยู่... พูดจบแล้วส่งเลย") : liveMode ? t("Live Mode เปิดอยู่... แตะไมค์เพื่อปิด") : cameraActive ? t("เปิดกล้องอยู่... พิมพ์คุยได้เลย") : t("ส่งข้อความถึง Vivian")}
              aria-label={t("ข้อความถึง Vivian")}
              title={t("Ctrl + Enter เพื่อส่ง")}
            />
            <button className={`circle-control${liveMode || recording ? " is-recording" : ""}`} type="button" onClick={toggleRecording} aria-pressed={liveMode} aria-label={liveMode ? t("ปิด Live Mode (หยุดฟังต่อเนื่อง)") : t("เปิด Live Mode (พูดจบส่งเลย)")}><Icon name={liveMode || recording ? "micOff" : "mic"} size={20}/></button>
            <button className="send-text" type="submit" hidden={!message.trim() && !attachedImage && !attachedFile} disabled={sending || !history.ready || (!message.trim() && !attachedImage && !attachedFile)} aria-label={t("ส่งข้อความ")} title={t("ส่ง (Ctrl + Enter)")}><ArrowUp size={20} strokeWidth={2.4} aria-hidden="true"/></button>
          </form>
          <input ref={fileInputRef} type="file" style={{ display: "none" }} onChange={handleFileUpload} tabIndex={-1} />
        </div>
      </div>
      </>}
    </section>}
    {characterStudio && <CharacterStudioInspector
      tab={characterTab}
      avatarMode={avatarMode}
      onTabChange={setCharacterTab}
      onModeChange={switchAvatarMode}
      onCall={() => startCall(true)}
      blocked={characterBlocked}
      importing={avatarMode === "3d" ? avatar3d.modelImporting : modelImporting}
      progress={avatarMode === "3d" ? avatar3d.displayedImportPercent : displayedImportPercent}
    >
      {avatarMode === "live2d" ? <>
        {characterTab === "outfit" && <>
          {modelCarouselItems.length > 0 ? <CharacterModelChoices
            label={t("โมเดล Live2D")}
            disabled={modelImporting}
            index={modelCarouselIndex}
            items={modelCarouselItems}
            onSelect={(index) => {
              const entry = modelCarouselEntries[index];
              if (entry && entry.model.id !== activeModelId) {
                setPendingModelId(entry.model.id);
                void chooseModel(entry.model.id);
              }
            }}
          /> : <div className="character-preview character-preview-empty"><strong>{t("ยังไม่มีโมเดลเลย")}</strong><small>{t("อัปโหลดโมเดล Live2D มาใส่ก่อนนะ")}</small></div>}
          {activeModel && <p className="floating-note model-carousel-status" role="status"><span className={`load-dot ${live2dBusy ? "is-loading" : modelStatus === "ready" ? "is-ready" : "is-error"}`} aria-hidden="true" />{live2dBusy ? t("กำลังโหลด Live2D…") : modelStatus === "ready" ? t("Live2D พร้อมแล้ว — {v0} สีหน้า · {v1} ท่าทาง", { v0: activeModel.expressions.length, v1: activeModel.motions.length }) : t("ยังไม่ได้โหลดโมเดล")}</p>}
          {activeModel && <div className="model-select-label"><span>{t("ความชัดของภาพโมเดล")}</span><TahoeSelect ariaLabel={t("ความชัดของภาพโมเดล")} value={textureQuality} options={[{ value: "auto", label: t("อัตโนมัติ · พอดีกับเครื่องนี้") }, { value: "original", label: t("คมชัดสุด (ไฟล์ต้นฉบับ)") }]} onChange={(next) => { setModelNotice(null); setTextureQuality(next); }} /></div>}
          {activeModel && <button type="button" className="floating-option" disabled={modelStatus === "loading" || graphicsLost || modelImporting} onClick={() => { void (async () => { setModelNotice(null); if (modelPaused) { setTextureQuality("auto"); await chooseModel(activeModel.id); } setModelPaused(false); setModelReload((value) => value + 1); })(); }}>{t("โหลดโมเดลอีกรอบ")}</button>}
          {activeModel && <button type="button" className="floating-option" disabled={modelStatus !== "ready"} onClick={resetModelTransform}>{t("รีเซ็ตตำแหน่งกับขนาด")}</button>}
          {textureSummary && <p className="floating-note">{t("แสดงผล {v0}px (ต้นฉบับ {v1}px)", {v0: textureSummary.render.toLocaleString(APP_LOCALE_TAGS[locale]), v1: textureSummary.source.toLocaleString(APP_LOCALE_TAGS[locale])})} {t("(ไฟล์ต้นฉบับยังอยู่ครบนะ)")}</p>}
          <AnimatedFileUpload
            key={`model-upload-${modelUploadKey}`}
            accept=".zip"
            className="vivian-upload"
            disabled={modelImporting || !modelsReady}
            maxSize={512 * 1024 * 1024}
            multiple={false}
            onFilesSelected={(files) => {
              const zip = files[0];
              if (!zip) return;
              void importModels([zip]).finally(() => setModelUploadKey((value) => value + 1));
            }}
            progress={modelImporting && modelImportProgress ? {...modelImportProgress, label: t(modelImportProgress.label)} : null}
          />
          <div className="model-import-actions">
            <button className="floating-option" type="button" disabled={modelImporting || !modelsReady} onClick={() => modelFolderRef.current?.click()}>{t("หรือเลือกเป็นโฟลเดอร์โมเดลแทนก็ได้")}</button>
          </div>
          <input ref={modelFolderRef} hidden type="file" multiple {...{ webkitdirectory: "", directory: "" }} onChange={(event) => { const input = event.currentTarget; const files = Array.from(input.files ?? []); void importModels(files).finally(() => { input.value = ""; }); }} />
          {(() => {
            const canUseCloudModels = account
              ? account.capabilities.canUseCloudModels
              : isCloudLibraryAllowed(cloudLibrary);
            const isFreeTier = account ? account.tier === "free" : cloudLibrary?.cloudAllowed === false;
            const isSelectedTier = account ? account.tier === "selected" : cloudLibrary?.tier === "selected";
            const isSorachanTier = account ? account.tier === "sorachan" : cloudLibrary?.tier === "sorachan";
            const isCloudModelPackage = Boolean(
              activePackage && isCloudLibraryAllowed(cloudLibrary) && cloudLibrary?.models.some((model) => model.id === activePackage.id),
            );
            const personalUsedBytes = cloudLibrary?.personalUsage?.used ?? account?.storage.usedBytes ?? 0;
            const personalLimitBytes = cloudLibrary?.personalUsage?.limit ?? account?.storage.limitBytes ?? 512 * 1024 * 1024;
            return <>
              <p className="floating-note">
                {isFreeTier
                  ? t("ลงโมเดลจาก ZIP หรือโฟลเดอร์ไว้เล่นบนเครื่องนี้ได้ปกติเลยนะ (ขอไฟล์โมเดลครบ ๆ ขนาดไม่เกิน 512 MB)")
                  : canUseCloudModels && cloudLibrary
                    ? t("โมเดลที่ลงใหม่จะเซฟขึ้นคลาวด์ส่วนตัวให้เลย แล้วเก็บสำเนาไว้ในเครื่องด้วย (ขนาดไม่เกิน 512 MB)")
                    : t("ตอนนี้เซฟโมเดลไว้ในเครื่องก่อนนะ เผื่อคลาวด์ยังไม่พร้อม (ขนาดไม่เกิน 512 MB)")}
              </p>
              {isFreeTier && (
                <div className="tier-gate-notice" role="note">
                  <p>{t(CLOUD_TIER_REQUIRED_MESSAGE)}</p>
                  <button type="button" className="floating-option model-import-primary" onClick={() => setRequestModalOpen(true)}>
                    {t("ขออัปเป็น Selected")}
                  </button>
                </div>
              )}
              {isSelectedTier && canUseCloudModels && (
                <p className="floating-note">
                  {t("Personal Cloud R2:")} {formatPersonalMb(personalUsedBytes)} / {Math.round(personalLimitBytes / (1024 * 1024))} {t("MB")}
                </p>
              )}
              {isSorachanTier && isCloudLibraryAllowed(cloudLibrary) && cloudLibrary?.usage && (
                <p className="floating-note">
                  {t("โมเดล + ฉากที่ใช้ไป:")} {((cloudLibrary.usage.live2d.used + cloudLibrary.usage.other.used) / 1e9).toFixed(2)} {t("/ 8 GB (เผื่อพื้นที่ว่างไว้ 2 GB กันเต็ม รวมไฟล์ที่กำลังอัปโหลดด้วยนะ)")}
                </p>
              )}
              {activePackage && canUseCloudModels && isCloudLibraryAllowed(cloudLibrary) && !isCloudModelPackage && (
                <button className="floating-option" type="button" disabled={modelImporting} onClick={() => { void saveActiveModelToCloud(); }}>
                  {t("เซฟโมเดลนี้ขึ้นคลาวด์")}
                </button>
              )}
              {activePackage && (
                <button className="floating-option model-remove" type="button" disabled={modelImporting} onClick={() => { void removeActiveModel(); }}>
                  {isCloudModelPackage ? t("ลบโมเดลนี้ออกจากคลาวด์และเครื่องนี้") : t("ลบโมเดลนี้ออกจากเครื่อง")}
                </button>
              )}
            </>;
          })()}
        </>}
        {characterTab === "expression" && <>
          <button type="button" className="floating-option" disabled={modelStatus !== "ready" || !activeExpressions.length} onClick={clearSavedExpressions}>{t("รีเซ็ตสีหน้าที่เซฟไว้")}</button>
          <p className="floating-note">{t("จิ้มเลือกสีหน้าไว้ได้หลายอันเลยนะ รอบหน้าพอเปิดโมเดลนี้ Vivian จะจำหน้านี้ไว้ให้")}</p>
          <div className="expression-grid">{activeModel?.expressions.map((expression, index) => <button type="button" key={`${expression}:${index}`} disabled={modelStatus !== "ready"} aria-pressed={activeExpressionsModelId === activeModel.id && activeExpressions.includes(expression)} onClick={() => toggleSavedExpression(expression)}>{expression.trim()}</button>)}</div>
          {!activeModel?.expressions.length && <p className="floating-note">{activeModel ? t("โมเดลนี้ไม่มีสีหน้าให้เลือกเลยแฮะ") : t("ลองลงโมเดลในแท็บ โมเดล ก่อนนะ เดี๋ยวสีหน้าจะขึ้นมาให้เลือก")}</p>}
        </>}
        {characterTab === "pose" && <>
          <button type="button" className="floating-option" disabled={modelStatus !== "ready"} onClick={() => { resetReaction(); void selectMotion(null); }}>{t("กลับมาท่ายืนปกติ")}</button>
          {!!activeModel?.poses?.length && <><p className="floating-note">{t("ท่าโพส")}</p><div className="expression-grid">{activeModel.poses.map((pose) => <button type="button" key={pose} disabled={modelStatus !== "ready"} aria-pressed={activeExpressionsModelId === activeModel.id && activeExpressions.includes(pose)} onClick={() => toggleSavedExpression(pose)}>{pose}</button>)}</div></>}
          {[...new Set(activeModel?.motions.map((motion) => motion.group) ?? [])].map((group) => <div className="model-motion-group" key={group}><p className="floating-note">{group || t("ท่าทั่วไป")}</p><div className="expression-grid">{activeModel?.motions.filter((motion) => motion.group === group).map((motion) => <button type="button" key={motion.index} disabled={modelStatus !== "ready"} aria-pressed={activeMotion === `${group}:${motion.index}`} onClick={() => { if (activeMotion === `${group}:${motion.index}`) { resetReaction(); void selectMotion(null); } else void selectMotion(motion); }}>{motion.name}</button>)}</div></div>)}
          {!activeModel?.motions.length && !activeModel?.poses?.length && <p className="floating-note">{activeModel ? t("โมเดลนี้ไม่มีท่าขยับให้กดเล่นเลยอะ") : t("ลองลงโมเดลในแท็บ โมเดล ก่อนนะ เดี๋ยวท่าทางจะขึ้นมาให้เลือก")}</p>}
        </>}
        {modelNotice && <p className="model-notice" role="alert">{t(modelNotice)}</p>}
      </> : <>
        {characterTab === "outfit" && <>
          {avatar3d.carouselItems.length > 0 ? <CharacterModelChoices
            label={t("โมเดล 3D VRM และ FBX")}
            disabled={avatar3d.modelImporting}
            index={avatar3d.carouselIndex}
            items={avatar3d.carouselItems}
            onSelect={(index) => {
              const entry = avatar3d.carouselEntries[index];
              if (entry && entry.model.id !== avatar3d.activeModelId) {
                avatar3d.setPendingModelId(entry.model.id);
                void avatar3d.chooseModel(entry.model.id);
              }
            }}
          /> : <div className="character-preview character-preview-empty"><strong>{t("ยังไม่มีโมเดล 3D เลย")}</strong><small>{t("อัปโหลดไฟล์ .vrm, .fbx หรือ .zip มาใส่ก่อนนะ")}</small></div>}
          {avatar3d.activeModel && <p className="floating-note model-carousel-status" role="status"><span className={`load-dot ${avatar3d.isBusy ? "is-loading" : avatar3d.modelStatus === "ready" ? "is-ready" : "is-error"}`} aria-hidden="true" />{avatar3d.isBusy ? t("กำลังโหลดโมเดล 3D…") : avatar3d.modelStatus === "ready" ? t("3D {v0} พร้อมแล้ว — {v1} สีหน้า · {v2} ท่าทาง", { v0: (avatar3d.activeModel.format ?? "vrm").toUpperCase(), v1: avatar3d.activeExpressionsList.length, v2: avatar3d.activeMotionsList.length }) : t("ยังไม่ได้โหลดโมเดล")}</p>}
          <div className="model-select-label"><span>{t("โหมดแสง 3D")}</span><TahoeSelect ariaLabel={t("โหมดแสง 3D")} value={avatar3d.lightingMode} options={[{ value: "anime", label: t("สไตล์อนิเมะ · แสงนุ่มสีสด (VRM / MToon)") }, { value: "realistic", label: t("สมจริง (PBR) · แสงเงา + สะท้อน") }]} onChange={(next) => { avatar3d.setLightingMode(next as LightingMode); }} /></div>
          {avatar3d.activeModel && <div className="model-select-label"><span>{t("ความชัดของภาพโมเดล")}</span><TahoeSelect ariaLabel={t("ความชัดของภาพโมเดล 3D")} value={avatar3d.textureQuality} options={[{ value: "auto", label: t("อัตโนมัติ · พอดีกับเครื่องนี้") }, { value: "original", label: t("คมชัดสุด (ความละเอียดเต็ม)") }]} onChange={(next) => { avatar3d.setModelNotice(null); avatar3d.setTextureQuality(next); }} /></div>}
          {avatar3d.activeModel && <button type="button" className="floating-option" disabled={avatar3d.modelStatus === "loading" || avatar3d.graphicsLost || avatar3d.modelImporting} onClick={() => { void avatar3d.reloadActiveModel(); }}>{t("โหลดโมเดลอีกรอบ")}</button>}
          {avatar3d.activeModel && <button type="button" className="floating-option" disabled={avatar3d.modelStatus !== "ready"} onClick={avatar3d.resetModelTransform}>{t("รีเซ็ตตำแหน่งกับขนาด")}</button>}
          <AnimatedFileUpload
            key={`model-3d-upload-${avatar3d.modelUploadKey}`}
            accept=".vrm,.vrma,.fbx,.zip"
            className="vivian-upload"
            disabled={avatar3d.modelImporting || !avatar3d.modelsReady}
            maxSize={512 * 1024 * 1024}
            multiple={false}
            onFilesSelected={(files) => {
              const selected = files[0];
              if (!selected) return;
              void avatar3d.importModels([selected]).finally(() => avatar3d.setModelUploadKey((value) => value + 1));
            }}
            progress={avatar3d.modelImporting ? avatar3d.modelImportProgress : null}
          />
          <div className="model-import-actions">
            <button className="floating-option" type="button" disabled={avatar3d.modelImporting || !avatar3d.modelsReady} onClick={() => modelFolder3dRef.current?.click()}>{t("หรือเลือกเป็นโฟลเดอร์โมเดล 3D แทนก็ได้")}</button>
          </div>
          <input ref={modelFolder3dRef} hidden type="file" multiple {...{ webkitdirectory: "", directory: "" }} onChange={(event) => { const input = event.currentTarget; const files = Array.from(input.files ?? []); void avatar3d.importModels(files).finally(() => { input.value = ""; }); }} />
          {(() => {
            const canUseCloudModels = account
              ? account.capabilities.canUseCloudModels
              : isCloudLibraryAllowed(cloudLibrary);
            const isFreeTier = account ? account.tier === "free" : cloudLibrary?.cloudAllowed === false;
            const isSelectedTier = account ? account.tier === "selected" : cloudLibrary?.tier === "selected";
            const isSorachanTier = account ? account.tier === "sorachan" : cloudLibrary?.tier === "sorachan";
            const isCloudModelPackage = Boolean(
              avatar3d.activePackage && isCloudLibraryAllowed(cloudLibrary) && cloudLibrary?.models.some((model) => model.id === avatar3d.activePackage!.id),
            );
            const personalUsedBytes = cloudLibrary?.personalUsage?.used ?? account?.storage.usedBytes ?? 0;
            const personalLimitBytes = cloudLibrary?.personalUsage?.limit ?? account?.storage.limitBytes ?? 512 * 1024 * 1024;
            return <>
              <p className="floating-note">
                {isFreeTier
                  ? t("ลงโมเดล 3D (.vrm / .fbx / .zip หรือโฟลเดอร์) ไว้เล่นบนเครื่องนี้ได้ปกติเลยนะ (ขนาดไม่เกิน 512 MB)")
                  : canUseCloudModels && cloudLibrary
                    ? t("โมเดล 3D ที่ลงใหม่จะเซฟขึ้นคลาวด์ส่วนตัวให้เลย แล้วเก็บสำเนาไว้ในเครื่องด้วย (ขนาดไม่เกิน 512 MB)")
                    : t("ตอนนี้เซฟโมเดล 3D ไว้ในเครื่องก่อนนะ รองรับ .vrm, .fbx, .zip หรือโฟลเดอร์ (ไม่เกิน 512 MB)")}
              </p>
              {isFreeTier && (
                <div className="tier-gate-notice" role="note">
                  <p>{t(CLOUD_TIER_REQUIRED_MESSAGE)}</p>
                  <button type="button" className="floating-option model-import-primary" onClick={() => setRequestModalOpen(true)}>
                    {t("ขออัปเป็น Selected")}
                  </button>
                </div>
              )}
              {isSelectedTier && canUseCloudModels && (
                <p className="floating-note">
                  {t("Personal Cloud R2:")} {formatPersonalMb(personalUsedBytes)} / {Math.round(personalLimitBytes / (1024 * 1024))} {t("MB")}
                </p>
              )}
              {isSorachanTier && isCloudLibraryAllowed(cloudLibrary) && cloudLibrary?.usage && (
                <p className="floating-note">
                  {t("โมเดล + ฉากที่ใช้ไป:")} {((cloudLibrary.usage.live2d.used + cloudLibrary.usage.other.used) / 1e9).toFixed(2)} {t("/ 8 GB (เผื่อพื้นที่ว่างไว้ 2 GB กันเต็ม รวมไฟล์ที่กำลังอัปโหลดด้วยนะ)")}
                </p>
              )}
              {avatar3d.activePackage && canUseCloudModels && isCloudLibraryAllowed(cloudLibrary) && !isCloudModelPackage && (
                <button className="floating-option" type="button" disabled={avatar3d.modelImporting} onClick={() => { void avatar3d.saveActiveModelToCloud(); }}>
                  {t("เซฟโมเดลนี้ขึ้นคลาวด์")}
                </button>
              )}
              {avatar3d.activePackage && (
                <button className="floating-option model-remove" type="button" disabled={avatar3d.modelImporting} onClick={() => { void avatar3d.removeActiveModel(); }}>
                  {isCloudModelPackage ? t("ลบโมเดลนี้ออกจากคลาวด์และเครื่องนี้") : t("ลบโมเดลนี้ออกจากเครื่อง")}
                </button>
              )}
            </>;
          })()}
        </>}
        {characterTab === "expression" && <>
          <button type="button" className="floating-option" disabled={avatar3d.modelStatus !== "ready" || !avatar3d.activeExpressions.length} onClick={avatar3d.clearSavedExpressions}>{t("รีเซ็ตสีหน้าที่เซฟไว้")}</button>
          <p className="floating-note">{t("จิ้มเลือกสีหน้าไว้ได้หลายอันเลยนะ รอบหน้าพอเปิดโมเดลนี้ Vivian จะจำหน้านี้ไว้ให้")}</p>
          <div className="expression-grid">{avatar3d.activeExpressionsList.map((expression, index) => <button type="button" key={`${expression}:${index}`} disabled={avatar3d.modelStatus !== "ready"} aria-pressed={avatar3d.activeExpressionsModelId === avatar3d.activeModel?.id && avatar3d.activeExpressions.includes(expression)} onClick={() => avatar3d.toggleSavedExpression(expression)}>{expression.trim()}</button>)}</div>
          {!avatar3d.activeExpressionsList.length && <p className="floating-note">{avatar3d.activeModel ? t("โมเดลนี้ไม่มีสีหน้า/Blendshape ให้เลือกเลยแฮะ") : t("ลองลงโมเดล 3D ในแท็บ โมเดล 3D ก่อนนะ เดี๋ยวสีหน้าจะขึ้นมาให้เลือก")}</p>}
        </>}
        {characterTab === "pose" && <>
          <button type="button" className="floating-option" disabled={avatar3d.modelStatus !== "ready"} onClick={() => { resetReaction(); void avatar3d.selectMotion(null); }}>{t("กลับมาท่ายืนปกติ")}</button>
          {!!avatar3d.activeModel?.poses?.length && <><p className="floating-note">{t("ท่าโพส")}</p><div className="expression-grid">{avatar3d.activeModel.poses.map((pose) => <button type="button" key={pose} disabled={avatar3d.modelStatus !== "ready"} aria-pressed={avatar3d.activeExpressionsModelId === avatar3d.activeModel?.id && avatar3d.activeExpressions.includes(pose)} onClick={() => avatar3d.toggleSavedExpression(pose)}>{pose}</button>)}</div></>}
          {[...new Set(avatar3d.activeMotionsList.map((motion) => motion.group))].map((group) => <div className="model-motion-group" key={group}><p className="floating-note">{group || t("ท่าทั่วไป")}</p><div className="expression-grid">{avatar3d.activeMotionsList.filter((motion) => motion.group === group).map((motion) => <button type="button" key={motion.index} disabled={avatar3d.modelStatus !== "ready"} aria-pressed={avatar3d.activeMotion === `${group}:${motion.index}`} onClick={() => { if (avatar3d.activeMotion === `${group}:${motion.index}`) { resetReaction(); void avatar3d.selectMotion(null); } else void avatar3d.selectMotion(motion); }}>{motion.name}</button>)}</div></div>)}
          {!avatar3d.activeMotionsList.length && !avatar3d.activeModel?.poses?.length && <p className="floating-note">{avatar3d.activeModel ? t("โมเดลนี้ใช้ท่าขยับอัตโนมัติของระบบ (ถ้าอยากเพิ่มคลิป Mocap ใส่ไฟล์ .vrma หรือ .fbx คู่ใน ZIP/โฟลเดอร์ได้เลย)") : t("ลองลงโมเดล 3D ในแท็บ โมเดล 3D ก่อนนะ เดี๋ยวท่าทางจะขึ้นมาให้เลือก")}</p>}
        </>}
        {avatar3d.modelNotice && <p className="model-notice" role="alert">{avatar3d.modelNotice}</p>}
      </>}
    </CharacterStudioInspector>}
    <BottomTabs className="vs-tabs-overlay" inert={navInert} onReselect={routePanelOpen ? dismissRoutePanel : undefined} />
    <Sidebar open={drawerOpen} onClose={() => setDrawerOpen(false)} history={history} historyBusy={sending || resetting || callOpen} onNewChat={newDrawerChat} onOpenChat={openDrawerChat} />
    {callOverlay}
    {!characterStudio && <div className={`floating-overlay ${sidebarOpen ? "is-visible" : ""}${routePanelOpen ? " is-route-panel" : ""}`} aria-hidden={!sidebarOpen || callOpen || drawerOpen} inert={!sidebarOpen || callOpen || drawerOpen}>
      <button className="floating-scrim" type="button" tabIndex={sidebarOpen ? 0 : -1} onClick={routePanelOpen ? dismissRoutePanel : closeMenu} aria-label={t("ปิดเมนู")} />
      <div className={`floating-workspace menu-window${sidebarCollapsed ? " is-sidebar-collapsed" : ""} is-rounded-settings`}>
        <section className="floating-panel" role={isSettings ? undefined : routePanelOpen ? "region" : "dialog"} aria-modal={isSettings || routePanelOpen ? undefined : true} aria-label={panel ? navigation.find((item) => item.key === panel)?.label : t("การตั้งค่า Vivian")}>
          <aside className="tahoe-sidebar" aria-label={t("Vivian Preferences Navigation")}>
            <div className="tahoe-sidebar-top">
              <div className="tahoe-brand">
                <span className="tahoe-brand-mark" aria-hidden="true" />
                <div className="tahoe-brand-text">
                  <strong>Vivian</strong>
                  <small>{t("Preferences")}</small>
                </div>
              </div>
              <button
                type="button"
                className="tahoe-sidebar-collapse"
                onClick={() => setSidebarCollapsed(true)}
                aria-label={t("ย่อแถบเมนูด้านข้าง")}
                title={t("ย่อแถบเมนู")}
              >
                <PanelLeftClose size={16} strokeWidth={1.85} aria-hidden="true" />
              </button>
            </div>
            <div className="tahoe-sidebar-action">
              <button type="button" className="tahoe-new-chat-btn" onClick={newConversation}>
                <Plus size={16} strokeWidth={2} aria-hidden="true" />
                <span>{t("เริ่มแชตใหม่")}</span>
              </button>
            </div>
            <nav className="tahoe-sidebar-nav" aria-label={t("หมวดหมู่การตั้งค่า")}>
              <div className="tahoe-nav-group">
                <span className="tahoe-nav-group-label">{t("Companion")}</span>
                {navigation
                  .filter((item) => item.key !== "status" && item.key !== "settings")
                  .map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      className={`tahoe-nav-item${panel === item.key ? " is-selected" : ""}`}
                      aria-current={panel === item.key ? "page" : undefined}
                      onClick={() => openPanel(item.key)}
                    >
                      <TahoeNavIcon panel={item.key} size={17} />
                      <span>{item.label}</span>
                    </button>
                  ))}
              </div>
              <div className="tahoe-nav-group">
                <span className="tahoe-nav-group-label">{t("System")}</span>
                {navigation
                  .filter((item) => item.key === "status" || item.key === "settings")
                  .map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      className={`tahoe-nav-item${panel === item.key ? " is-selected" : ""}`}
                      aria-current={panel === item.key ? "page" : undefined}
                      onClick={() => openPanel(item.key)}
                    >
                      <TahoeNavIcon panel={item.key} size={17} />
                      <span>{item.label}</span>
                    </button>
                  ))}
              </div>
            </nav>
            <div className="tahoe-sidebar-footer">
              <button
                type="button"
                className="tahoe-account-chip"
                onClick={() => openPanel("settings")}
                aria-label={t("เปิดการตั้งค่าบัญชี")}
              >
                <span className="tahoe-account-avatar" aria-hidden="true">
                  {(userProfile.displayName?.trim() || accountEmail || "V").charAt(0).toUpperCase()}
                </span>
                <span className="tahoe-account-meta">
                  <strong>{userProfile.displayName?.trim() || t("บัญชีของเธอ")}</strong>
                  <small>{accountLabel || t("กำลังตรวจสอบบัญชี…")}</small>
                </span>
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            </div>
          </aside>
          <div className="tahoe-main">
          <div className="floating-panel-head">
            {isSettings && panel !== "character" && (
              <Link href="/more" className="settings-route-back" aria-label={t("กลับไปหน้า More")}><ArrowLeft size={22} aria-hidden="true" /></Link>
            )}
            {isSettings && <SidebarButton className="settings-menu-button" open={drawerOpen} onClick={() => setDrawerOpen(true)} />}
            {!isSettings && panel && <button className="settings-back" type="button" onClick={backToNavigation} aria-label={t("กลับไปหน้าเมนู")}><ArrowLeft size={22} aria-hidden="true" /></button>}
            <button
              type="button"
              className="tahoe-sidebar-expand"
              onClick={() => setSidebarCollapsed(false)}
              aria-label={t("แสดงแถบเมนูด้านข้าง")}
              title={t("แสดงแถบเมนู")}
            >
              <PanelLeftOpen size={16} strokeWidth={1.85} aria-hidden="true" />
            </button>
            <div className="tahoe-head-title">
              <small>{panel ? `VIVIAN / ${navigation.find(item => item.key === panel)?.label}` : t("การตั้งค่า Vivian")}</small>
              <h2>{panel ? navigation.find((item) => item.key === panel)?.label : t("การตั้งค่า Vivian")}</h2>
              <p className="tahoe-head-subtitle">
                {panel ? panelDescriptions[panel] : t("จัดการประสบการณ์ ความทรงจำ เสียง และตัวตนของ Vivian")}
              </p>
            </div>
            {isSettings
              ? <button type="button" className="vs-round settings-call-button" onClick={() => startCall(true)} aria-label={t("โทรหา Vivian")}><Phone size={20} aria-hidden="true" /></button>
              : <button type="button" onClick={closeNavigation} aria-label={t("ปิดเมนู")}><Icon name="close" size={18}/></button>}
          </div>
          <div className="floating-panel-body">
            <div className="tahoe-content-inner">
            {!panel && <>
              <div className="tahoe-desktop-overview">
                <TierMenuSummary
                  account={account}
                  accountEmail={accountEmail}
                  loading={accountLoading}
                  profileDisplayName={userProfile.displayName}
                  onOpenRequest={() => setRequestModalOpen(true)}
                  onOpenProfile={() => { closeMenu(); setOnboardingOpen(true); }}
                />
                <div className="tahoe-overview-grid">
                  {navigation.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      className="tahoe-overview-card"
                      onClick={() => openPanel(item.key)}
                    >
                      <span className="tahoe-overview-icon" aria-hidden="true">
                        <TahoeNavIcon panel={item.key} size={18} />
                      </span>
                      <span className="tahoe-overview-copy">
                        <strong>{item.label}</strong>
                        <small>{panelDescriptions[item.key]}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="tahoe-mobile-hub">
                <TierMenuSummary
                  account={account}
                  accountEmail={accountEmail}
                  loading={accountLoading}
                  profileDisplayName={userProfile.displayName}
                  onOpenRequest={() => setRequestModalOpen(true)}
                  onOpenProfile={() => { closeMenu(); setOnboardingOpen(true); }}
                />
                <button type="button" className="floating-new-chat" onClick={newConversation}><Plus size={17} strokeWidth={2} aria-hidden="true" /> {t("เริ่มแชตใหม่")}</button>
                <div className="floating-menu-list">{navigation.map((item) => <button key={item.key} type="button" className="floating-nav-item" onClick={() => openPanel(item.key)}><TahoeNavIcon panel={item.key} size={18} /><span>{item.label}</span><span className="nav-chevron" aria-hidden="true"><ChevronRight size={16} /></span></button>)}</div>
              </div>
            </>}
            {panel === "conversations" && (() => {
              const preview = conversations.find((item) => item.id === previewConversationId);
              const avatar = avatarMode === "3d"
                ? (avatar3d.activePreviewUrl ?? modelPreviews[activeModelId ?? ""] ?? Object.values(modelPreviews)[0])
                : (modelPreviews[activeModelId ?? ""] ?? Object.values(modelPreviews)[0]);
              const timeLabel = (updatedAt: number) => {
                const days = Math.floor((Date.now() - updatedAt) / 86_400_000);
                return days <= 0 ? t("วันนี้") : days === 1 ? t("เมื่อวาน") : new Intl.DateTimeFormat(APP_LOCALE_TAGS[locale], { month: "short", day: "numeric" }).format(updatedAt);
              };
              const filtered = conversations.filter((item) => item.title.toLowerCase().includes(conversationSearch.toLowerCase()) || item.messages.some((entry) => entry.text.toLowerCase().includes(conversationSearch.toLowerCase()))).sort((a, b) => b.updatedAt - a.updatedAt);
              if (preview) {
                return <>
                  <button type="button" className="preview-back" onClick={() => setPreviewConversationId(null)} aria-label={t("กลับไปดูแชตทั้งหมด")}><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6"/></svg> {t("แชตทั้งหมด")}</button>
                  <div className="conversation-preview">
                    <div className="preview-head">
                      {avatar ? <img src={avatar} alt="" className="preview-avatar" /> : <span className="conversation-avatar">V</span>}
                      <div className="preview-title"><strong>{preview.title}</strong><small>{t("Vivian · ออนไลน์ตลอด")}</small></div>
                    </div>
                    <div className="preview-messages chat-history">
                      {preview.messages.slice(-30).map((message, index) => {
                        const isUser = message.from === "me";
                        const text = isUser ? message.text : displayAssistantText(message.text);
                        if (!isUser && !text.trim()) return null;
                        return <div className={`chat-message ${message.from}`} key={message.id ?? index}><small>{isUser ? t("เธอ") : "Vivian"}</small><p>{text}</p></div>;
                      })}
                    </div>
                    <div className="preview-actions">
                      <button type="button" className="ghost-btn primary" onClick={() => selectConversation(preview)}>{t("เปิดแชตนี้")}</button>
                      <button type="button" className="ghost-btn danger" onClick={() => void deleteConversation(preview.id)}>{t("ลบแชต")}</button>
                    </div>
                  </div>
                </>;
              }
              return <>
                <label className="floating-search"><Icon name="search" size={17}/><input value={conversationSearch} onChange={(event) => setConversationSearch(event.target.value)} placeholder={t("ค้นหาแชตเก่า...")} /></label>
                {filtered.length ? <div className="conversation-list">{filtered.map((conversation) => {
                  const last = conversation.messages.at(-1);
                  const snippet = (last && (last.from === "vivian" ? displayAssistantText(last.text) : last.text)) || t("ทักมาเม้าท์กับ Vivian ได้นะ");
                  const isActive = conversation.id === activeConversationId;
                  return <div key={conversation.id} className={`conversation-row${isActive ? " is-selected" : ""}`} role="group" aria-label={conversation.title}>
                    <button type="button" className="conversation-open" aria-label={t("ดูแชต {v0}", { v0: conversation.title })} onClick={() => setPreviewConversationId(conversation.id)}>
                      {avatar ? <img src={avatar} alt="" className="conversation-avatar" /> : <span className="conversation-avatar">V</span>}
                      <span className="conversation-meta"><strong>{conversation.title}</strong><small>{snippet}</small></span>
                      <time>{timeLabel(conversation.updatedAt)}</time>
                    </button>
                    {isActive && <span className="conversation-live" aria-label={t("Currently open")}>{t("LIVE")}</span>}
                    <button type="button" className="conversation-delete" aria-label={t("ลบแชต {name}", {name: conversation.title})} onClick={() => void deleteConversation(conversation.id)}>
                      <svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>
                    </button>
                  </div>;
                })}</div> : <p className="floating-empty">{conversations.length ? t("หาแชตที่ตรงกับคำนี้ไม่เจอแฮะ") : t("ยังไม่มีแชตเก่าเลย — มาเริ่มคุยกับ Vivian กัน")}</p>}
                <p role="status" className="history-status">{!history.ready ? t("กำลังโหลดแชตเก่า…") : (history.notice && t(history.notice)) || t("ซิงก์แชตไว้บนคลาวด์แล้ว")}</p>
              </>;
            })()}
            {panel === "memories" && <>
              <div className="bond-panel"><p><strong>{t("มาหาทุกวัน")}</strong> {streak} {t("วันติดละนะ")}</p><p><strong>{t("ฟีลตอนนี้")}</strong>{t(moodLabel(companion.mood))}</p>{[[t("ความเอ็นดู"), companion.affinity], [t("ความไว้ใจ"), companion.trust], [t("ความสนิท"), companion.familiarity]].map(([label, value]) => <div key={String(label)}><span>{label}</span><i><b style={{ width: `${value}%` }}/></i><em>{value}</em></div>)}</div>
              <section className="memory-summary-card" aria-label={t("สรุปความจำ")}>
                <div className="memory-summary-head">
                  <strong>{t("สรุปความจำ")}</strong>
                  <div className="memory-summary-actions">
                    <button
                      type="button"
                      className="memory-summary-btn is-primary"
                      disabled={memorySummaryBusy !== "idle"}
                      onClick={() => void generateMemorySummary()}
                    >
                      {memorySummaryBusy === "generating" ? t("กำลังสรุป…") : memorySummary ? t("สรุปใหม่") : t("สรุปความจำ")}
                    </button>
                    {!editingMemorySummary && (
                      <button
                        type="button"
                        className="memory-summary-btn"
                        disabled={memorySummaryBusy !== "idle"}
                        onClick={() => {
                          setMemorySummaryDraft(memorySummary);
                          setEditingMemorySummary(true);
                          setMemorySummaryNotice(null);
                        }}
                      >
                        {t("แก้")}
                      </button>
                    )}
                  </div>
                </div>
                {editingMemorySummary ? (
                  <div className="memory-edit">
                    <textarea
                      value={memorySummaryDraft}
                      maxLength={2000}
                      rows={4}
                      placeholder={t("เขียนสรุปความจำเกี่ยวกับตัวเธอให้ Vivian จำไว้ได้เลย")}
                      onChange={(event) => setMemorySummaryDraft(event.target.value)}
                    />
                    <div>
                      <button type="button" disabled={memorySummaryBusy !== "idle"} onClick={() => void saveMemorySummaryEdit()}>
                        {memorySummaryBusy === "saving" ? t("กำลังเซฟ…") : t("เซฟ")}
                      </button>
                      <button type="button" disabled={memorySummaryBusy !== "idle"} onClick={() => setEditingMemorySummary(false)}>
                        {t("ยกเลิก")}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className={memorySummary ? "memory-summary-text" : "memory-summary-empty"}>
                    {memorySummary || t("ยังไม่มีสรุปความจำ กดปุ่ม \"สรุปความจำ\" ให้ Vivian รวบรวมเรื่องที่จำไว้ได้เลย")}
                  </p>
                )}
                {memorySummaryNotice && <p className="memory-summary-notice" role="status">{t(memorySummaryNotice)}</p>}
              </section>
              <div className="memory-list">{memories.length ? memories.map((memory) => <article key={memory.id}><Icon name="memory" size={18}/>{editingMemoryId === memory.id ? <div className="memory-edit"><textarea value={memoryDraft} maxLength={500} onChange={(event) => setMemoryDraft(event.target.value)}/><div><button type="button" onClick={() => void saveMemory(memory)}>{t("เซฟ")}</button><button type="button" onClick={() => setEditingMemoryId(null)}>{t("ยกเลิก")}</button></div></div> : <><p><strong>{memory.category}</strong>{memory.memory}</p><button type="button" className="memory-edit-button" onClick={() => { setEditingMemoryId(memory.id); setMemoryDraft(memory.memory); }}>{t("แก้")}</button></>}</article>) : <p className="floating-empty">{t("ตอนนี้ยังไม่มีเรื่องที่ Vivian จดไว้เลย คุยกันไปเรื่อย ๆ เดี๋ยวก็จำได้เอง")}</p>}</div>
            </>}
            {panel === "scenes" && <><SceneManager library={sceneLibrary} cloudAllowed={account ? account.capabilities.canUseCloudScenes : true} onRequestSelected={() => setRequestModalOpen(true)}/><p className="floating-note">{t("ฉากเริ่มต้น")}</p><div className="scene-grid">{(Object.keys(BACKGROUNDS) as Array<keyof typeof BACKGROUNDS>).map((scene) => <button key={scene} type="button"  className={!activeCustomSceneId && selectedPreset === scene ? "is-selected" : ""} onClick={() => selectPresetScene(scene)}><span style={{ backgroundImage: `url(${BACKGROUNDS[scene]})` }}/><strong>{t("Christmas")} {scene === "day" ? t("กลางวัน") : t("กลางคืน")}</strong></button>)}</div></>}
            {panel === "voice" && (() => {
              const isSorachanVoice = account ? account.tier === "sorachan" : cloudLibrary?.tier === "sorachan";
              return <>
                <TahoeSection title={t("เสียงและการสนทนา")} description={t("ควบคุมการออกเสียงของ Vivian และไมโครโฟน")}>
                  <TahoeSettingRow
                    icon={muted ? <VolumeX size={17} strokeWidth={1.85} /> : <Volume2 size={17} strokeWidth={1.85} />}
                    title={t("เสียง Vivian")}
                    description={muted ? t("ปิดเสียงพูดชั่วคราว (ยังอ่านข้อความได้ปกติ)") : t("เปิดเสียงพูดของ Vivian ตามปกติ")}
                    descriptionBelow
                    control={
                      <TahoeToggle
                        checked={!muted}
                        label={t("เปิด/ปิดเสียง Vivian")}
                        onChange={() => { setMuted((value) => { const next = !value; if (next) stopSpeech(); return next; }); }}
                      />
                    }
                  />
                  <TahoeSettingRow
                    icon={<Globe size={17} strokeWidth={1.85} />}
                    title={t("ภาษาที่พูด")}
                    description={t("ใช้ภาษาเดียวกันทั้งตอนฟังเสียงและตอนตอบกลับ")}
                    descriptionBelow
                    onClick={() => setLanguageOpen(true)}
                    control={<><span className="tahoe-value-pill">{currentLanguageLabel}</span><ChevronRight size={16} /></>}
                  />
                  <TahoeSettingRow
                    icon={<Mic size={17} strokeWidth={1.85} />}
                    title={t("ไมโครโฟน")}
                    description={liveMode || recording ? t("กำลังเปิด Live Mode ฟังเสียงต่อเนื่อง…") : t("กดเพื่อเปิด Live Mode พูดคุยด้วยเสียง")}
                    descriptionBelow
                    onClick={toggleRecording}
                    control={<span className="tahoe-value-pill">{liveMode || recording ? t("Live อยู่") : t("กดเพื่อพูด")}</span>}
                  />
                </TahoeSection>
                {isSorachanVoice && <>
                  <div className="custom-instructions voice-id-preferences">
                    <strong>{t("11Labs Voice ID")}</strong>
                    <p>{t("Voice ID ที่ใช้อยู่ตอนนี้ (ใช้ร่วมกันทุกเครื่อง):")} <code className="voice-id-code">{voiceId || t("ค่าเริ่มต้น")}</code></p>
                    <div className="voice-id-row">
                      <input
                        type="text"
                        className="voice-id-input"
                        value={voiceIdInput}
                        placeholder={t("วาง 11Labs Voice ID ตรงนี้...")}
                        onChange={(e) => setVoiceIdInput(e.target.value)}
                      />
                      <button
                        type="button"
                        className="floating-option model-import-primary voice-id-save"
                        onClick={() => saveVoiceId(voiceIdInput)}
                      >
                        {t("เซฟ")}
                      </button>
                    </div>
                  </div>
                  <p className="floating-note" role="status">{(voiceNotice && t(voiceNotice)) || t("เซฟแล้ว (ใช้ร่วมกันทุกเครื่อง)")}</p>
                  {voiceNotice.includes("ไม่ขึ้น") || voiceNotice.includes("ไม่ติด") ? (
                    <button type="button" className="floating-option" onClick={() => { if (voiceNotice.includes("โหลด")) void refreshVoicePreferences(); else saveVoiceId(voiceIdInput); }}>{t("ลองใหม่อีกที")}</button>
                  ) : null}
                </>}
              </>;
            })()}
            {panel === "status" && <StorageSettings openOnMount account={account} onRequestSelected={() => setRequestModalOpen(true)} />}
              {panel === "settings" && <>
                <VivianThemeSetting />
                <TahoeSection title={t("ทั่วไป")}>
                  <TahoeSettingRow
                    icon={<Globe size={17} strokeWidth={1.85} />}
                    title={t("ภาษาแอป")}
                    description={t("เปลี่ยนภาษาเมนู ไม่กระทบภาษาที่ Vivian ใช้ตอบ")}
                    descriptionBelow
                    control={<div data-app-language=""><TahoeSelect ariaLabel={t("ภาษาแอป")} value={locale} options={APP_LOCALES.map((value) => ({ value, label: APP_LOCALE_NAMES[value] }))} onChange={setLocale} /></div>}
                  />
                  <TahoeSettingRow
                    icon={<Globe size={17} strokeWidth={1.85} />}
                    title={t("ภาษาที่คุยกัน")}
                    description={t("ใช้ภาษาเดียวกันทั้งตอนฟังเสียงกับตอนตอบ")}
                    descriptionBelow
                    onClick={() => setLanguageOpen(true)}
                    control={<><span className="tahoe-value-pill">{currentLanguageLabel}</span><ChevronRight size={16} /></>}
                  />
                  <StorageSettings account={account} onRequestSelected={() => setRequestModalOpen(true)} />
                  <TahoeSettingRow
                    icon={<Info size={17} strokeWidth={1.85} />}
                    title={t("เกี่ยวกับ Vivian")}
                    onClick={() => setInfoOpen(true)}
                    control={<ChevronRight size={16} />}
                  />
                </TahoeSection>
                <TierSettingsCard account={account} accountEmail={accountEmail} accountId={accountId} loading={accountLoading} onOpenRequest={() => setRequestModalOpen(true)} />
                <UserProfileSettingsCard
                  profile={userProfile}
                  saving={savingUserProfile}
                  notice={userProfileNotice}
                  onOpenModal={() => setOnboardingOpen(true)}
                />
                {account?.tier === "sorachan" && account?.capabilities?.isAdmin && (
                  <SorachanAdminPanel onAccountChanged={() => { void refreshAccount(); }} />
                )}
                <div className="custom-instructions"><strong>{t("เริ่มใหม่กับ Vivian (รีเซ็ต)")}</strong><p>{t("ลบความจำ ฟีล ความสนิท และประวัติแชตทั้งหมดออกให้โล่งเลย — แต่สไตล์คุยส่วนตัวที่เธอเซ็ตไว้ยังอยู่ครบนะ")}</p>{resetConfirming ? <div role="alertdialog" aria-label={t("ยืนยันรีเซ็ต Vivian")}><p>{t("ถ้ากดยืนยัน ความจำกับแชตทั้งหมดจะหายถาวรเลยนะ แต่น้องโมเดล การตั้งค่าเสียง แล้วก็บัญชียังอยู่ครบ")}</p><button type="button" className="floating-option" disabled={sending || resetting} onClick={() => { void resetVivian(); }}>{t("จัดเลย ล้างใหม่")}</button><button type="button" className="floating-option" onClick={() => setResetConfirming(false)}>{t("ยกเลิก")}</button></div> : <button type="button" className="floating-option" disabled={sending || resetting} onClick={() => setResetConfirming(true)}>{resetting ? t("กำลังล้างให้อยู่…") : t("รีเซ็ตความจำและเริ่มคุยใหม่")}</button>}{resetNotice && <p role="status">{t(resetNotice)}</p>}</div><div ref={personalityRef} id="vivian-personality" className="custom-instructions"><strong>{t("ปรับนิสัย & สไตล์การคุยของ Vivian")}</strong><p>{t("อยากให้ Vivian พูดจาแนวไหน ขี้อ้อนขึ้น ขี้แซวขึ้น หรือเม้าท์แบบไหน พิมพ์บอกตรงนี้ได้เลย น้องจะปรับตามใจเธอเป็นหลักเลยนะ (ส่วนกติกาพื้นฐานของระบบยังเหมือนเดิม)")}</p><textarea aria-label={t("ปรับนิสัยและสไตล์การคุยของ Vivian")} value={customInstructions} maxLength={2000} onChange={(event) => updateCustomInstructions(event.target.value)} placeholder={t("เช่น: อยากให้ Vivian คุยเป็นกันเอง ชอบแซวแบบน่ารัก เล่นมุกเก่ง ๆ ไม่ต้องคอยถามปิดท้ายทุกประโยค...")}/><div className="custom-instructions-actions"><button type="button" className="floating-option" disabled={savingCustomInstructions} onClick={() => { void saveCustomInstructions(); }}>{savingCustomInstructions ? t("กำลังเซฟ…") : t("เซฟเลย")}</button><button type="button" className="floating-option" disabled={savingCustomInstructions || !savedCustomInstructions} onClick={() => { void clearCustomInstructions(); }}>{t("ล้างที่ตั้งไว้")}</button><span role="status">{(customInstructionsNotice && t(customInstructionsNotice)) || (!customInstructionsSynced ? t("กำลังซิงก์…") : customInstructionsDirty ? t("ยังไม่ได้เซฟนะ") : t("ซิงก์ครบทุกเครื่องแล้ว"))}</span><span role="status">{customInstructions.length} / 2000</span></div>{customInstructionVersions.length > 1 && <div className="custom-instruction-versions"><span>{t("ที่เคยเซฟไว้ก่อนหน้า")}</span>{customInstructionVersions.slice(1, 4).map((v) => <button key={v.id} type="button" className="floating-option" disabled={savingCustomInstructions} onClick={() => restoreCustomInstructions(v.instructions)}>{t("ย้อนกลับไปใช้อันเมื่อ")} {new Date(v.created_at).toLocaleString(APP_LOCALE_TAGS[locale])}</button>)}</div>}</div>
              </>}
            {panel === "settings" && <div className="account-settings"><div><small>{t("ล็อกอินด้วยบัญชี")}</small><p>{accountLabel || t("กำลังเช็กบัญชีให้อยู่…")}</p></div><button type="button" onClick={async () => { const token = getAuthToken(); try { window.localStorage.removeItem("vivian_auth_token"); for (const key of [CONVERSATIONS_KEY, "vivian-active-conversation", "vivian-checkin-date", "vivian-streak", "vivian-user-profile-user", "vivian-custom-instructions-user"]) window.localStorage.removeItem(key); } catch { /* storage unavailable */ } if (token) { try { await fetch("https://vivianauth.celestiasora.workers.dev/api/logout", { method: "POST", headers: { Authorization: `Bearer ${token}` } }); } catch { /* best effort */ } } window.location.assign("/login?logged_out=1"); }}>{t("ออกจากระบบ")} <span aria-hidden="true">↗</span></button></div>}
            </div>
          </div>
          </div>
        </section>
      </div>
    </div>}
    {languageOpen && <div className="chat-backdrop" role="presentation" onClick={() => setLanguageOpen(false)}><section className="info-sheet language-sheet" role="dialog" aria-modal="true" aria-label={t("ตั้งค่าภาษาที่คุยกัน")} onClick={(event) => event.stopPropagation()}><div className="memory-sheet-head"><div><small>{t("LANGUAGE LOCK")}</small><h1>{t("ภาษาที่คุยกัน")}</h1><p>{t("ใช้ภาษาเดียวกันทั้งตอนฟังเสียงกับตอนตอบเลย")}</p></div><button type="button" onClick={() => setLanguageOpen(false)} aria-label={t("ปิด")}><Icon name="close"/></button></div><div className="language-options">{LANGUAGE_OPTIONS.map((option) => <button key={option.code} type="button" data-reply-language-option={option.code} aria-pressed={speechLanguage === option.code} className={speechLanguage === option.code ? "is-selected" : ""} onClick={() => { saveLanguage(option.code); setLanguageOpen(false); }}><strong>{option.nativeName}</strong><span>{t(option.label)}</span></button>)}</div></section></div>}
    {infoOpen && <div className="chat-backdrop" role="presentation" onClick={() => setInfoOpen(false)}><section className="info-sheet" role="dialog" aria-modal="true" aria-label={t("ข้อมูลแอป Vivian")} onClick={(event) => event.stopPropagation()}><div className="memory-sheet-head"><div><small>{t("VIVIAN INFO")}</small><h1>{t("ข้อมูลแอป")}</h1><p>{t("สเปกกับเวอร์ชันของ Vivian ที่กำลังใช้อยู่ตอนนี้")}</p></div><button type="button" onClick={() => setInfoOpen(false)} aria-label={t("ปิด")}><Icon name="close"/></button></div><div className="info-list"><p><strong>{t("ชื่อแอป")}</strong>Vivian AI Companion</p><p><strong>{t("โค้ดเนม")}</strong>{APP_CODENAME}</p><p><strong>{t("เวอร์ชัน")}</strong>vivian 3.0.0</p><p><strong>{t("ตัวละคร")}</strong>{t("Nothing")}</p></div></section></div>}
    <UserOnboardingModal
      open={onboardingOpen}
      profile={userProfile}
      saving={savingUserProfile}
      onSave={saveUserProfile}
      onSkip={dismissOnboarding}
    />
    <RequestSelectedModal
      open={requestModalOpen}
      account={account}
      accountEmail={accountEmail}
      accountId={accountId}
      onClose={() => setRequestModalOpen(false)}
      onSubmitted={(result) => {
        setAccount((prev) =>
          prev
            ? {
                ...prev,
                selectedRequest: result.request,
                mailtoUrl: result.mailtoUrl,
                requestEmail: result.requestEmail,
              }
            : prev,
        );
      }}
      onAccountRefresh={() => refreshAccount()}
    />
    <LimitReachedModal
      open={limitModalOpen}
      account={account}
      onClose={() => setLimitModalOpen(false)}
      onOpenRequest={() => setRequestModalOpen(true)}
    />
  </main>;
}
