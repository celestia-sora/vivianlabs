import assert from "node:assert/strict";
import { randomUUID, webcrypto } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { loadSceneModule as load } from "./scene-module-loader.mjs";

const require = createRequire(import.meta.url);
const nextServer = require("next/server");

function createMockSupabase() {
  const tables = {
    vivian_user_accounts: [],
    vivian_daily_chat_usage: [],
    vivian_tier_requests: [],
    vivian_storage_objects: [],
    vivian_storage_quotas: [
      { category: "live2d", used_bytes: 0, external_bytes: 0, limit_bytes: 8_000_000_000 },
      { category: "other", used_bytes: 0, external_bytes: 0, limit_bytes: 8_000_000_000 },
    ],
    vivian_model_expression_preferences: [],
    vivian_model_preferences: [],
    vivian_model_deletions: [],
    vivian_scenes: [],
    vivian_scene_preferences: [],
    vivian_scene_image_gc: [],
    vivian_voice_preferences: [],
    vivian_user_custom_instructions: [],
    vivian_user_profiles: [],
    memories: [],
    conversations: [],
    messages: [],
    companion_state: [],
    memory_consolidation_runs: [],
  };
  const legacyClaims = [];
  const bucketObjects = new Map();
  let nextSeqId = 1;
  let stateTimestamp = Date.UTC(2026, 10, 23, 6);

  const db = {
    tables,
    legacyClaims,
    bucketObjects,
    storage: {
      from() {
        return {
          async upload(key, bytes) {
            bucketObjects.set(key, bytes);
            return { error: null };
          },
          async remove(keys) {
            for (const key of keys) bucketObjects.delete(key);
            return { error: null };
          },
          async download(key) {
            const bytes = bucketObjects.get(key);
            return bytes
              ? { data: new Blob([bytes], { type: "image/webp" }), error: null }
              : { data: null, error: { message: "not found" } };
          },
          async info(key) {
            return { error: bucketObjects.has(key) ? null : { message: "missing" } };
          },
        };
      },
    },
    async rpc(name, args = {}) {
      if (name === "vivian_claim_legacy_data") {
        legacyClaims.push(args.p_user_id);
        const acc = tables.vivian_user_accounts.find((r) => r.user_id === args.p_user_id);
        if (!acc || acc.email.toLowerCase() !== "suphloeksangko@gmail.com") {
          return { data: { claimed: false, reason: "not_primary_legacy_owner" }, error: null };
        }
        if (acc.legacy_claimed_at) {
          return { data: { claimed: false, reason: "already_claimed", claimed_at: acc.legacy_claimed_at }, error: null };
        }
        acc.legacy_claimed_at = "2026-11-23T06:00:00.000Z";
        return { data: { claimed: true, claimed_at: acc.legacy_claimed_at }, error: null };
      }
      if (name === "vivian_consume_chat_quota") {
        let row = tables.vivian_daily_chat_usage.find(
          (r) => r.user_id === args.p_user_id && r.usage_date === args.p_usage_date,
        );
        if (!row) {
          row = { user_id: args.p_user_id, usage_date: args.p_usage_date, used_count: 0 };
          tables.vivian_daily_chat_usage.push(row);
        }
        if (row.used_count < args.p_limit) {
          row.used_count += 1;
          return {
            data: {
              allowed: true,
              used: row.used_count,
              limit: args.p_limit,
              remaining: Math.max(0, args.p_limit - row.used_count),
              usage_date: args.p_usage_date,
            },
            error: null,
          };
        }
        return {
          data: {
            allowed: false,
            used: row.used_count,
            limit: args.p_limit,
            remaining: 0,
            usage_date: args.p_usage_date,
          },
          error: null,
        };
      }
      if (name === "vivian_refund_chat_quota") {
        const row = tables.vivian_daily_chat_usage.find(
          (r) => r.user_id === args.p_user_id && r.usage_date === args.p_usage_date,
        );
        if (row && row.used_count > 0) {
          row.used_count -= 1;
          return { data: { refunded: true, used: row.used_count, usage_date: args.p_usage_date }, error: null };
        }
        return { data: { refunded: false, used: row?.used_count ?? 0, usage_date: args.p_usage_date }, error: null };
      }
      if (name === "vivian_review_tier_request") {
        const req = tables.vivian_tier_requests.find((r) => r.id === args.p_request_id);
        if (!req) return { data: null, error: { code: "P0002", message: "Not found" } };
        const targetStatus = args.p_action === "approve" ? "approved" : "rejected";
        if (req.status !== "pending") {
          if (req.status === targetStatus) {
            return { data: { already_reviewed: true, request: { ...req } }, error: null };
          }
          return { data: null, error: { code: "23514", message: "Already reviewed" } };
        }
        req.status = targetStatus;
        req.reviewed_by = args.p_reviewed_by;
        req.review_note = args.p_review_note ?? "";
        req.reviewed_at = "2026-11-23T07:00:00.000Z";
        req.updated_at = "2026-11-23T07:00:00.000Z";
        if (args.p_action === "approve") {
          let acc = tables.vivian_user_accounts.find((a) => a.user_id === req.user_id);
          if (!acc) {
            acc = {
              user_id: req.user_id,
              email: req.email,
              tier: "selected",
              legacy_claimed_at: null,
              created_at: "2026-11-23T00:00:00.000Z",
              updated_at: "2026-11-23T07:00:00.000Z",
            };
            tables.vivian_user_accounts.push(acc);
          } else if (acc.tier !== "sorachan") {
            acc.tier = "selected";
            acc.updated_at = "2026-11-23T07:00:00.000Z";
          }
        }
        return { data: { already_reviewed: false, request: { ...req } }, error: null };
      }
      if (name === "vivian_storage_observe") {
        const live2dQuota = tables.vivian_storage_quotas.find((q) => q.category === "live2d");
        const otherQuota = tables.vivian_storage_quotas.find((q) => q.category === "other");
        live2dQuota.external_bytes = args.live2d_bytes ?? 0;
        otherQuota.external_bytes = args.other_bytes ?? 0;
        return { data: null, error: null };
      }
      if (name === "vivian_supabase_storage_bytes") {
        return { data: 123456, error: null };
      }
      if (name === "vivian_save_conversation") {
        let conv = tables.conversations.find((c) => c.id === args.p_id);
        if (!conv) {
          if (!args.p_create) return { error: { code: "P0002" } };
          conv = { id: args.p_id, user_key: args.p_user_key, title: args.p_title, updated_at: new Date().toISOString() };
          tables.conversations.push(conv);
        } else if (conv.user_key !== args.p_user_key) {
          return { error: { code: "42501" } };
        }
        for (const msg of args.p_messages) {
          tables.messages.push({
            id: nextSeqId++,
            conversation_id: args.p_id,
            client_message_id: msg.id,
            role: msg.role,
            content: msg.content,
            created_at: msg.created_at,
          });
        }
        return { error: null };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    },
    from(table) {
      if (!(table in tables)) throw new Error(`Unknown table ${table}`);
      const list = tables[table];
      let action = "select";
      let payload = null;
      let options = {};
      let singleMode = null;
      let countMode = null;
      let headMode = false;
      let rangeSlice = null;
      let limitVal = null;
      let orderSpec = null;
      const filters = [];

      const q = {
        select(_cols, opts = {}) {
          countMode = opts.count ?? null;
          headMode = Boolean(opts.head);
          return q;
        },
        insert(val) { action = "insert"; payload = val; return q; },
        upsert(val, opts = {}) { action = "upsert"; payload = val; options = opts; return q; },
        update(val) { action = "update"; payload = val; return q; },
        delete() { action = "delete"; return q; },
        eq(k, v) { filters.push((r) => r[k] === v); return q; },
        neq(k, v) { filters.push((r) => r[k] !== v); return q; },
        is(k, v) { filters.push((r) => (r[k] ?? null) === v); return q; },
        in(k, vals) { filters.push((r) => vals.includes(r[k])); return q; },
        lt(k, v) { filters.push((r) => String(r[k]) < String(v)); return q; },
        gt(k, v) { filters.push((r) => Number(r[k]) > Number(v)); return q; },
        order(col, opts = {}) { orderSpec = { col, ascending: opts.ascending !== false }; return q; },
        range(from, to) { rangeSlice = [from, to]; return q; },
        limit(n) { limitVal = n; return q; },
        maybeSingle() { singleMode = "maybe"; return q; },
        single() { singleMode = "single"; return q; },
        then(resolve, reject) {
          let result;
          // Emulate PostgreSQL evaluating the "now" timestamptz input at write time.
          if (table === "companion_state" && payload?.updated_at === "now") {
            payload = { ...payload, updated_at: new Date(++stateTimestamp).toISOString() };
          }
          const nowIso = "2026-11-23T06:00:00.000Z";
          if (action === "insert") {
            const rows = Array.isArray(payload) ? payload : [payload];
            const inserted = [];
            for (const raw of rows) {
              if (table === "vivian_tier_requests" && raw.status === "pending") {
                if (list.some((r) => r.user_id === raw.user_id && r.status === "pending")) {
                  result = { data: null, error: { code: "23505", message: "duplicate pending" } };
                  return Promise.resolve(result).then(resolve, reject);
                }
              }
              const row = {
                id: table === "memories" ? nextSeqId++ : raw.id ?? randomUUID(),
                created_at: nowIso,
                updated_at: nowIso,
                ...(table === "vivian_tier_requests"
                  ? { display_name: "", reason: "", reviewed_by: null, review_note: "", reviewed_at: null }
                  : {}),
                ...(table === "vivian_storage_objects" ? { state: "pending", upload_id: null } : {}),
                ...(table === "vivian_scene_preferences"
                  ? { auto_scene: false, active_scene_id: null, preset: null, revision: randomUUID() }
                  : {}),
                ...raw,
              };
              list.push(row);
              inserted.push(row);
              if (table === "vivian_storage_objects") {
                const quota = tables.vivian_storage_quotas.find((item) => item.category === row.category);
                if (quota) quota.used_bytes += Number(row.byte_size);
              }
            }
            result = {
              data: singleMode ? inserted[0] ?? null : inserted,
              error: null,
            };
          } else if (action === "upsert") {
            const conflictKey = options.onConflict ?? "id";
            const conflictCols = conflictKey.split(",").map((c) => c.trim());
            const rows = Array.isArray(payload) ? payload : [payload];
            const out = [];
            for (const raw of rows) {
              const existing = list.find((r) => conflictCols.every((c) => r[c] === raw[c]));
              if (existing) {
                if (!options.ignoreDuplicates) Object.assign(existing, raw);
                out.push(existing);
              } else {
                const row = {
                  id: table === "memories" ? nextSeqId++ : raw.id ?? randomUUID(),
                  created_at: nowIso,
                  updated_at: nowIso,
                  ...(table === "vivian_user_accounts" ? { legacy_claimed_at: null, tier: "free" } : {}),
                  ...(table === "vivian_scene_preferences"
                    ? { auto_scene: false, active_scene_id: null, preset: null, revision: randomUUID() }
                    : {}),
                  ...raw,
                };
                list.push(row);
                out.push(row);
              }
            }
            result = { data: singleMode ? out[0] ?? null : out, error: null };
          } else {
            let matched = list.filter((r) => filters.every((f) => f(r)));
            if (orderSpec) {
              matched = [...matched].sort((a, b) => {
                const av = a[orderSpec.col];
                const bv = b[orderSpec.col];
                if (av === bv) return 0;
                const cmp = av < bv ? -1 : 1;
                return orderSpec.ascending ? cmp : -cmp;
              });
            }
            if (action === "update") {
              for (const row of matched) Object.assign(row, payload);
            } else if (action === "delete") {
              for (const row of matched) {
                const idx = list.indexOf(row);
                if (idx >= 0) list.splice(idx, 1);
                if (table === "vivian_storage_objects") {
                  const quota = tables.vivian_storage_quotas.find((item) => item.category === row.category);
                  if (quota) quota.used_bytes -= Number(row.byte_size);
                }
              }
            }
            const totalCount = matched.length;
            if (rangeSlice) matched = matched.slice(rangeSlice[0], rangeSlice[1] + 1);
            if (typeof limitVal === "number") matched = matched.slice(0, limitVal);
            if (singleMode === "single" && !matched.length) {
              result = { data: null, error: { code: "PGRST116", message: "No rows" } };
            } else {
              result = {
                data: headMode ? null : singleMode ? matched[0] ?? null : matched,
                count: countMode ? totalCount : null,
                error: null,
              };
            }
          }
          return Promise.resolve(result).then(resolve, reject);
        },
      };
      return q;
    },
  };
  return db;
}

function createHarness(options = {}) {
  const db = createMockSupabase();
  const afterCallbacks = [];
  const rateLimitChecks = [];
  const sentEmails = [];
  let activeUser = options.initialUser ?? null;

  const env = {
    TIER_ACTION_SECRET: "test-tier-secret-key",
    VIVIAN_INTERNAL_TOKEN: "test-internal-token",
    NEXT_PUBLIC_APP_URL: "https://vivian.example",
    GROQ_API_KEY: "fixture-groq",
    GEMINI_API_KEY: "",
    ELEVENLABS_API_KEY: "fixture-elevenlabs",
    ELEVENLABS_VOICE_ID: "env-default-voice",
    SUPABASE_URL: "https://db.example",
    SUPABASE_SERVICE_ROLE_KEY: "fixture-service-role",
    ...options.env,
  };

  const globals = {
    crypto: webcrypto,
    performance,
    URLSearchParams,
    FormData,
    Headers,
    ReadableStream,
    TextEncoder,
    TextDecoder,
    process: { env },
    fetch: options.fetch ?? (async (url) => {
      if (String(url).includes("resend.com")) {
        sentEmails.push(url);
        return Response.json({ id: "email-1" });
      }
      return Response.json({ choices: [{ message: { content: "บะ...ไม่ได้อยากคุยด้วยสักหน่อยค่ะ" } }] });
    }),
  };

  const policy = load("../lib/auth/policy.ts", {}, globals);
  const userTiers = load("../lib/user-tiers.ts", { "./auth/policy.ts": policy }, globals);
  const tierRequests = load(
    "../lib/tier-requests.ts",
    {
      "./auth/policy.ts": policy,
      "./user-tiers.ts": userTiers,
      "@supabase/supabase-js": {},
    },
    globals,
  );

  const authServer = {
    requireAuthorizedUser: async () => {
      if (!activeUser) {
        return {
          user: null,
          denied: Response.json({ error: "Please sign in", status: 401, code: "AUTH_REQUIRED" }, { status: 401 }),
        };
      }
      return { user: activeUser, denied: null };
    },
  };
  const rateLimitMod = {
    rateLimit: (_req, key) => {
      rateLimitChecks.push(key);
      return { allowed: true, remaining: 50 };
    },
    rateLimitedResponse: () => Response.json({ error: "Rate limited" }, { status: 429 }),
  };
  const supabaseAdminMod = { getSupabaseAdmin: (signal) => options.supabaseClient?.(db, signal) ?? db };
  const nextServerMod = {
    ...nextServer,
    after: (cb) => afterCallbacks.push(cb),
  };

  const cloudStorage = load("../lib/cloud-storage.ts", {}, globals);
  const scenes = load("../lib/scenes.ts", {}, globals);
  const r2Mock = {
    r2Configuration() {},
    r2Inventory: async () => new Map(),
    startModelUpload: async () => "upload-1",
    signModelParts: async () => [{ part: 1, size: 100, url: "https://r2.example/part1" }],
    completeModelUpload: async () => {},
    deleteR2Object: async () => {},
    signModelDownload: async () => "https://r2.example/download",
    putR2Image: async () => {},
    getR2Image: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/webp" }),
    modelObjectSize: async () => 100,
  };
  const cloudStore = load(
    "../lib/cloud-store.ts",
    {
      "@/lib/cloud-storage": cloudStorage,
      "@/lib/scenes": scenes,
      "@/lib/r2": r2Mock,
      "@/lib/user-tiers": userTiers,
    },
    globals,
  );
  const sceneStore = load(
    "../lib/scene-store.ts",
    {
      "@/lib/scenes": scenes,
      "@/lib/cloud-store": cloudStore,
      "@/lib/r2": r2Mock,
      "@/lib/user-tiers": userTiers,
      "@supabase/supabase-js": { createClient: () => db },
    },
    globals,
  );
  const cloudApiMod = load(
    "../lib/cloud-api.ts",
    {
      "@/lib/auth/server": authServer,
      "@/lib/rate-limit": rateLimitMod,
      "@/lib/scene-store": sceneStore,
      "@/lib/cloud-storage": cloudStorage,
      "@/lib/cloud-store": cloudStore,
      "@/lib/model-library-broadcast": { publishModelLibraryChange: async () => {} },
      "@/lib/user-tiers": userTiers,
      "next/server": nextServerMod,
    },
    globals,
  );
  const sceneApiMod = load(
    "../lib/scene-api.ts",
    {
      "@/lib/auth/server": authServer,
      "@/lib/rate-limit": rateLimitMod,
      "@/lib/scene-store": sceneStore,
      "@/lib/scenes": scenes,
      "@/lib/cloud-storage": cloudStorage,
      "@/lib/user-tiers": userTiers,
      "next/server": nextServerMod,
    },
    globals,
  );

  const companion = load("../lib/companion.ts", {}, globals);
  const companionStore = load(
    "../lib/companion-store.ts",
    {
      "@/lib/supabase-admin": supabaseAdminMod,
      "@/lib/companion": companion,
    },
    globals,
  );
  const memoryV2 = load("../lib/memory-v2.ts", {}, globals);
  const memoryConsolidation = load("../lib/memory-consolidation.ts", { "@/lib/memory-v2": memoryV2 }, globals);
  const resetCompanion = load("../lib/reset-companion.ts", {}, globals);
  const chatHistory = load("../lib/chat-history.ts", {}, globals);
  const chatHistoryStore = load("../lib/chat-history-store.ts", { "@/lib/chat-history": chatHistory }, globals);
  const elevenLabsVoice = load("../lib/elevenlabs-voice.ts", { "./supabase-admin.ts": supabaseAdminMod }, globals);
  const storageStatusStore = load(
    "../lib/storage-status-store.ts",
    {
      "@/lib/cloud-store": cloudStore,
      "@/lib/r2": r2Mock,
      "@/lib/cloud-storage": cloudStorage,
    },
    globals,
  );

  const userProfileMod = load("../lib/user-profile.ts", {}, globals);
  const userProfileStoreMod = load("../lib/user-profile-store.ts", { "./user-profile": userProfileMod }, globals);

  const routes = {
    conversations: load("../app/api/conversations/route.ts", {
      "@/lib/chat-connectors-server": { chatConnectorEligibility: () => [] },
      "@/lib/dots": load("../lib/dots.ts"),
      "@/lib/auth/server": authServer,
      "@/lib/supabase-admin": supabaseAdminMod,
      "@/lib/chat-history-store": chatHistoryStore,
      "@/lib/rate-limit": rateLimitMod,
      "@/lib/scenes": scenes,
      "@/lib/scene-images": {},
    }, globals),
    account: load(
      "../app/api/account/route.ts",
      {
        "@/lib/auth/policy": policy,
        "@/lib/auth/server": authServer,
        "@/lib/rate-limit": rateLimitMod,
        "@/lib/supabase-admin": supabaseAdminMod,
        "@/lib/tier-requests": tierRequests,
        "@/lib/user-profile": userProfileMod,
        "@/lib/user-profile-store": userProfileStoreMod,
        "@/lib/user-tiers": userTiers,
        "next/server": nextServerMod,
      },
      globals,
    ),
    tierRequests: load(
      "../app/api/tier-requests/route.ts",
      {
        "@/lib/auth/policy": policy,
        "@/lib/auth/server": authServer,
        "@/lib/rate-limit": rateLimitMod,
        "@/lib/supabase-admin": supabaseAdminMod,
        "@/lib/tier-requests": tierRequests,
        "@/lib/user-tiers": userTiers,
        "next/server": nextServerMod,
      },
      globals,
    ),
    review: load(
      "../app/api/tier-requests/review/route.ts",
      {
        "@/lib/auth/policy": policy,
        "@/lib/rate-limit": rateLimitMod,
        "@/lib/supabase-admin": supabaseAdminMod,
        "@/lib/tier-requests": tierRequests,
        "next/server": nextServerMod,
      },
      globals,
    ),
    admin: load(
      "../app/api/admin/tier-requests/route.ts",
      {
        "@/lib/auth/policy": policy,
        "@/lib/auth/server": authServer,
        "@/lib/rate-limit": rateLimitMod,
        "@/lib/supabase-admin": supabaseAdminMod,
        "@/lib/tier-requests": tierRequests,
        "@/lib/user-tiers": userTiers,
        "next/server": nextServerMod,
      },
      globals,
    ),
    models: load(
      "../app/api/models/route.ts",
      {
        "@/lib/cloud-api": cloudApiMod,
        "@/lib/cloud-store": cloudStore,
        "@/lib/cloud-storage": cloudStorage,
      },
      globals,
    ),
    modelItem: load(
      "../app/api/models/[id]/route.ts",
      {
        "@/lib/cloud-api": cloudApiMod,
        "@/lib/cloud-store": cloudStore,
        "@/lib/cloud-storage": cloudStorage,
      },
      globals,
    ),
    modelPref: load(
      "../app/api/models/preference/route.ts",
      {
        "@/lib/cloud-api": cloudApiMod,
        "@/lib/cloud-store": cloudStore,
      },
      globals,
    ),
    modelParts: load(
      "../app/api/models/[id]/parts/route.ts",
      {
        "@/lib/cloud-api": cloudApiMod,
        "@/lib/cloud-store": cloudStore,
      },
      globals,
    ),
    modelExpressions: load(
      "../app/api/models/[id]/expressions/route.ts",
      {
        "@/lib/cloud-api": cloudApiMod,
        "@/lib/cloud-store": cloudStore,
        "@/lib/cloud-storage": cloudStorage,
      },
      globals,
    ),
    scenes: load(
      "../app/api/scenes/route.ts",
      {
        "@/lib/scene-api": sceneApiMod,
        "@/lib/scene-store": sceneStore,
        "@/lib/scene-images": {
          readSceneInput: async () => ({ label: "Bedroom", sourceType: "upload", bytes: Buffer.from([1, 2, 3]), mime: "image/png" }),
          normalizeSceneImage: async (bytes) => ({ image: bytes, thumbnail: Buffer.from([4, 5]), mime: "image/webp" }),
        },
      },
      globals,
    ),
    scenePrefs: load(
      "../app/api/scenes/preferences/route.ts",
      {
        "@/lib/scene-api": sceneApiMod,
        "@/lib/scene-store": sceneStore,
        "@/lib/scene-images": { readBoundedSceneBody: async (req) => Buffer.from(await req.text()) },
      },
      globals,
    ),
    sceneImage: load(
      "../app/api/scenes/[id]/image/route.ts",
      {
        "@/lib/rate-limit": rateLimitMod,
        "@/lib/scene-api": sceneApiMod,
        "@/lib/scene-store": sceneStore,
        "@/lib/user-tiers": userTiers,
      },
      globals,
    ),
    storageStatus: load(
      "../app/api/storage/status/route.ts",
      {
        "@/lib/cloud-api": cloudApiMod,
        "@/lib/cloud-storage": cloudStorage,
        "@/lib/cloud-store": cloudStore,
        "@/lib/storage-status-store": storageStatusStore,
      },
      globals,
    ),
    memory: load(
      "../app/api/memory/route.ts",
      {
        "@/lib/auth/server": authServer,
        "@/lib/supabase-admin": supabaseAdminMod,
        "@/lib/companion": companion,
        "@/lib/companion-store": companionStore,
        "@/lib/reset-companion": resetCompanion,
        "next/server": nextServerMod,
      },
      globals,
    ),
    consolidate: load(
      "../app/api/memory/consolidate/route.ts",
      {
        "@/lib/refresh-memory": load("../lib/refresh-memory.ts", { "@/lib/memory-summary": load("../lib/memory-summary.ts", {}, globals), "@/lib/supabase-admin": supabaseAdminMod, "@/lib/companion-store": companionStore, "@/lib/memory-v2": memoryV2, "next/server": nextServerMod }, globals),
        "@/lib/memory-summary": load("../lib/memory-summary.ts", {}, globals),
        "@/lib/auth/server": authServer,
        "@/lib/supabase-admin": supabaseAdminMod,
        "@/lib/companion-store": companionStore,
        "@/lib/memory-v2": memoryV2,
        "@/lib/memory-consolidation": memoryConsolidation,
        "next/server": nextServerMod,
      },
      globals,
    ),
    chat: load(
      "../app/api/chat/route.ts",
      {
        "@/lib/chat-stream": load("../lib/chat-stream.ts", {}, globals),
        "@/lib/chat-image": load("../lib/chat-image.ts", { sharp: require("sharp") }, { Buffer, TextDecoder }),
        "@/lib/chat-grounding": load("../lib/chat-grounding.ts", {}, globals),
        "@/lib/chat-prompt-budget": load("../lib/chat-prompt-budget.ts", {}, globals),
        "@/lib/chat-deadline": load("../lib/chat-deadline.ts", {}, globals),
        "@/lib/dots": load("../lib/dots.ts"),
        "@/lib/chat-history": chatHistory,
        "@/lib/chat-history-store": chatHistoryStore,
        "@/lib/auth/server": authServer,
        "@/lib/auth/policy": policy,
        "@/lib/user-tiers": userTiers,
        "@/lib/companion": companion,
        "@/lib/vivian-persona": load("../lib/vivian-persona.ts", { "@/lib/custom-instructions": load("../lib/custom-instructions.ts", {}, globals) }, globals),
        "@/lib/vivian-story": load("../lib/vivian-story.ts", {}, globals),
        "@/lib/user-profile": userProfileMod,
        "@/lib/user-profile-store": userProfileStoreMod,
        "@/lib/companion-store": companionStore,
        "@/lib/elevenlabs-voice": elevenLabsVoice,
        "@/lib/memory-summary": load("../lib/memory-summary.ts", {}, globals),
        "@/lib/tts-session-factory": { createTtsSession: options.createTtsSession ?? (() => ({ pushDelta() {}, async finish() {}, abort() {} })) },
        "@/lib/tts-stream-session": { StreamingTtsSession: class { pushDelta() {} async finish() {} abort() {} } },
        "@/lib/supabase-admin": supabaseAdminMod,
        "@/lib/tools": load("../lib/tools.ts", {}, globals),
        "@/lib/rate-limit": rateLimitMod,
        "@/lib/jev": load("../lib/jev.ts", { "@/lib/scenes": scenes }, globals),
        "@/lib/scene-store": sceneStore,
        "@/lib/scenes": scenes,
        "@/lib/chat-decision": load("../lib/chat-decision.ts", { "@/lib/tools": load("../lib/tools.ts", {}, globals), "@/lib/jev": load("../lib/jev.ts", { "@/lib/scenes": scenes }, globals), "@/lib/scenes": scenes }, globals),
        "@/lib/speech": load("../lib/speech.ts", {}, globals),
        "@/lib/memory-v2": memoryV2,
        "@/lib/memory-consolidation": memoryConsolidation,
        "@/lib/memory-recall": load("../lib/memory-recall.ts", {}, globals),
        "@/lib/memory-embeddings": load("../lib/memory-embeddings.ts", {}, globals),
        "next/server": nextServerMod,
      },
      globals,
    ),
  };

  return {
    db,
    routes,
    tierRequests,
    userTiers,
    afterCallbacks,
    sentEmails,
    setUser(user) { activeUser = user; },
    async flushAfter() {
      while (afterCallbacks.length) {
        const fn = afterCallbacks.shift();
        await fn();
      }
    },
  };
}

test("GET /api/account enforces auth, returns tier summary/quota/request, and claims legacy ONLY for primary email", async () => {
  const h = createHarness();
  const signedOut = await h.routes.account.GET(new Request("https://vivian.example/api/account"));
  assert.equal(signedOut.status, 401);

  h.setUser({ id: "u-free", email: "free@example.com" });
  const freeRes = await h.routes.account.GET(new Request("https://vivian.example/api/account"));
  assert.equal(freeRes.status, 200);
  const freeBody = await freeRes.json();
  assert.deepEqual(freeBody.user, { id: "u-free", email: "free@example.com" });
  assert.equal(freeBody.tier, "free");
  assert.equal(freeBody.capabilities.dailyChatLimit, 5);
  assert.equal(freeBody.capabilities.canUseCloudModels, false);
  assert.equal(freeBody.capabilities.isAdmin, false);
  assert.equal(freeBody.chatQuota.limit, 5);
  assert.equal(freeBody.chatQuota.remaining, 5);
  assert.deepEqual(freeBody.storage, { usedBytes: 0, limitBytes: 0 });
  assert.equal(freeBody.selectedRequest, null);
  assert.equal(freeBody.requestEmail, "viviannextlabs@gmail.com");
  assert.ok(freeBody.mailtoUrl.startsWith("mailto:viviannextlabs@gmail.com?"));
  assert.equal("approveUrl" in freeBody, false);
  assert.equal("rejectUrl" in freeBody, false);

  // duckchan690 is sorachan admin but NEVER claims legacy 'default'/'global' rows
  h.setUser({ id: "u-sora-2", email: "duckchan690@gmail.com" });
  const sora2Body = await (await h.routes.account.GET(new Request("https://vivian.example/api/account"))).json();
  assert.equal(sora2Body.tier, "sorachan");
  assert.equal(sora2Body.capabilities.isAdmin, true);
  assert.equal(sora2Body.chatQuota.limit, null);
  assert.equal(h.db.legacyClaims.includes("u-sora-2"), false);

  // suphloeksangko claims legacy rows once
  h.setUser({ id: "u-sora-1", email: "SUPHLOEKSANGKO@GMAIL.COM" });
  const sora1Body = await (await h.routes.account.GET(new Request("https://vivian.example/api/account"))).json();
  assert.equal(sora1Body.tier, "sorachan");
  assert.deepEqual(h.db.legacyClaims, ["u-sora-1"]);
});

test("tier-requests & review flow: POST strips secrets, GET review does not mutate, POST review promotes user", async () => {
  const h = createHarness({
    env: {
      RESEND_API_KEY: "re_test",
      RESEND_FROM: "Vivian <noreply@vivian.example>",
    },
  });

  h.setUser({ id: "u-free", email: "requester@example.com" });

  // Validation rejects bad types / oversize
  const badRes = await h.routes.tierRequests.POST(
    new Request("https://vivian.example/api/tier-requests", {
      method: "POST",
      body: JSON.stringify({ displayName: 123 }),
    }),
  );
  assert.equal(badRes.status, 400);

  const createRes = await h.routes.tierRequests.POST(
    new Request("https://vivian.example/api/tier-requests", {
      method: "POST",
      body: JSON.stringify({ displayName: "<script>Alice</script>", reason: "Want <b>cloud</b> models" }),
    }),
  );
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.equal(created.alreadyPending, false);
  assert.equal(created.emailSent, true);
  assert.equal(created.request.status, "pending");
  assert.equal(created.requestEmail, "viviannextlabs@gmail.com");
  assert.equal("approveUrl" in created, false);
  assert.equal("rejectUrl" in created, false);
  assert.equal("approveUrl" in created.request, false);
  assert.equal("rejectUrl" in created.request, false);

  // Duplicate pending request returns 200 alreadyPending without exposing URLs
  const dupRes = await h.routes.tierRequests.POST(
    new Request("https://vivian.example/api/tier-requests", { method: "POST", body: "{}" }),
  );
  assert.equal(dupRes.status, 200);
  const dup = await dupRes.json();
  assert.equal(dup.alreadyPending, true);
  assert.equal(dup.request.id, created.request.id);

  // GET /api/tier-requests returns only caller's requests
  const listRes = await h.routes.tierRequests.GET(new Request("https://vivian.example/api/tier-requests"));
  assert.equal(listRes.status, 200);
  const list = await listRes.json();
  assert.equal(list.requests.length, 1);

  // GET /api/tier-requests/review?token=... renders confirmation form with escaped HTML and NEVER mutates DB
  const approveToken = h.tierRequests.createTierActionToken(created.request.id, "approve", { secret: "test-tier-secret-key" });
  const getReview = await h.routes.review.GET(
    new Request(`https://vivian.example/api/tier-requests/review?token=${encodeURIComponent(approveToken)}`),
  );
  assert.equal(getReview.status, 200);
  const html = await getReview.text();
  assert.match(html, /<form method="POST" action="\/api\/tier-requests\/review">/);
  assert.match(html, /&lt;script&gt;Alice&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>Alice<\/script>/);
  assert.equal(h.db.tables.vivian_tier_requests[0].status, "pending");

  // Cross-site POST to review is rejected
  const crossSite = await h.routes.review.POST(
    new Request("https://vivian.example/api/tier-requests/review", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", origin: "https://evil.example" },
      body: `token=${encodeURIComponent(approveToken)}`,
    }),
  );
  assert.equal(crossSite.status, 403);

  // Form POST approves and promotes user to selected
  const postReview = await h.routes.review.POST(
    new Request("https://vivian.example/api/tier-requests/review", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `token=${encodeURIComponent(approveToken)}`,
    }),
  );
  assert.equal(postReview.status, 200);
  assert.match(await postReview.text(), /Selected tier approved/);
  assert.equal(h.db.tables.vivian_tier_requests[0].status, "approved");

  // Account now reflects selected tier
  const afterAccount = await (await h.routes.account.GET(new Request("https://vivian.example/api/account"))).json();
  assert.equal(afterAccount.tier, "selected");
  assert.equal(afterAccount.capabilities.dailyChatLimit, 20);
  assert.equal(afterAccount.capabilities.canUseCloudModels, true);

  // Conflicting reject token via Accept: application/json returns 409 ALREADY_REVIEWED
  const rejectToken = h.tierRequests.createTierActionToken(created.request.id, "reject", { secret: "test-tier-secret-key" });
  const conflictRes = await h.routes.review.POST(
    new Request("https://vivian.example/api/tier-requests/review", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ token: rejectToken }),
    }),
  );
  assert.equal(conflictRes.status, 409);
  assert.equal((await conflictRes.json()).code, "ALREADY_REVIEWED");
});

test("admin tier-requests endpoints enforce Sorachan-only access, list non-Sorachan accounts, and support approve/reject/set_tier", async () => {
  const h = createHarness();

  // Seed non-Sorachan users and one pending request
  h.setUser({ id: "u-free-1", email: "user1@example.com" });
  const reqRes = await (
    await h.routes.tierRequests.POST(
      new Request("https://vivian.example/api/tier-requests", {
        method: "POST",
        body: JSON.stringify({ displayName: "User One", reason: "Testing" }),
      }),
    )
  ).json();

  // Non-admin receives 403 ADMIN_REQUIRED
  const deniedGet = await h.routes.admin.GET(new Request("https://vivian.example/api/admin/tier-requests"));
  assert.equal(deniedGet.status, 403);
  assert.equal((await deniedGet.json()).code, "ADMIN_REQUIRED");

  const deniedPost = await h.routes.admin.POST(
    new Request("https://vivian.example/api/admin/tier-requests", {
      method: "POST",
      body: JSON.stringify({ action: "approve", requestId: reqRes.request.id }),
    }),
  );
  assert.equal(deniedPost.status, 403);
  assert.equal((await deniedPost.json()).code, "ADMIN_REQUIRED");

  // Sorachan admin lists requests and non-Sorachan accounts only
  h.setUser({ id: "u-sora-admin", email: "duckchan690@gmail.com" });
  await h.routes.account.GET(new Request("https://vivian.example/api/account"));

  const adminGet = await h.routes.admin.GET(new Request("https://vivian.example/api/admin/tier-requests"));
  assert.equal(adminGet.status, 200);
  const adminData = await adminGet.json();
  assert.equal(adminData.requests.length, 1);
  assert.equal(adminData.accounts.length, 1);
  assert.equal(adminData.accounts[0].email, "user1@example.com");

  // Approve request via admin API
  const approveRes = await h.routes.admin.POST(
    new Request("https://vivian.example/api/admin/tier-requests", {
      method: "POST",
      body: JSON.stringify({ action: "approve", requestId: reqRes.request.id, reviewNote: "Welcome" }),
    }),
  );
  assert.equal(approveRes.status, 200);
  const approved = await approveRes.json();
  assert.equal(approved.request.status, "approved");

  // Downgrade back to free by email via set_tier
  const downgradeRes = await h.routes.admin.POST(
    new Request("https://vivian.example/api/admin/tier-requests", {
      method: "POST",
      body: JSON.stringify({ action: "set_tier", emailOrUserId: "USER1@EXAMPLE.COM", tier: "free" }),
    }),
  );
  assert.equal(downgradeRes.status, 200);
  assert.equal((await downgradeRes.json()).account.tier, "free");

  // Cannot downgrade a Sorachan account
  const soraGuard = await h.routes.admin.POST(
    new Request("https://vivian.example/api/admin/tier-requests", {
      method: "POST",
      body: JSON.stringify({ action: "set_tier", emailOrUserId: "suphloeksangko@gmail.com", tier: "free" }),
    }),
  );
  assert.equal(soraGuard.status, 400);
  assert.equal((await soraGuard.json()).code, "ADMIN_REQUIRED");
});

const recallRequest = (text = "จำได้ไหมว่าเราเคยบอกอะไรบ้าง", more = {}) => new Request("https://vivian.example/api/chat", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ messages: [{ role: "user", content: text }], ...more }),
});
const saveSummaryRequest = (summary) => new Request("https://vivian.example/api/memory/consolidate", {
  method: "PATCH", body: JSON.stringify({ summary }),
});

test("saved summary survives fresh chat, compact Groq and Gemini fallback with max owner instructions; no cross-account recall", async () => {
  const prompts = [];
  const groqStatus = [413, 200, 503, 200, 200];
  const h = createHarness({ env: { GEMINI_API_KEY: "fixture-gemini" }, fetch: async (url, options) => {
    const body = JSON.parse(options.body);
    if (String(url).includes(":embedContent")) return Response.json({ embedding: { values: [1, 0] } });
    if (String(url).includes("groq.com")) {
      prompts.push(["groq", body.messages[0].content]);
      const status = groqStatus.shift() ?? 200;
      return status !== 200 ? new Response(null, { status }) : Response.json({ choices: [{ message: { content: "fixture reply" } }] });
    }
    if (String(url).includes(":generateContent")) {
      prompts.push(["gemini", body.systemInstruction.parts[0].text]);
      return Response.json({ candidates: [{ content: { parts: [{ text: "fixture answer" }] } }] });
    }
    assert.fail("No live model or storage service is permitted in this fixture");
  } });
  const a = { id: "recall-a", email: "recall-a@example.invalid" };
  const b = { id: "recall-b", email: "recall-b@example.invalid" };
  const sentinel = "fixture teal comet";
  const summary = "ม".repeat(2000 - sentinel.length) + sentinel;
  const owner = "ท".repeat(1990) + "owner-tail";
  h.setUser(a);
  assert.equal((await h.routes.consolidate.PATCH(saveSummaryRequest(summary))).status, 200);
  h.db.tables.vivian_user_custom_instructions.push({ user_id: a.id, instructions: owner });
  assert.equal((await h.routes.chat.POST(recallRequest())).status, 200);
  assert.equal((await h.routes.chat.POST(recallRequest("What was my project called?"))).status, 200);
  assert.deepEqual(prompts.map(([provider]) => provider), ["groq", "groq", "groq", "gemini"]);
  for (const [, prompt] of prompts) {
    assert.ok(prompt.includes(summary), "even the last fact in the 2,000-character account summary reaches the provider");
    assert.ok(prompt.includes(owner), "the whole owner block survives");
    assert.match(prompt, /Capability truth/);
    assert.match(prompt, /LANGUAGE LOCK — FINAL RULE/);
    assert.doesNotMatch(prompt, /ไม่พบความจำที่ตรงกับคำถามนี้/);
  }
  h.setUser(b);
  assert.equal((await h.routes.chat.POST(recallRequest(undefined, { userId: a.id, userKey: a.id }))).status, 200);
  assert.doesNotMatch(prompts.at(-1)[1], /fixture teal comet|owner-tail/);
  assert.match(prompts.at(-1)[1], /No saved account notes/);
  assert.equal((await h.routes.consolidate.PATCH(saveSummaryRequest("B likes plum pudding"))).status, 200);
  assert.equal((await h.routes.chat.POST(recallRequest())).status, 200);
  assert.match(prompts.at(-1)[1], /B likes plum pudding/);
  assert.doesNotMatch(prompts.at(-1)[1], /fixture teal comet/);
  h.setUser(null);
  const before = prompts.length;
  assert.equal((await h.routes.chat.POST(recallRequest())).status, 401);
  assert.equal(prompts.length, before);
});

test("private-memory search on a fresh chat uses saved notes without invoking any web-search service", async () => {
  const outbound = [];
  let answerPrompt = "";
  const h = createHarness({ env: { TAVILY_API_KEY: "fixture-web-search" }, fetch: async (url, options) => {
    outbound.push(new URL(url).hostname);
    if (String(url).includes("groq.com")) {
      answerPrompt = JSON.parse(options.body).messages[0].content;
      return Response.json({ choices: [{ message: { content: "fixture reply" } }] });
    }
    throw new Error("Unexpected network destination");
  } });
  h.setUser({ id: "recall-source", email: "recall-source@example.invalid" });
  assert.equal((await h.routes.consolidate.PATCH(saveSummaryRequest("Synthetic project: violet bicycle"))).status, 200);
  assert.equal((await h.routes.chat.POST(recallRequest("Search my memories for my old project name"))).status, 200);
  assert.match(answerPrompt, /violet bicycle/);
  assert.deepEqual(outbound, ["api.groq.com"]);
});

test("Thai identity recall grounds the answer in saved and current user details, not an earlier sarcastic guess", async () => {
  const prompts = [];
  const h = createHarness({ fetch: async (_url, { body }) => {
    prompts.push(JSON.parse(body).messages);
    return Response.json({ choices: [{ message: { content: "จำได้ว่าเธอเล่าว่าทำงานตัดต่อค่ะ เรื่องอื่นวิเวียนไม่แน่ใจนะ" } }] });
  } });
  h.setUser({ id: "recall-whoami", email: "recall-whoami@example.invalid" });
  assert.equal((await h.routes.consolidate.PATCH(saveSummaryRequest("ผู้ใช้สนใจแอนิเมชัน"))).status, 200);
  const first = await h.routes.chat.POST(recallRequest("จำเราได้ป่าว"));
  assert.equal(first.status, 200);
  assert.match(prompts[0][0].content, /ถ้าไม่รู้ว่าเขาทำอะไรหรือเป็นอะไรให้บอกว่าไม่รู้/);
  const response = await h.routes.chat.POST(recallRequest("", { messages: [
    { role: "user", content: "เราทำงานตัดต่อ" },
    { role: "assistant", content: "[playful] คนที่คุยเรื่อง AI กับอนิเมะจนดึกดื่น แล้วก็ชอบโม้เรื่องโปรเจกต์ที่ไม่เคยเสร็จสักที" },
    { role: "user", content: "ฉันใคร เป็นอะไร" },
  ] }));
  assert.equal(response.status, 200);
  assert.doesNotMatch(JSON.stringify(prompts[1]), /ชอบโม้|ไม่เคยเสร็จสักที/);
  assert.match(prompts[1][0].content, /ผู้ใช้สนใจแอนิเมชัน/);
  assert.match(prompts[1][1].content, /เราทำงานตัดต่อ/);
  assert.match((await response.json()).text, /เรื่องอื่นวิเวียนไม่แน่ใจ/);
});

test("Thai correction survives a Groq compact retry and Gemini fallback; repeated insult never reaches chat, voice or memory", async () => {
  const rejected = "[playful] คนที่คุยเรื่อง AI กับอนิเมะจนดึกดื่น แล้วก็ชอบโม้เรื่องโปรเจกต์ที่ไม่เคยเสร็จสักที";
  const modelRepeat = "[slightly flustered] ก็คนที่คุยเรื่อง AI กับอนิเมะจนดึกดื่น แล้วก็ชอบโม้เรื่องโปรเจกต์ที่ไม่เคยเสร็จสักทีไง";
  const sent = [], voice = [];
  let attempts = 0;
  const h = createHarness({
    env: { GEMINI_API_KEY: "fixture-gemini" },
    createTtsSession: () => ({ pushDelta(text) { voice.push(text); }, async finish() {}, abort() {} }),
    fetch: async (url, { body }) => {
      const payload = JSON.parse(body);
      if (String(url).includes(":embedContent")) return Response.json({ embedding: { values: [1] } });
      sent.push(payload);
      if (String(url).includes("groq.com")) return new Response(null, { status: ++attempts === 1 ? 413 : 503 });
      const event = "data: " + JSON.stringify({ candidates: [{ content: { parts: [{ text: modelRepeat }] }, finishReason: "STOP" }] }) + "\n\n";
      return new Response(event, { headers: { "Content-Type": "text/event-stream" } });
    },
  });
  h.setUser({ id: "recall-corrected", email: "recall-corrected@example.invalid" });
  const archived = "ผู้ใช้มีโปรเจกต์แอนิเมชันที่ยังทำอยู่";
  assert.equal((await h.routes.consolidate.PATCH(saveSummaryRequest(archived))).status, 200);
  const conversationId = randomUUID();
  const userMessageId = randomUUID();
  const assistantMessageId = randomUUID();
  const request = new Request("https://vivian.example/api/chat", {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
    body: JSON.stringify({ language: "th", streamAudio: true, conversationId, userMessageId, assistantMessageId, conversationCreate: true, messages: [
      { role: "user", content: "ฉันใคร เป็นอะไร" },
      { role: "assistant", content: rejected },
      { role: "user", content: "แย่จัด โปรเจค มันจบได้ที่ไหนเล่า" },
    ] }),
  });
  const response = await h.routes.chat.POST(request);
  const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(events.find((event) => event.event === "reply").status, 200);
  const text = events.find((event) => event.event === "reply").data.text;
  assert.match(text, /ขอโทษนะ/);
  assert.doesNotMatch(text, /ชอบโม้|ไม่เคยเสร็จสักที/);
  assert.deepEqual(voice, [text], "do not speak unchecked provider chunks on a correction turn");
  assert.equal(sent.length, 3);
  for (const attempt of sent) {
    const prompt = attempt.messages?.[0].content ?? attempt.systemInstruction.parts[0].text;
    assert.match(prompt, /ข้อมูลที่ผู้ใช้แก้ล่าสุดแทนความจำเก่าและคำตอบเก่า/);
    assert.match(prompt, /ให้รับคำแก้หรือรับว่าพูดเกินข้อมูลก่อนอย่างจริงใจ/);
    assert.match(prompt, /LANGUAGE LOCK — FINAL RULE/);
    assert.ok(prompt.includes(archived));
    assert.doesNotMatch(JSON.stringify(attempt), /ชอบโม้|ไม่เคยเสร็จสักที/);
    assert.match(JSON.stringify(attempt), /โปรเจค มันจบได้ที่ไหนเล่า/);
  }
  assert.equal(h.db.tables.messages.find((row) => row.client_message_id === assistantMessageId).content, text);
  assert.equal(h.db.tables.companion_state.find((row) => row.user_key === "recall-corrected").memory_summary, archived);
});

test("an accepted Thai correction keeps the model's factual response; an ordinary turn keeps assistant dialogue", async () => {
  const sent = [];
  const h = createHarness({ fetch: async (_url, { body }) => {
    sent.push(JSON.parse(body));
    return Response.json({ choices: [{ message: { content: "ขอโทษนะ เข้าใจแล้วว่าเธอปิดงานแอนิเมชันไปเมื่อวานค่ะ" } }] });
  } });
  h.setUser({ id: "recall-good-correction", email: "recall-good-correction@example.invalid" });
  const prior = "ถ้าจำไม่ผิดเธอทำงานแอนิเมชันยังไม่เสร็จ";
  const messages = [{ role: "user", content: "คุยเรื่องงานกันนะ" }, { role: "assistant", content: prior }];
  let res = await h.routes.chat.POST(recallRequest("", { messages: [...messages, { role: "user", content: "ไม่ใช่ เราปิดงานแอนิเมชันเมื่อวานแล้ว" }] }));
  assert.equal(res.status, 200);
  assert.match((await res.json()).text, /ปิดงานแอนิเมชันไปเมื่อวาน/);
  assert.doesNotMatch(JSON.stringify(sent.at(-1)), /ถ้าจำไม่ผิด/);
  res = await h.routes.chat.POST(recallRequest("", { messages: [...messages, { role: "user", content: "วิเวียนคิดว่าไง" }] }));
  assert.equal(res.status, 200);
  assert.match(JSON.stringify(sent.at(-1).messages.slice(1)), /ถ้าจำไม่ผิด/);
  assert.doesNotMatch(sent.at(-1).messages[0].content, /ถ้าจำไม่ผิด/);
});

test("account recall distinguishes unavailable reads from an empty account and still answers", async () => {
  let captured = "";
  const h = createHarness({
    supabaseClient: (db) => ({ ...db, from(table) {
      const query = db.from(table);
      if (table !== "companion_state") return query;
      return { ...query, select(columns) {
        if (columns === "memory_summary") throw new Error("fixture offline");
        return query.select(columns);
      } };
    } }),
    fetch: async (_url, options) => {
      captured = JSON.parse(options.body).messages[0].content;
      return Response.json({ choices: [{ message: { content: "fixture answer" } }] });
    },
  });
  h.setUser({ id: "recall-c", email: "recall-c@example.invalid" });
  assert.equal((await h.routes.chat.POST(recallRequest())).status, 200);
  assert.match(captured, /Account recall is temporarily unavailable/);
  assert.doesNotMatch(captured, /No saved account notes|ไม่พบความจำที่ตรงกับคำถามนี้/);
  h.db.tables.memories.push({ id: 7001, user_key: "recall-c", memory: "My bike is heliotrope", category: "fact", importance: 5 });
  assert.equal((await h.routes.chat.POST(recallRequest("จำได้ไหม My bike?"))).status, 200);
  assert.match(captured, /My bike is heliotrope/);
  assert.doesNotMatch(captured, /No saved account notes|ไม่พบความจำที่ตรงกับคำถามนี้/);
});

test("an HTTP-success partial voice tag is not a successful chat, and Gemini fallback saves only the full answer", async () => {
  for (const choice of [
    { finish_reason: "stop", message: { content: "[slight" } },
    { finish_reason: "length", message: { content: "[slight" } },
    { finish_reason: "length", message: { content: "คำที่ดูเหมือนประโยคจบแล้วค่ะ" } },
    { finish_reason: "stop", message: { content: "[playful] [sighs]" } },
  ]) {
    const providers = [];
    const h = createHarness({ env: { GEMINI_API_KEY: "fixture-gemini" }, fetch: async (url) => {
      assert.ok(url);
      if (String(url).includes(":embedContent")) return Response.json({ embedding: { values: [1] } });
      if (String(url).includes("groq.com")) {
        providers.push("groq");
        return Response.json({ choices: [choice] });
      }
      assert.ok(String(url).includes("generativelanguage.googleapis.com"));
      providers.push("gemini");
      return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [
        { thought: true, text: "never return thought" }, { text: "[thoughtful] วันนี้เรามาคุยกันต่อไหมคะ" },
      ] } }] });
    } });
    h.setUser({ id: "partial-fallback", email: "partial-fallback@example.invalid" });
    const assistantMessageId = randomUUID();
    const res = await h.routes.chat.POST(recallRequest("วันนี้เป็นยังไง", {
      conversationId: randomUUID(), userMessageId: randomUUID(), assistantMessageId, conversationCreate: true,
    }));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.text, "[thoughtful] วันนี้เรามาคุยกันต่อไหมคะ");
    assert.equal(body.chatQuota.used, 1);
    assert.deepEqual(providers, ["groq", "gemini"]);
    assert.equal(h.db.tables.messages.find((row) => row.client_message_id === assistantMessageId).content, body.text);
  }
});

test("failure after a bounded invalid reply retry refunds exactly once and does not write chat history", async () => {
  let calls = 0;
  let refunds = 0;
  const h = createHarness({
    supabaseClient: (db) => ({ ...db, rpc(name, args) {
      if (name === "vivian_refund_chat_quota") refunds++;
      return db.rpc(name, args);
    } }),
    fetch: async () => {
      calls++;
      return Response.json({ choices: [{ finish_reason: "stop", message: { content: "[slight" } }] });
    },
  });
  h.setUser({ id: "partial-recovery", email: "partial-recovery@example.invalid" });
  const res = await h.routes.chat.POST(recallRequest("เป็นยังไงบ้าง", {
    conversationId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(), conversationCreate: true,
  }));
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.equal(body.code, "CHAT_UNAVAILABLE");
  assert.equal(body.canRetry, true);
  assert.equal(body.text, undefined);
  assert.equal(calls, 2);
  assert.equal(refunds, 1);
  assert.equal(h.db.tables.vivian_daily_chat_usage[0].used_count, 0);
  assert.equal(h.db.tables.messages.length, 0);
  assert.equal(h.afterCallbacks.length, 0);
});

test("Gemini MAX_TOKENS never passes even with actual text and a blocked response doesn't trigger more providers", async () => {
  for (const finishReason of ["MAX_TOKENS", "SAFETY"]) {
    let calls = 0;
    const h = createHarness({ env: { GROQ_API_KEY: "", GEMINI_API_KEY: "fixture-gemini" }, fetch: async (url) => {
      if (String(url).includes(":embedContent")) return Response.json({ embedding: { values: [1] } });
      calls++;
      return Response.json({ candidates: [{ finishReason, content: { parts: [{ text: "ดูเหมือนคำตอบเต็มแต่ยังไม่เสร็จ" }] } }] });
    } });
    h.setUser({ id: "gemini-incomplete", email: "gemini-incomplete@example.invalid" });
    const res = await h.routes.chat.POST(recallRequest("เล่าให้ฟังหน่อย"));
    assert.equal(res.status, 502);
    assert.equal((await res.json()).canRetry, true);
    assert.equal(calls, finishReason === "SAFETY" ? 1 : 2);
    assert.equal(h.db.tables.vivian_daily_chat_usage[0].used_count, 0);
  }
});

test("streaming partial opening tag is not voiced and fallback still streams a complete Thai answer", async () => {
  const spoken = [];
  const h = createHarness({
    env: { GEMINI_API_KEY: "fixture-gemini" },
    createTtsSession: () => ({ pushDelta(text) { spoken.push(text); }, async finish() {}, abort() {} }),
    fetch: async (url) => {
      if (String(url).includes(":embedContent")) return Response.json({ embedding: { values: [1] } });
      const tokens = String(url).includes("groq.com")
        ? [{ choices: [{ delta: { content: "[slight" } }] }, { choices: [{ finish_reason: "stop" }] }, "[DONE]"]
        : [{ candidates: [{ content: { parts: [{ text: "[playful]" }] } }] },
          { candidates: [{ content: { parts: [{ text: " ก็สบายดีนะคะ" }] } }] },
          { candidates: [{ finishReason: "STOP" }] }];
      return new Response(tokens.map((token) => "data: " + (typeof token === "string" ? token : JSON.stringify(token)) + "\n\n").join(""), {
        headers: { "Content-Type": "text/event-stream" },
      });
    },
  });
  h.setUser({ id: "stream-partial", email: "stream-partial@example.invalid" });
  const response = await h.routes.chat.POST(new Request("https://vivian.example/api/chat", {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
    body: JSON.stringify({ language: "th", streamAudio: true, messages: [{role: "user", content: "สบายดีไหม"}] }),
  }));
  const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
  assert.ok(events.some((event) => event.event === "first_token"));
  const event = events.find((event) => event.event === "reply");
  assert.equal(event.status, 200);
  assert.equal(event.data.text, "[playful] ก็สบายดีนะคะ");
  assert.deepEqual(spoken, [event.data.text]);
});

test("image-only vision fallback sends validated bytes to models, not web grounding, and saves a readable message", async () => {
  const bytes = await require("sharp")({ create: { width: 3, height: 3, channels: 3, background: "#abc" } }).png().toBuffer();
  const data = bytes.toString("base64");
  const image = "data:image/png;base64," + data;
  const providers = [];
  const h = createHarness({ env: { GEMINI_API_KEY: "fixture-gemini" }, fetch: async (url, options) => {
    const body = JSON.parse(options.body);
    if (String(url).includes(":embedContent")) return Response.json({ embedding: { values: [1] } });
    if (String(url).includes("groq.com")) {
      providers.push("groq");
      assert.ok(body.messages[0].content.some((part) => part.image_url?.url === image));
      return Response.json({ choices: [{ finish_reason: "length", message: { content: "คำตอบยังไม่ครบ" } }] });
    }
    assert.ok(String(url).includes("generativelanguage.googleapis.com"));
    providers.push("gemini");
    const lastPart = body.contents.at(-1);
    assert.equal(lastPart.role, "user");
    assert.deepEqual(lastPart.parts, [{ text: "ดูนี่สิ" }, { inlineData: { mimeType: "image/png", data } }]);
    assert.equal(body.tools, undefined);
    return Response.json({ promptFeedback: { blockReason: "BLOCK_REASON_UNSPECIFIED" }, candidates: [
      { finishReason: "STOP", content: { parts: [{ text: "เห็นภาพแล้วค่ะ" }] } },
    ] });
  } });
  h.setUser({ id: "vision-attachment", email: "vision-attachment@example.invalid" });
  const userMessageId = randomUUID();
  const response = await h.routes.chat.POST(recallRequest("", {
    messages: [], image, userMessageId, conversationId: randomUUID(), assistantMessageId: randomUUID(), conversationCreate: true,
  }));
  assert.deepEqual(providers, ["groq", "gemini"]);
  assert.equal(response.status, 200);
  const reply = await response.json();
  assert.equal(reply.text, "เห็นภาพแล้วค่ะ");
  assert.ok(reply.historySaved);
  assert.equal(reply.chatQuota.used, 1);
  assert.equal(h.db.tables.messages.find((row) => row.client_message_id === userMessageId).content, "ดูนี่สิ");
  assert.doesNotMatch(JSON.stringify(h.db.tables.messages), /data:image|base64/);
});

test("bad image or oversized JSON is rejected before any chat quota or provider usage", async () => {
  const h = createHarness({ fetch: async () => assert.fail("invalid attachments must stay local") });
  h.setUser({ id: "vision-rejected", email: "vision-rejected@example.invalid" });
  for (const image of ["https://fixture.invalid/raster.png", "data:image/png;base64,PGh0bWw+"]) {
    const res = await h.routes.chat.POST(recallRequest("ลองดูรูป", { image }));
    assert.equal(res.status, 400);
    assert.equal((await res.json()).code, "CHAT_IMAGE_INVALID");
  }
  const oversized = await h.routes.chat.POST(new Request("https://vivian.example/api/chat", {
    method: "POST", headers: { "Content-Type": "application/json", "Content-Length": "4194304" }, body: "{}",
  }));
  assert.equal(oversized.status, 413);
  assert.equal((await oversized.json()).code, "CHAT_REQUEST_TOO_LARGE");
  assert.equal(h.db.tables.vivian_daily_chat_usage.length, 0);
});

test("finished long Thai answers and literal bracketed content make it to chat without an artificial voice-length cutoff", async () => {
  const longReply = "[thoughtful] " + "จากข้อมูลในตอนนี้ คำตอบยังมีรายละเอียดที่ต้องอธิบายต่อค่ะ ".repeat(24) + "ถึงตอนสุดท้ายแล้วค่ะ";
  let content = longReply;
  const h = createHarness({ fetch: async () => Response.json({ choices: [{ finish_reason: "stop", message: { content } }] }) });
  h.setUser({ id: "keep-full-reply", email: "keep-full-reply@example.invalid" });
  const assistantMessageId = randomUUID();
  const response = await h.routes.chat.POST(recallRequest("อธิบายให้ฟังจนจบนะ", {
    conversationId: randomUUID(), userMessageId: randomUUID(), assistantMessageId, conversationCreate: true,
  }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).text, longReply);
  assert.equal(h.db.tables.messages.find((row) => row.client_message_id === assistantMessageId).content, longReply);
  content = "[OK]";
  assert.equal((await (await h.routes.chat.POST(recallRequest("ตอบตามนี้ [OK]"))).json()).text, "[OK]");
});

test("/api/chat enforces daily quota regardless of client body.mode, includes chatQuota in JSON & NDJSON, refunds on error, and isolates user data", async () => {
  let groqMode = "ok";
  let groqCalls = 0;
  const h = createHarness({
    fetch: async (url) => {
      if (String(url).includes("groq.com")) {
        groqCalls += 1;
        if (groqMode === "fail") return new Response("upstream down", { status: 503 });
        if (groqMode === "empty") return Response.json({ choices: [{ message: { content: "   " } }] });
        return Response.json({ choices: [{ message: { content: "[playful] หือ ว่าไงคะ" } }] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  h.setUser({ id: "u-chat-free", email: "chatfree@example.com" });

  // Attempt to bypass quota by sending mode: "greeting" — MUST still consume!
  for (let i = 1; i <= 4; i++) {
    const res = await h.routes.chat.POST(
      new Request("https://vivian.example/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "greeting", messages: [{ role: "user", content: `turn ${i}` }] }),
      }),
    );
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.chatQuota.used, i);
    assert.equal(json.chatQuota.remaining, 5 - i);
    await h.flushAfter();
  }

  // 5th turn via NDJSON stream includes chatQuota in reply event
  const ndjsonRes = await h.routes.chat.POST(
    new Request("https://vivian.example/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
      body: JSON.stringify({ messages: [{ role: "user", content: "turn 5" }] }),
    }),
  );
  assert.equal(ndjsonRes.status, 200);
  const ndjsonLines = (await ndjsonRes.text()).trim().split("\n").map((line) => JSON.parse(line));
  const replyEvent = ndjsonLines.find((e) => e.event === "reply");
  assert.equal(replyEvent.status, 200);
  assert.equal(replyEvent.data.chatQuota.used, 5);
  assert.equal(replyEvent.data.chatQuota.remaining, 0);
  await h.flushAfter();

  // Verify user data written under u-chat-free, NEVER 'default'
  assert.ok(h.db.tables.conversations.every((c) => c.user_key === "u-chat-free"));
  assert.ok(h.db.tables.companion_state.every((c) => c.user_key === "u-chat-free"));

  // 6th turn is rejected with 403 QUOTA_EXCEEDED BEFORE calling LLM
  const callsBeforeBlocked = groqCalls;
  const blockedRes = await h.routes.chat.POST(
    new Request("https://vivian.example/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
      body: JSON.stringify({ mode: "greeting", messages: [{ role: "user", content: "turn 6" }] }),
    }),
  );
  assert.equal(blockedRes.status, 403);
  const blockedBody = await blockedRes.json();
  assert.equal(blockedBody.code, "QUOTA_EXCEEDED");
  assert.equal(blockedBody.requiredTier, "selected");
  assert.equal(blockedBody.quota.remaining, 0);
  assert.equal(groqCalls, callsBeforeBlocked);

  // Refund check: use another user, fail LLM (503) then empty reply (502), verify slots are refunded
  h.setUser({ id: "u-refund", email: "refund@example.com" });
  groqMode = "fail";
  const failRes = await h.routes.chat.POST(
    new Request("https://vivian.example/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "hello" }] }),
    }),
  );
  assert.equal(failRes.status, 503);
  const failed = await failRes.json();
  assert.equal(failed.code, "CHAT_UNAVAILABLE");
  assert.equal(failed.canRetry, true);

  groqMode = "empty";
  const emptyRes = await h.routes.chat.POST(
    new Request("https://vivian.example/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "hello" }] }),
    }),
  );
  assert.equal(emptyRes.status, 502);
  assert.equal((await emptyRes.json()).canRetry, true);

  // Account quota must still have 0 used after both failed turns
  const accAfterRefund = await (await h.routes.account.GET(new Request("https://vivian.example/api/account"))).json();
  assert.equal(accAfterRefund.chatQuota.used, 0);
  assert.equal(accAfterRefund.chatQuota.remaining, 5);
});

test("memory and memory/consolidate strictly isolate rows per user.id", async () => {
  const h = createHarness();
  h.setUser({ id: "u-mem-a", email: "mema@example.com" });
  await h.routes.memory.POST(
    new Request("https://vivian.example/api/memory", {
      method: "POST",
      body: JSON.stringify({ memory: "User A likes matcha", category: "preference", importance: 4 }),
    }),
  );
  await h.routes.consolidate.PATCH(
    new Request("https://vivian.example/api/memory/consolidate", {
      method: "PATCH",
      body: JSON.stringify({ summary: "User A summary" }),
    }),
  );

  h.setUser({ id: "u-mem-b", email: "memb@example.com" });
  const memB = await (await h.routes.memory.GET(new Request("https://vivian.example/api/memory"))).json();
  assert.equal(memB.memories.length, 0);
  const sumB = await (await h.routes.consolidate.GET(new Request("https://vivian.example/api/memory/consolidate"))).json();
  assert.equal(sumB.summary, "");

  h.setUser({ id: "u-mem-a", email: "mema@example.com" });
  const memA = await (await h.routes.memory.GET(new Request("https://vivian.example/api/memory"))).json();
  assert.equal(memA.memories.length, 1);
  assert.equal(memA.memories[0].memory, "User A likes matcha");
  const sumA = await (await h.routes.consolidate.GET(new Request("https://vivian.example/api/memory/consolidate"))).json();
  assert.equal(sumA.summary, "User A summary");

  await h.routes.memory.DELETE(
    new Request("https://vivian.example/api/memory", {
      method: "DELETE",
      body: JSON.stringify({ scope: "all" }),
    }),
  );
  assert.equal(h.db.tables.memories.filter((m) => m.user_key === "u-mem-a").length, 0);
});


function summaryFixtureRoute(method, payload) {
  return new Request("https://vivian.example/api/memory/consolidate", {
    method,
    ...(payload ? { body: JSON.stringify(payload) } : {}),
  });
}

test("refresh never replaces an owner's saved summary with an empty input or a model placeholder", async () => {
  let calls = 0;
  const h = createHarness({ fetch: async () => {
    calls++;
    return Response.json({ choices: [{ message: { content: "ยังไม่มีข้อมูลเพียงพอ" } }] });
  } });
  h.setUser({ id: "owner-a", email: "a@example.test" });
  const route = h.routes.consolidate;
  const original = "เฉพาะบัญชีเอ: ชื่อแมวทดสอบคือเมฆ";
  assert.equal((await route.PATCH(summaryFixtureRoute("PATCH", { summary: original }))).status, 200);
  for (const hasFacts of [false, true]) {
    if (hasFacts) h.db.tables.memories.push({ user_key: "owner-a", superseded: false, memory: "ชอบดูแมว", category: "preference", importance: 3 });
    const res = await route.POST(summaryFixtureRoute("POST"));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { summary: original, updated: false, reason: "insufficient-evidence" });
    assert.equal((await (await route.GET(summaryFixtureRoute("GET"))).json()).summary, original);
    assert.equal(res.headers.get("Cache-Control"), "private, no-store");
    assert.equal(calls, hasFacts ? 2 : 0);
  }
});

test("summary refresh treats a source outage as a failure, not evidence that memory is empty", async () => {
  let calls = 0;
  const h = createHarness({
    supabaseClient: (db) => ({ ...db, from(table) {
      if (table === "messages") {
        const q = db.from(table);
        q.then = (resolve, reject) => Promise.resolve({ data: null, error: { code: "PGRST000" } }).then(resolve, reject);
        return q;
      }
      return db.from(table);
    } }),
    fetch: async () => { calls++; return Response.json({}); },
  });
  h.setUser({ id: "owner-a", email: "a@example.test" });
  h.db.tables.conversations.push({ user_key: "owner-a", id: "thread-a" });
  const route = h.routes.consolidate;
  await route.PATCH(summaryFixtureRoute("PATCH", { summary: "Keep manually saved data" }));
  const res = await route.POST(summaryFixtureRoute("POST"));
  assert.equal(res.status, 503);
  assert.equal(calls, 0);
  assert.equal((await (await route.GET(summaryFixtureRoute("GET"))).json()).summary, "Keep manually saved data");
});

test("placeholder primary response falls through to a complete secondary summary", async () => {
  const calls = [];
  const h = createHarness({
    env: { GEMINI_API_KEY: "fixture-secondary" },
    fetch: async (url, init) => {
      assert.ok(init.signal instanceof AbortSignal);
      calls.push(String(url));
      if (String(url).includes("groq.com")) return Response.json({ choices: [{ message: { content: "ยังไม่มีข้อมูลเพียงพอ" } }] });
      assert.equal(String(url).includes("fixture-secondary"), false);
      return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [
        { thought: true, text: "do not store this" }, { text: "ชอบชา" },
      ] } }] });
    },
  });
  h.setUser({ id: "owner-a", email: "a@example.test" });
  h.db.tables.memories.push({ user_key: "owner-a", superseded: false, memory: "ชา", category: "preference", importance: 3 });
  const res = await h.routes.consolidate.POST(summaryFixtureRoute("POST"));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).summary, "ชอบชา");
  assert.equal(calls.length, 2);
});

test("provider failures and truncated generation never replace a previously saved summary", async () => {
  for (const outcome of ["unavailable", "truncated"]) {
    const h = createHarness({ fetch: async () => outcome === "unavailable"
      ? Response.json({ error: { message: "simulated provider failure" } }, { status: 503 })
      : Response.json({ choices: [{ finish_reason: "length", message: { content: "partial response" } }] })
    });
    const route = h.routes.consolidate;
    h.setUser({ id: "owner-a", email: "a@example.test" });
    await route.PATCH(summaryFixtureRoute("PATCH", { summary: "durable" }));
    h.db.tables.memories.push({ user_key: "owner-a", superseded: false, memory: "ชา", category: "preference", importance: 2 });
    assert.equal((await route.POST(summaryFixtureRoute("POST"))).status, 503);
    assert.equal((await (await route.GET(summaryFixtureRoute("GET"))).json()).summary, "durable");
  }
});

test("first summary refresh uses only this owner's eligible evidence and persists its generated result", async () => {
  const outputs = [];
  const h = createHarness({ fetch: async (_url, init) => {
    outputs.push(JSON.parse(init.body).messages[1].content);
    return Response.json({ choices: [{ message: { content: "ชอบสวนไผ่" } }] });
  } });
  h.setUser({ id: "owner-a", email: "a@example.test" });
  h.db.tables.conversations.push({ user_key: "owner-a", id: "a" }, { user_key: "owner-b", id: "b" });
  h.db.tables.messages.push(
    { conversation_id: "a", role: "user", content: "สถานที่โปรดคือสวนไผ่" },
    { conversation_id: "a", role: "user", content: "password: synthetic-only-secret" },
    { conversation_id: "a", role: "assistant", content: "assistant-only-evidence" },
    { conversation_id: "b", role: "user", content: "other-owner-should-never-appear" },
  );
  h.db.tables.memories.push(
    { user_key: "owner-a", memory: "legacy-retired-place", category: "preference", importance: 4, superseded: true },
    { user_key: "owner-a", superseded: false, memory: "superseded-old-place", category: "preference", importance: 4, superseded_by: 3 },
    { user_key: "owner-a", superseded: false, memory: "mood expired (124)", category: "general", importance: 1 },
  );
  const result = await h.routes.consolidate.POST(summaryFixtureRoute("POST", { userKey: "owner-b" }));
  assert.equal(result.status, 200);
  assert.equal((await result.json()).summary, "ชอบสวนไผ่");
  assert.equal(outputs.length, 1);
  assert.match(outputs[0], /สวนไผ่/);
  assert.doesNotMatch(outputs[0], /other-owner|assistant-only|synthetic-only-secret|superseded-old|legacy-retired|mood expired/);
  assert.equal((await (await h.routes.consolidate.GET(summaryFixtureRoute("GET"))).json()).summary, "ชอบสวนไผ่");
  h.setUser({ id: "owner-b", email: "b@example.test" });
  assert.equal((await (await h.routes.consolidate.GET(summaryFixtureRoute("GET"))).json()).summary, "");
});

test("in-flight generation cannot undo a newer manual edit, clear, or account reset", async () => {
  for (const action of ["edit", "clear", "reset"]) {
    let release, entered;
    const started = new Promise((resolve) => { entered = resolve; });
    const wait = new Promise((resolve) => { release = resolve; });
    const h = createHarness({ fetch: async () => {
      entered();
      await wait;
      return Response.json({ choices: [{ message: { content: "stale generated text" } }] });
    } });
    h.setUser({ id: "owner-a", email: "a@example.test" });
    h.db.tables.memories.push({ user_key: "owner-a", superseded: false, memory: "original evidence", category: "general", importance: 3 });
    const route = h.routes.consolidate;
    if (action !== "reset") await route.PATCH(summaryFixtureRoute("PATCH", { summary: "saved before refresh" }));
    const generation = route.POST(summaryFixtureRoute("POST"));
    await started;
    const expected = action === "edit" ? "newer manual edit" : "";
    if (action === "reset") {
      const reset = await h.routes.memory.DELETE(new Request("https://vivian.example/api/memory", {
        method: "DELETE", body: JSON.stringify({ scope: "all" }),
      }));
      assert.equal(reset.status, 200);
    } else {
      await route.PATCH(summaryFixtureRoute("PATCH", { summary: expected }));
    }
    release();
    assert.equal((await generation).status, 409, action);
    assert.equal((await (await route.GET(summaryFixtureRoute("GET"))).json()).summary, expected);
    if (action === "reset") assert.equal(h.db.tables.companion_state.length, 0);
  }
});

test("models, scenes, and storage/status enforce free, selected (512 MiB private), and sorachan (shared + full) tiers", async () => {
  const h = createHarness();

  // 1. Sorachan uploads a shared model
  h.setUser({ id: "u-sora", email: "suphloeksangko@gmail.com" });
  const soraBegin = await h.routes.models.POST(
    new Request("https://vivian.example/api/models", {
      method: "POST",
      body: JSON.stringify({ byteSize: 1000, manifests: [{ path: "witch.model3.json", name: "Witch" }] }),
    }),
  );
  assert.equal(soraBegin.status, 201);
  const soraModel = await soraBegin.json();
  assert.equal(soraModel.scope, "shared");
  await h.routes.modelItem.POST(
    new Request(`https://vivian.example/api/models/${soraModel.id}`, { method: "POST" }),
    { params: Promise.resolve({ id: soraModel.id }) },
  );

  // 2. Free user: GET /api/models & /api/storage/status & /api/scenes return free shapes; mutations return 403 TIER_REQUIRED
  h.setUser({ id: "u-free", email: "free@example.com" });
  const freeModels = await (await h.routes.models.GET(new Request("https://vivian.example/api/models"))).json();
  assert.deepEqual(freeModels, {
    userId: "u-free",
    tier: "free",
    cloudAllowed: false,
    sharedAllowed: false,
    models: [],
    usage: null,
    preference: null,
  });

  const freeStorage = await (await h.routes.storageStatus.GET(new Request("https://vivian.example/api/storage/status"))).json();
  assert.equal(freeStorage.cloudAllowed, false);
  assert.equal(freeStorage.tier, "free");
  assert.equal(freeStorage.r2, null);
  assert.equal(freeStorage.supabase, null);

  const freeModelUpload = await h.routes.models.POST(
    new Request("https://vivian.example/api/models", {
      method: "POST",
      body: JSON.stringify({ byteSize: 100, manifests: [{ path: "m.model3.json", name: "M" }] }),
    }),
  );
  assert.equal(freeModelUpload.status, 403);
  assert.equal((await freeModelUpload.json()).code, "TIER_REQUIRED");

  const freeSceneGet = await h.routes.scenes.GET(new Request("https://vivian.example/api/scenes"));
  assert.equal(freeSceneGet.status, 200);
  const freeSceneData = await freeSceneGet.json();
  assert.deepEqual(freeSceneData.scenes, []);
  assert.equal(freeSceneData.tier, "free");
  assert.equal(freeSceneData.cloudAllowed, false);

  const freePreset = await h.routes.scenePrefs.PATCH(
    new Request("https://vivian.example/api/scenes/preferences", {
      method: "PATCH",
      body: JSON.stringify({ preset: "night" }),
    }),
  );
  assert.equal(freePreset.status, 200);
  assert.equal((await freePreset.json()).preferences.preset, "night");

  const freeScenePost = await h.routes.scenes.POST(
    new Request("https://vivian.example/api/scenes", { method: "POST", body: "{}" }),
  );
  assert.equal(freeScenePost.status, 403);
  assert.equal((await freeScenePost.json()).code, "TIER_REQUIRED");

  const freePref = await h.routes.modelPref.PATCH(
    new Request("https://vivian.example/api/models/preference", {
      method: "PATCH",
      body: JSON.stringify({ modelId: `${soraModel.id}:witch.model3.json` }),
    }),
  );
  assert.equal(freePref.status, 403);
  assert.equal((await freePref.json()).code, "TIER_REQUIRED");

  const freeExpr = await h.routes.modelExpressions.PATCH(
    new Request(`https://vivian.example/api/models/${soraModel.id}/expressions`, {
      method: "PATCH",
      body: JSON.stringify({ manifestPath: "witch.model3.json", expressions: ["happy"] }),
    }),
    { params: Promise.resolve({ id: soraModel.id }) },
  );
  assert.equal(freeExpr.status, 403);
  assert.equal((await freeExpr.json()).code, "TIER_REQUIRED");

  const freeDeleteModel = await h.routes.modelItem.DELETE(
    new Request(`https://vivian.example/api/models/${soraModel.id}`, { method: "DELETE" }),
    { params: Promise.resolve({ id: soraModel.id }) },
  );
  assert.equal(freeDeleteModel.status, 403);
  assert.equal((await freeDeleteModel.json()).code, "TIER_REQUIRED");

  // 3. Selected user: sees own private models only (never Sorachan's shared model), 512 MiB cap, and personal storage status without global bucket totals
  h.db.tables.vivian_user_accounts.push({
    user_id: "u-sel",
    email: "selected@example.com",
    tier: "selected",
    legacy_claimed_at: null,
    created_at: "2026-11-23T00:00:00.000Z",
    updated_at: "2026-11-23T00:00:00.000Z",
  });
  h.setUser({ id: "u-sel", email: "selected@example.com" });

  const nearCap = 536870912 - 500;
  const selBegin = await h.routes.models.POST(
    new Request("https://vivian.example/api/models", {
      method: "POST",
      body: JSON.stringify({ byteSize: nearCap, manifests: [{ path: "mine.model3.json", name: "Mine" }] }),
    }),
  );
  assert.equal(selBegin.status, 201);
  const selModel = await selBegin.json();
  assert.equal(selModel.scope, "private");
  assert.equal(selModel.usage, null);
  await h.routes.modelItem.POST(
    new Request(`https://vivian.example/api/models/${selModel.id}`, { method: "POST" }),
    { params: Promise.resolve({ id: selModel.id }) },
  );

  // Exceeding 512 MiB personal cap fails with 403 STORAGE_QUOTA_EXCEEDED
  const overCap = await h.routes.models.POST(
    new Request("https://vivian.example/api/models", {
      method: "POST",
      body: JSON.stringify({ byteSize: 501, manifests: [{ path: "extra.model3.json", name: "Extra" }] }),
    }),
  );
  assert.equal(overCap.status, 403);
  assert.equal((await overCap.json()).code, "STORAGE_QUOTA_EXCEEDED");

  const selModels = await (await h.routes.models.GET(new Request("https://vivian.example/api/models"))).json();
  assert.equal(selModels.tier, "selected");
  assert.equal(selModels.cloudAllowed, true);
  assert.equal(selModels.sharedAllowed, false);
  assert.equal(selModels.usage, null);
  assert.equal(selModels.personalUsage.used, nearCap);
  assert.equal(selModels.personalUsage.limit, 536870912);
  assert.deepEqual(selModels.models.map((m) => m.id), [selModel.id]);

  const selStorage = await (await h.routes.storageStatus.GET(new Request("https://vivian.example/api/storage/status"))).json();
  assert.equal(selStorage.tier, "selected");
  assert.equal(selStorage.cloudAllowed, true);
  assert.equal(selStorage.usedBytes, nearCap);
  assert.equal(selStorage.personalLimitBytes, 536870912);
  assert.equal(selStorage.supabase, null);
  assert.equal(selStorage.r2.limitBytes, 536870912);

  // Selected user can create a private scene and receives signed image/thumbnail URLs
  const selSceneCreate = await h.routes.scenes.POST(
    new Request("https://vivian.example/api/scenes", { method: "POST" }),
  );
  assert.equal(selSceneCreate.status, 201);
  const createdScene = (await selSceneCreate.json()).scene;
  assert.match(createdScene.imageUrl, /[?&]token=/);
  assert.match(createdScene.thumbnailUrl, /[?&]token=/);

  // Unauthenticated GET /api/scenes/[id]/image without Authorization or valid token is rejected (401 AUTH_REQUIRED)
  const unauthNoToken = await h.routes.sceneImage.GET(
    new Request(`https://vivian.example/api/scenes/${createdScene.id}/image`),
    { params: Promise.resolve({ id: createdScene.id }) },
  );
  assert.equal(unauthNoToken.status, 401);
  assert.equal((await unauthNoToken.json()).code, "AUTH_REQUIRED");

  // Tampered or wrong-scene token is rejected (401 AUTH_REQUIRED)
  const badTokenImg = await h.routes.sceneImage.GET(
    new Request(`https://vivian.example/api/scenes/${createdScene.id}/image?token=tampered.token`),
    { params: Promise.resolve({ id: createdScene.id }) },
  );
  assert.equal(badTokenImg.status, 401);
  assert.equal((await badTokenImg.json()).code, "AUTH_REQUIRED");

  const otherSceneId = "00000000-0000-4000-8000-000000000099";
  const signedToken = new URL(createdScene.imageUrl, "https://vivian.example").searchParams.get("token");
  const wrongSceneTokenRes = await h.routes.sceneImage.GET(
    new Request(`https://vivian.example/api/scenes/${otherSceneId}/image?token=${encodeURIComponent(signedToken)}`),
    { params: Promise.resolve({ id: otherSceneId }) },
  );
  assert.equal(wrongSceneTokenRes.status, 401);

  // Signed imageUrl & thumbnailUrl work for <img> without Authorization header and stay private
  const signedImgRes = await h.routes.sceneImage.GET(
    new Request(`https://vivian.example${createdScene.imageUrl}`),
    { params: Promise.resolve({ id: createdScene.id }) },
  );
  assert.equal(signedImgRes.status, 200);
  assert.match(signedImgRes.headers.get("cache-control") ?? "", /^private/);

  const signedThumbRes = await h.routes.sceneImage.GET(
    new Request(`https://vivian.example${createdScene.thumbnailUrl}`),
    { params: Promise.resolve({ id: createdScene.id }) },
  );
  assert.equal(signedThumbRes.status, 200);

  // Authenticated GET /api/scenes/[id]/image as free returns 403 TIER_REQUIRED
  h.setUser({ id: "u-free", email: "free@example.com" });
  const authFreeImg = await h.routes.sceneImage.GET(
    new Request(`https://vivian.example/api/scenes/${createdScene.id}/image`, {
      headers: { authorization: "Bearer tok" },
    }),
    { params: Promise.resolve({ id: createdScene.id }) },
  );
  assert.equal(authFreeImg.status, 403);
  assert.equal((await authFreeImg.json()).code, "TIER_REQUIRED");

  // Another Selected user cannot fetch u-sel's scene via Bearer auth (404)
  h.db.tables.vivian_user_accounts.push({
    user_id: "u-sel-other",
    email: "selected-other@example.com",
    tier: "selected",
    legacy_claimed_at: null,
    created_at: "2026-11-23T00:00:00.000Z",
    updated_at: "2026-11-23T00:00:00.000Z",
  });
  h.setUser({ id: "u-sel-other", email: "selected-other@example.com" });
  const otherSelImg = await h.routes.sceneImage.GET(
    new Request(`https://vivian.example/api/scenes/${createdScene.id}/image`, {
      headers: { authorization: "Bearer tok" },
    }),
    { params: Promise.resolve({ id: createdScene.id }) },
  );
  assert.equal(otherSelImg.status, 404);

  // Downgrading u-sel to free immediately invalidates previously signed image tokens (403 TIER_REQUIRED)
  h.db.tables.vivian_user_accounts.find((a) => a.user_id === "u-sel").tier = "free";
  const downgradedImgRes = await h.routes.sceneImage.GET(
    new Request(`https://vivian.example${createdScene.imageUrl}`),
    { params: Promise.resolve({ id: createdScene.id }) },
  );
  assert.equal(downgradedImgRes.status, 403);
  assert.equal((await downgradedImgRes.json()).code, "TIER_REQUIRED");

  // 4. Sorachan sees both full global storage status and shared models
  h.setUser({ id: "u-sora", email: "suphloeksangko@gmail.com" });
  const soraModels = await (await h.routes.models.GET(new Request("https://vivian.example/api/models"))).json();
  assert.equal(soraModels.tier, "sorachan");
  assert.equal(soraModels.cloudAllowed, true);
  assert.equal(soraModels.sharedAllowed, true);
  assert.ok(soraModels.usage && soraModels.usage.live2d.limit === 8_000_000_000);
  assert.deepEqual(soraModels.models.map((m) => m.id), [soraModel.id]);

  const soraStorage = await (await h.routes.storageStatus.GET(new Request("https://vivian.example/api/storage/status"))).json();
  assert.equal(soraStorage.tier, "sorachan");
  assert.equal(soraStorage.cloudAllowed, true);
  assert.equal(soraStorage.r2.limitBytes, 8_000_000_000);
  assert.equal(soraStorage.supabase.usedBytes, 123456);
});

test("chat falls back immediately on a long upstream Retry-After", async () => {
  const calls = [];
  const h = createHarness({
    env: { GEMINI_API_KEY: "fixture-gemini" }, initialUser: { id: "u-fallback", email: "fallback@example.test" },
    fetch: async (url, init) => {
      assert.equal(typeof init.signal.aborted, "boolean");
      if (String(url).includes("groq.com")) {
        calls.push("groq");
        return Response.json({ error: "quota" }, { status: 429, headers: { "retry-after": "12" } });
      }
      if (String(url).includes(":generateContent")) {
        calls.push("gemini");
        return Response.json({ candidates: [{ content: { parts: [{ text: "backup reply" }] } }] });
      }
      throw new Error("Unexpected provider fixture");
    },
  });
  const response = await h.routes.chat.POST(new Request("https://vivian.example/api/chat", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "hello" }] }),
  }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).text, "backup reply");
  assert.deepEqual(calls, ["groq", "gemini"]);
});

test("provider Retry-After honors its advertised delay and the chat deadline", () => {
  const { chatRetryAt, chatRetryDelayMs } = load("../lib/chat-deadline.ts");
  const now = Date.UTC(2026, 11, 19, 12, 25, 0);
  assert.equal(chatRetryAt("18", now), now + 18_000);
  assert.equal(chatRetryAt(new Date(now + 3_000).toUTCString(), now), now + 3_000);
  assert.equal(chatRetryAt(new Date(now - 3_000).toUTCString(), now), now);
  for (const invalid of [null, "", "-1", "1e3", "reset", "9999999999999999"]) {
    assert.equal(chatRetryAt(invalid, now), undefined);
  }
  assert.equal(chatRetryDelayMs(now + 18_000, now + 43_000, now), 18_000);
  assert.equal(chatRetryDelayMs(now + 18_000, now + 43_000, now + 12_000), 6_000);
  assert.equal(chatRetryDelayMs(now + 18_000, now + 43_000, now + 22_000), 0);
  assert.equal(chatRetryDelayMs(now + 21_000, now + 43_000, now), null);
  assert.equal(chatRetryDelayMs(now + 18_000, now + 25_000, now), null);
  assert.equal(chatRetryDelayMs(undefined, now + 43_000, now), null);
});

test("a punctuation-only turn survives a Groq 429 when the configured fallback fails", async () => {
  const calls = [];
  const groqTimestamps = [];
  const h = createHarness({
    env: { GEMINI_API_KEY: "fixture-gemini" }, initialUser: { id: "u-retry", email: "retry@example.test" },
    fetch: async (url, init) => {
      if (String(url).includes("groq.com")) {
        calls.push("groq");
        groqTimestamps.push(performance.now());
        const messages = JSON.parse(init.body).messages;
        assert.equal(messages.at(-1).content, "...");
        if (groqTimestamps.length === 1) {
          return Response.json({ error: "fixture TPM" }, { status: 429, headers: {
            "retry-after": "1", "x-ratelimit-limit-tokens": "8000", "x-ratelimit-remaining-tokens": "1741",
          } });
        }
        return Response.json({ choices: [{ message: { content: "fixture reply" } }] });
      }
      if (String(url).includes(":streamGenerateContent")) {
        calls.push("gemini");
        return Response.json({ error: "fixture fallback cannot reply" }, { status: 503 });
      }
      throw new Error("Unexpected provider fixture");
    },
  });
  const response = await h.routes.chat.POST(new Request("https://vivian.example/api/chat", {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
    body: JSON.stringify({ messages: [{ role: "user", content: "..." }] }),
  }));
  const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
  const reply = events.find((event) => event.event === "reply");
  assert.equal(reply.status, 200);
  assert.equal(reply.data.text, "fixture reply");
  assert.equal(reply.data.chatQuota.used, 1);
  assert.equal(calls[0], "groq");
  assert.ok(calls.slice(1, -1).length > 0 && calls.slice(1, -1).every((entry) => entry === "gemini"));
  assert.equal(calls.at(-1), "groq");
  assert.equal(groqTimestamps.length, 2);
  assert.ok(groqTimestamps[1] - groqTimestamps[0] >= 950);
});

test("when Groq remains rate-limited, chat reports upstream wait in NDJSON and refunds the turn", async () => {
  let groqCalls = 0;
  const h = createHarness({
    initialUser: { id: "u-busy", email: "busy@example.test" },
    fetch: async () => {
      groqCalls += 1;
      return Response.json({ error: "fixture TPM" }, { status: 429, headers: { "retry-after": groqCalls === 1 ? "0" : "38" } });
    },
  });
  const response = await h.routes.chat.POST(new Request("https://vivian.example/api/chat", {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
    body: JSON.stringify({ language: "th", messages: [{ role: "user", content: "..." }] }),
  }));
  const [{ status, data }] = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(status, 503);
  assert.equal(data.code, "CHAT_UPSTREAM_BUSY");
  assert.equal(data.canRetry, true);
  assert.ok(data.retryAfterSeconds > 0 && data.retryAfterSeconds <= 38);
  assert.match(data.error, /ติดขีดจำกัดชั่วคราว/);
  assert.equal(groqCalls, 2);
  const account = await h.routes.account.GET(new Request("https://vivian.example/api/account"));
  assert.equal((await account.json()).chatQuota.used, 0);
});

test("chat does not retry an oversized wait or missing Retry-After", async () => {
  let groqCalls = 0;
  let retryAfter = "38";
  const h = createHarness({
    initialUser: { id: "u-wait-cap", email: "wait-cap@example.test" },
    fetch: async () => {
      groqCalls += 1;
      return Response.json({ error: "fixture TPM" }, { status: 429, headers: retryAfter ? { "retry-after": retryAfter } : {} });
    },
  });
  const req = () => new Request("https://vivian.example/api/chat", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ language: "en", messages: [{ role: "user", content: "..." }] }),
  });
  const first = await h.routes.chat.POST(req());
  assert.equal(first.status, 503);
  assert.equal((await first.json()).code, "CHAT_UPSTREAM_BUSY");
  assert.ok(Number(first.headers.get("Retry-After")) > 0);
  assert.equal(groqCalls, 1);
  retryAfter = "";
  const second = await h.routes.chat.POST(req());
  assert.equal(second.status, 503);
  assert.equal(second.headers.get("Retry-After"), null);
  assert.equal((await second.json()).retryAfterSeconds, undefined);
  assert.equal(groqCalls, 2);
});

test("cancelling chat stops a scheduled rate-limit retry", async () => {
  const abort = new AbortController();
  let groqCalls = 0;
  const h = createHarness({
    initialUser: { id: "u-stop-retry", email: "stop-retry@example.test" },
    fetch: async () => {
      groqCalls += 1;
      setTimeout(() => abort.abort(), 40);
      return Response.json({ error: "fixture TPM" }, { status: 429, headers: { "retry-after": "3" } });
    },
  });
  const response = await h.routes.chat.POST(new Request("https://vivian.example/api/chat", {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: abort.signal,
    body: JSON.stringify({ messages: [{ role: "user", content: "..." }] }),
  }));
  assert.equal(response.status, 499);
  assert.equal(groqCalls, 1);
  const account = await h.routes.account.GET(new Request("https://vivian.example/api/account"));
  assert.equal((await account.json()).chatQuota.used, 0);
});

test("retry waits for confirmed refund with a fresh client, then saves one paid reply under the same IDs", async () => {
  let failed = true;
  let refuseRefund = false;
  const h = createHarness({
    initialUser: { id: "u-safe-reply", email: "retry@example.test" },
    fetch: async () => {
      if (failed) {
        await new Promise((resolve) => setTimeout(resolve, refuseRefund ? 0 : 2_075));
        return Response.json({ error: "fixture provider offline" }, { status: 503 });
      }
      return Response.json({ choices: [{ message: { content: "Reply to the existing message" } }] });
    },
    supabaseClient: (db, signal) => ({
      ...db,
      rpc: (name, args) => (signal?.aborted || (refuseRefund && name === "vivian_refund_chat_quota"))
        ? Promise.resolve({ error: { message: "Fixture database timeout" } })
        : db.rpc(name, args),
    }),
  });
  const body = {
    conversationId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    conversationCreate: true, messages: [{ role: "user", content: "hello" }],
  };
  const request = (turn = body) => h.routes.chat.POST(new Request("https://vivian.example/api/chat", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(turn),
  }));
  const quotaUsed = async () => (await (await h.routes.account.GET(new Request("https://vivian.example/api/account"))).json()).chatQuota.used;
  const first = await request();
  assert.equal(first.status, 503);
  assert.equal((await first.json()).canRetry, true);
  assert.equal(await quotaUsed(), 0);
  failed = false;
  const retried = await request();
  assert.equal(retried.status, 200);
  assert.equal((await retried.json()).historySaved, true);
  assert.equal(await quotaUsed(), 1);
  assert.deepEqual(h.db.tables.messages.map((message) => message.client_message_id), [body.userMessageId, body.assistantMessageId]);

  const lookup = (id) => h.routes.conversations.GET(new Request("https://vivian.example/api/conversations?id=" + body.conversationId + "&reply=" + id));
  const stored = await lookup(body.assistantMessageId);
  assert.equal(stored.status, 200);
  assert.equal(stored.headers.get("cache-control"), "private, no-store");
  assert.equal((await stored.json()).reply.id, body.assistantMessageId);
  assert.equal((await (await lookup(body.userMessageId)).json()).reply, null);
  assert.equal((await (await lookup(randomUUID())).json()).reply, null);
  assert.equal((await lookup("invalid-id")).status, 400);

  failed = true;
  refuseRefund = true;
  const unconfirmed = await request({ ...body, userMessageId: randomUUID(), assistantMessageId: randomUUID() });
  assert.equal(unconfirmed.status, 503);
  assert.equal((await unconfirmed.json()).canRetry, false);
  assert.equal(await quotaUsed(), 2);
  assert.equal(h.db.tables.messages.length, 2);

  h.setUser({ id: "u-different-account", email: "other@example.test" });
  const hidden = await lookup(body.assistantMessageId);
  assert.equal(hidden.status, 404);
  assert.equal((await hidden.json()).reply, undefined);
});

test("chat reports a provider timeout and refunds an unanswered turn", async () => {
  const h = createHarness({
    initialUser: { id: "u-timeout", email: "timeout@example.test" },
    fetch: async () => { throw new DOMException("fixture", "TimeoutError"); },
  });
  const response = await h.routes.chat.POST(new Request("https://vivian.example/api/chat", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "hello" }] }),
  }));
  assert.equal(response.status, 504);
  const failure = await response.json();
  assert.equal(failure.code, "CHAT_TIMEOUT");
  assert.equal(failure.canRetry, true);
  const account = await h.routes.account.GET(new Request("https://vivian.example/api/account"));
  assert.equal((await account.json()).chatQuota.used, 0);
});

test("a fictional cat fact saved in memory reaches a brand-new Thai chat", async () => {
  const fact = "แมวชื่อโมจิ ชอบนอนบนกล่องสีฟ้า";
  const answer = "โมจิชอบนอนบนกล่องสีฟ้าค่ะ";
  const question = "จำได้ไหมว่าโมจิชอบนอนที่ไหน";
  let checked = false;
  const h = createHarness({ fetch: async (url, options) => {
    assert.match(String(url), /^https:\/\/api\.groq\.com\//);
    const body = JSON.parse(options.body);
    assert.equal(body.messages.at(-1).content, question);
    assert.ok(body.messages[0].content.includes(fact));
    checked = true;
    return Response.json({ choices: [{ message: { content: answer } }] });
  } });
  h.setUser({ id: "mochi-fixture", email: "mochi-fixture@example.invalid" });
  assert.equal((await h.routes.consolidate.PATCH(saveSummaryRequest(fact))).status, 200);
  const response = await h.routes.chat.POST(recallRequest(question));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).text, answer);
  assert.equal(checked, true);
});
