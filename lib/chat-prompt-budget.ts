// A budget estimate, not a tokenizer. Keep headroom for role markers and provider variation.
export function estimatedPromptTokens(text: string): number {
  let units = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    units += cp <= 127 ? 0.24 : cp >= 0x0e00 && cp <= 0x0e7f ? 0.67 : 1;
  }
  return Math.ceil(units);
}

interface PromptLayers {
  core: string;
  profile: string;
  owner: string;
  summary: string;
  facts: string;
  conversation: string;
  tools: string;
  defaults: string;
  antiRepeat: string;
  grounding?: string;
  language: string;
  dialogue: readonly { content: string }[];
}

// Keep whole notes, not slices through a qualifier, date, or negation. Do not emit an orphan heading.
function fitBlock(text: string, budget: number, whole = false): string {
  if (!text || budget <= 0) return "";
  if (estimatedPromptTokens(text) <= budget) return text;
  if (whole) return "";
  const lines = text.trim().split("\n");
  const kept: string[] = [];
  let used = 2;
  for (const line of lines) {
    const cost = estimatedPromptTokens(line) + 1;
    if (used + cost > budget) break;
    kept.push(line);
    used += cost;
  }
  return kept.length > 1 ? "\n\n" + kept.join("\n") : "";
}

export function assembleChatPrompt(parts: PromptLayers, compact = false): string {
  // Always preserve the complete immutable core, owner settings and saved account summary.
  // The finalized language rule stays last on every provider, including a size retry.
  const grounding = parts.grounding ?? "";
  const required = parts.core + parts.summary + parts.profile + parts.owner + grounding + parts.language;
  const dialogueCost = parts.dialogue.reduce((n, turn) => n + estimatedPromptTokens(turn.content) + 8, 0);
  let room = Math.max(0, (compact ? 6600 : 7800) - 1200 - dialogueCost - estimatedPromptTokens(required) - 32);
  const choose = (s: string, whole = false) => {
    const selected = fitBlock(s, room, whole);
    room -= estimatedPromptTokens(selected);
    return selected;
  };
  const facts = choose(parts.facts);
  const tools = choose(parts.tools);
  const conversation = choose(parts.conversation, true);
  const antiRepeat = compact ? "" : choose(parts.antiRepeat, true);
  // Never inflate a small everyday request just because optional lore is available.
  const optionalChars = Math.max(0, 9500 - (required + facts + tools + conversation + antiRepeat).length);
  const lore = parts.defaults.length <= optionalChars
    ? parts.defaults
    : parts.defaults.slice(0, optionalChars).replace(/[^\n]*$/, "");
  const defaults = compact ? "" : choose(lore);
  return (parts.core + defaults + tools + conversation + parts.summary + facts + parts.profile + parts.owner + antiRepeat + grounding + parts.language)
    .replace(/\n{3,}/g, "\n\n");
}
