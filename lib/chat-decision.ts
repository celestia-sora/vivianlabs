import { detectTools, isPrivateMemoryLookup, type ToolName } from "@/lib/tools";
import { jevConfidenceThreshold, type BooleanDecision, type JevContext, type VivianDecision } from "@/lib/jev";
import { AUTO_SCENE_ENABLED, findSceneLabelMatch } from "@/lib/scenes";

export interface ChatPlan {
  scene: import("@/lib/scenes").SceneDecision;
  shouldSearch: boolean;
  retrieveMemory: boolean;
  prepareIntegrations: boolean;
  localTools: ToolName[];
  modelRoute: "text" | "search" | "vision";
  responseHint: string;
}

function confidentYes(decision: BooleanDecision | undefined): boolean {
  return Boolean(decision?.required && decision.confidence >= jevConfidenceThreshold);
}

export function resolveChatPlan(context: JevContext, decision: VivianDecision | null, passive: boolean): ChatPlan {
  const localTools = passive ? [] : detectTools(context.message);
  const shouldSearch = !passive && !isPrivateMemoryLookup(context.message) && (localTools.includes("web_search") || (context.capabilities.search && confidentYes(decision?.freshInformation)));
  if (shouldSearch && !localTools.includes("web_search")) localTools.push("web_search");
  if (!passive) {
    for (const name of ["time", "weather", "calculator"] as const) {
      if (confidentYes(decision?.tool[name]) && !localTools.includes(name)) localTools.push(name);
    }
  }
  const memoryRecall = decision?.intent.type === "memory" && decision.intent.confidence >= jevConfidenceThreshold;
  const retrieveMemory = passive || localTools.includes("memory_retrieval") || memoryRecall || !decision || decision.memory.required || decision.memory.confidence < jevConfidenceThreshold;
  const prepareIntegrations = context.capabilities.integrations && !passive && (context.toolkitCandidates.length > 0 || !decision || decision.tool.integrations.required || decision.tool.integrations.confidence < jevConfidenceThreshold);
  const hints: string[] = [];
  if (!passive && decision && decision.responseMode.confidence >= jevConfidenceThreshold) {
    if (decision.responseMode.mode === "supportive") hints.push("This is a vulnerable turn: let Vivian become quieter and gentler while keeping her familiar, guarded tsundere voice. Do not diagnose the user.");
    if (decision.responseMode.mode === "explanation") hints.push("Treat the explanation request as another conversational move: Vivian may tease, refuse, give a hint, half-answer, or explain on her own terms.");
  }
  if (!passive && !context.hasImage && confidentYes(decision?.vision)) hints.push("No image was supplied. If seeing the subject is necessary, ask for an image; do not claim to see it.");
  const scene = decision?.scene;
  let validatedScene: import("@/lib/scenes").SceneDecision = AUTO_SCENE_ENABLED && !passive && context.scenes?.autoScene && scene?.change === true && typeof scene.id === "string" && scene.id !== context.scenes.activeSceneId && context.scenes.available.some((item) => item.id === scene.id)
    ? { change: true as const, id: scene.id } : { change: false as const };
  // fallback to exact scene label match when jev didn't pick a scene
  if (AUTO_SCENE_ENABLED && !validatedScene.change && !passive && context.scenes?.autoScene) {
    const texts = [context.message, ...context.recentTurns.map((turn) => turn.content)];
    const matched = findSceneLabelMatch(texts, context.scenes.available, context.scenes.activeSceneId);
    if (matched) validatedScene = { change: true as const, id: matched };
  }
  return {
    scene: validatedScene,
    shouldSearch,
    retrieveMemory,
    prepareIntegrations,
    localTools,
    modelRoute: context.hasImage ? "vision" : shouldSearch ? "search" : "text",
    responseHint: hints.length ? `\n\nResponse guidance:\n${hints.join("\n")}` : "",
  };
}
