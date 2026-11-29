import { segmentTokens, type SegmentedToken } from "./segment.ts";
import { windowWords, type KineticWord } from "./types.ts";

export interface SttTimedWord {
  text: string;
  start: number;
  end: number;
  type?: string;
}

function norm(text: string): string {
  return text.normalize("NFC").replace(/\s+/gu, " ").trim().toLowerCase();
}

// positional word ids keep dom nodes stable when scribe revises a partial
export class SttSyncController {
  private committed: SegmentedToken[] = [];
  private rawCommitted: string[] = [];
  private partialWords: SegmentedToken[] = [];
  private epoch = 0;
  private language: string;
  private lastCommitKey = "";
  private partialSinceCommit = true;

  constructor(language = "th") { this.language = language; }

  setLanguage(language: string): void { this.language = language; }

  partial(text: string): void {
    this.partialWords = segmentTokens(text, this.language);
    this.partialSinceCommit = true;
  }

  // scribe can emit both committed_transcript and committed_transcript_with_timestamps for the same text
  commit(text: string, words?: readonly SttTimedWord[]): boolean {
    const orderedText =
      text.trim() ||
      (words?.length
        ? [...words].sort((a, b) => a.start - b.start).map((w) => w.text).join("")
        : "");
    const key = norm(orderedText);
    if (!key) { this.partialWords = []; return false; }
    if (key === this.lastCommitKey && !this.partialSinceCommit) { this.partialWords = []; return false; }
    const tokens = segmentTokens(orderedText, this.language);
    if (this.committed.length > 0 && tokens.length > 0) tokens[0] = { ...tokens[0], spaceBefore: true };
    this.committed.push(...tokens);
    this.rawCommitted.push(orderedText.trim());
    this.partialWords = [];
    this.lastCommitKey = key;
    this.partialSinceCommit = false;
    return true;
  }

  committedText(): string {
    return this.rawCommitted.join(" ").trim();
  }

  reset(): void {
    this.committed = [];
    this.rawCommitted = [];
    this.partialWords = [];
    this.epoch += 1;
    this.lastCommitKey = "";
    this.partialSinceCommit = true;
  }

  frame(windowSize?: number): KineticWord[] {
    const out: KineticWord[] = [];
    this.committed.forEach((tok, i) => out.push({ id: `w${this.epoch}-${i}`, text: tok.text, state: "final", spaceBefore: tok.spaceBefore }));
    const base = this.committed.length;
    this.partialWords.forEach((tok, i) => {
      const last = i === this.partialWords.length - 1;
      const spaceBefore = i === 0 && base > 0 ? true : tok.spaceBefore;
      out.push({ id: `w${this.epoch}-${base + i}`, text: tok.text, state: last ? "active" : "incoming", spaceBefore });
    });
    return windowWords(out, windowSize);
  }
}
