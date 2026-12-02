// deckwise-desktop-worktrees/courseware-par-A/packages/shared/src/types/models.ts
var THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max"
];
var SESSION_THINKING_LEVELS = [...THINKING_LEVELS, "omit"];
var MODEL_VENDOR_PREFIXES = /* @__PURE__ */ new Set([
  "amazon",
  "anthropic",
  "aws",
  "azure",
  "cohere",
  "deepseek",
  "deepseek-ai",
  "gemini",
  "google",
  "meta",
  "meta-llama",
  "minimax",
  "mistral",
  "moonshot",
  "moonshotai",
  "openai",
  "qwen",
  "tencent",
  "x-ai",
  "xai",
  "z-ai",
  "zai",
  "zhipuai"
]);
function stripRegion(value) {
  const at = value.indexOf("@");
  return at > 0 ? value.slice(0, at) : value;
}
function canonicalVendor(prefix) {
  if (prefix === "deepseek-ai") return "deepseek";
  if (prefix === "gemini") return "google";
  if (prefix === "x-ai") return "xai";
  if (prefix === "z-ai" || prefix === "zhipuai") return "zai";
  if (prefix === "moonshotai") return "moonshot";
  if (prefix === "meta-llama") return "meta";
  if (prefix === "aws") return "amazon";
  return prefix;
}
function extractKnownVendor(id) {
  const parts = id.split("/");
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (MODEL_VENDOR_PREFIXES.has(part)) return canonicalVendor(part);
  }
  const lastPart = parts[parts.length - 1];
  for (const prefix of MODEL_VENDOR_PREFIXES) {
    if (lastPart === prefix || lastPart.startsWith(`${prefix}-`) || lastPart.startsWith(`${prefix}.`)) {
      return canonicalVendor(prefix);
    }
  }
  return void 0;
}
function normalizedMatch(left, right) {
  const leftVendor = extractKnownVendor(left);
  const rightVendor = extractKnownVendor(right);
  if (leftVendor && rightVendor && leftVendor !== rightVendor) return false;
  if (left === right) return true;
  if (left.endsWith(`/${right}`) || right.endsWith(`/${left}`)) return true;
  for (const separator of ["-", "."]) {
    for (const prefix of MODEL_VENDOR_PREFIXES) {
      if (left === `${prefix}${separator}${right}`) return true;
      if (right === `${prefix}${separator}${left}`) return true;
    }
  }
  return false;
}
function modelIdsMatch(candidate, requested) {
  const left = candidate.trim().toLowerCase();
  const right = requested.trim().toLowerCase();
  if (!left || !right) return false;
  if (left.includes("@") && right.includes("@") && left !== right) return false;
  return normalizedMatch(stripRegion(left), stripRegion(right));
}

// deckwise-desktop-worktrees/courseware-par-A/packages/shared/src/thinking-levels.ts
function enablesReasoning(levels) {
  return Boolean(levels?.some((level) => level !== "off"));
}
function highestSupportedThinkingLevel(levels) {
  const supported = new Set(levels ?? []);
  for (let index = THINKING_LEVELS.length - 1; index >= 0; index -= 1) {
    const level = THINKING_LEVELS[index];
    if (supported.has(level)) return level;
  }
  return "off";
}
function nearestSupportedThinkingLevel(requested, levels) {
  const supported = new Set(levels ?? []);
  if (supported.size === 0) return "off";
  if (supported.has(requested)) return requested;
  const requestedIndex = THINKING_LEVELS.indexOf(requested);
  for (let index = requestedIndex; index < THINKING_LEVELS.length; index += 1) {
    const candidate = THINKING_LEVELS[index];
    if (supported.has(candidate)) return candidate;
  }
  for (let index = requestedIndex - 1; index >= 0; index -= 1) {
    const candidate = THINKING_LEVELS[index];
    if (supported.has(candidate)) return candidate;
  }
  return "off";
}
function initialThinkingLevelForBindingInternal(binding, fallbackLevels, defaultToOff = false) {
  const enabled = binding?.thinkingLevels ?? fallbackLevels;
  const stored = binding?.defaultThinkingLevel;
  if (stored === "omit") return enablesReasoning(enabled) ? "omit" : "off";
  if (stored != null) return nearestSupportedThinkingLevel(stored, enabled);
  return defaultToOff ? "off" : highestSupportedThinkingLevel(enabled);
}
function initialThinkingLevelForBinding(binding, fallbackLevels) {
  return initialThinkingLevelForBindingInternal(binding, fallbackLevels);
}
function publishedThinkingLevels(model) {
  if (!model) return [];
  if (model.reasoning === false) return [];
  const published = new Set(model.supportedThinkingLevels ?? []);
  if (published.size === 0 && model.thinkingLevelMap) {
    for (const [level, value] of Object.entries(model.thinkingLevelMap)) {
      if (value !== null && value !== void 0) published.add(level);
    }
  }
  if (published.size === 0) {
    return model.reasoning === true ? ["low", "medium", "high"] : [];
  }
  return THINKING_LEVELS.filter((level) => published.has(level));
}

// deckwise-desktop-worktrees/courseware-par-A/packages/shared/src/model-catalog.ts
function modelMatchesFilter(model, filter) {
  switch (filter) {
    case "reasoning":
      return model.reasoning === true || (model.supportedThinkingLevels?.length ?? 0) > 0;
    case "vision":
      return model.capabilities.includes("vision") || (model.modalities?.input?.includes("image") ?? false);
    case "tools":
      return model.toolCall === true || model.capabilities.includes("tools");
    case "attachments":
      return model.attachment === true || model.capabilities.includes("attachments");
    case "pdf":
      return model.capabilities.includes("pdf") || (model.modalities?.input?.includes("pdf") ?? false);
    default:
      return false;
  }
}
function bindingSupportsImages(binding, model) {
  if (typeof binding?.supportsImages === "boolean") return binding.supportsImages;
  return model ? modelMatchesFilter(model, "vision") : false;
}
var THINKING_ORDER = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max"
];
function sortThinkingLevels(levels) {
  return [...new Set(levels)].sort(
    (left, right) => THINKING_ORDER.indexOf(left) - THINKING_ORDER.indexOf(right)
  );
}
var CATALOG_DEFAULT_CONTEXT_WINDOW = 128e3;
var CATALOG_DEFAULT_MAX_TOKENS = 8192;
function bindingFromModelInfo(model) {
  const thinkingLevels = sortThinkingLevels(publishedThinkingLevels(model));
  return {
    id: model.modelId,
    contextWindow: model.contextWindow || model.limit?.context || CATALOG_DEFAULT_CONTEXT_WINDOW,
    // The snapshot is a catalog value, not a user answer: a later models.dev
    // correction still reaches this binding.
    contextWindowSource: "catalog",
    maxTokens: model.maxTokens || model.limit?.output || CATALOG_DEFAULT_MAX_TOKENS,
    maxTokensSource: "catalog",
    thinkingLevels,
    defaultThinkingLevel: thinkingLevels.includes("medium") ? "medium" : thinkingLevels[0] ?? null,
    ...model.thinkingProtocol ? { thinkingProtocol: model.thinkingProtocol } : {},
    // Absent overrides keep following models.dev, so a catalog correction still
    // reaches an already saved binding.
    supportsImages: null,
    supportsDocuments: null
  };
}
function bindingForCustomModel(id) {
  return {
    id: id.trim(),
    // An unpublished model has no catalog value to inherit yet, so the seed
    // stays catalog-sourced: if models.dev describes the id later, the window
    // it publishes takes over.
    contextWindow: CATALOG_DEFAULT_CONTEXT_WINDOW,
    contextWindowSource: "catalog",
    maxTokens: CATALOG_DEFAULT_MAX_TOKENS,
    maxTokensSource: "catalog",
    thinkingLevels: [],
    defaultThinkingLevel: null,
    supportsImages: null,
    supportsDocuments: null
  };
}
function trimFraction(value) {
  if (!value.includes(".")) return value;
  return value.replace(/0+$/, "").replace(/\.$/, "");
}
function formatCompactTokenCount(tokens) {
  if (tokens < 1e3) return String(tokens);
  const thousands = tokens / 1e3;
  if (Number(thousands.toFixed(1)) < 1e3) {
    return `${trimFraction(thousands.toFixed(1))}K`;
  }
  return `${trimFraction((tokens / 1e6).toFixed(2))}M`;
}
function formatTokenCount(tokens) {
  if (!tokens || tokens <= 0) return "\u2014";
  return formatCompactTokenCount(tokens);
}

// deckwise-desktop-worktrees/courseware-par-A/apps/desktop/src/lib/composer-models.ts
function composerProviderDisplayName(provider) {
  return provider.oauthAccountLabel?.trim() || provider.name.trim();
}
function composerProviderSearchText(provider) {
  const displayName = composerProviderDisplayName(provider);
  const providerName = provider.name.trim();
  return displayName === providerName ? displayName : `${displayName} ${providerName}`;
}
function configuredModelIds(provider) {
  const ids = (provider.models ?? []).map((binding) => binding.id.trim()).filter(Boolean);
  if (ids.length > 0) return [...new Set(ids)];
  const legacyId = provider.defaultModelId?.trim();
  return legacyId ? [legacyId] : [];
}
function composerModelsForProvider(provider, discovered) {
  return configuredModelIds(provider).map((modelId) => {
    const metadata = (discovered ?? []).find(
      (model) => modelIdsMatch(model.modelId, modelId)
    );
    const row = metadata ? { ...metadata, modelId, providerId: provider.id, capabilities: metadata.capabilities ?? ["text"] } : {
      modelId,
      displayName: modelId,
      providerId: provider.id,
      capabilities: ["text"],
      source: "user"
    };
    const displayName = composerModelDisplayName(provider, modelId, row.displayName);
    return displayName === row.displayName ? row : { ...row, displayName };
  });
}
function composerModelDisplayName(provider, modelId, fallback) {
  const alias = composerModelBinding(provider, modelId)?.alias?.trim();
  return alias || fallback?.trim() || modelId;
}
function composerModelBinding(provider, modelId) {
  const normalizedModelId = modelId.trim().toLowerCase();
  const bindings = provider.models ?? [];
  return bindings.find((candidate) => candidate.id.trim().toLowerCase() === normalizedModelId) ?? bindings.find((candidate) => modelIdsMatch(candidate.id, modelId));
}
function composerModelBadges(model, provider) {
  const badges = [];
  if (modelMatchesFilter(model, "reasoning")) badges.push("reasoning");
  const binding = provider ? composerModelBinding(provider, model.modelId) : void 0;
  if (bindingSupportsImages(binding, model)) badges.push("vision");
  return badges;
}
function composerModelMatchesQuery(model, providerName, query) {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const haystacks = [
    model.modelId,
    model.displayName ?? "",
    model.family ?? "",
    providerName
  ];
  return haystacks.some((value) => value.toLowerCase().includes(needle));
}

// deckwise-desktop-worktrees/courseware-par-A/packages/shared/src/provider-presets.ts
var OPENCODE_GO_API_STYLE = "opencode_go";
var OPENCODE_GO_NAME = "OpenCode Go";
var OPENCODE_GO_BASE_URL = "https://opencode.ai/zen/go/v1";
var NAMED_ENDPOINT_PRESETS = [
  {
    id: "openai",
    vendorKey: "openai",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    apiStyle: "responses",
    labelKey: "settings.presetOpenai"
  },
  {
    id: "anthropic",
    vendorKey: "anthropic",
    name: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    apiStyle: "anthropic_messages",
    labelKey: "settings.presetAnthropic"
  },
  {
    id: "google",
    vendorKey: "google",
    name: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    apiStyle: "google_generative_ai",
    labelKey: "settings.presetGoogle",
    aliases: ["gemini"]
  },
  {
    id: "openrouter",
    vendorKey: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetOpenrouter"
  },
  {
    id: "groq",
    vendorKey: "groq",
    name: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetGroq"
  },
  {
    id: "xai",
    vendorKey: "xai",
    name: "xAI",
    baseUrl: "https://api.x.ai/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetXai"
  },
  {
    id: "mistral",
    vendorKey: "mistral",
    name: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetMistral"
  },
  {
    id: "togetherai",
    vendorKey: "togetherai",
    name: "Together AI",
    baseUrl: "https://api.together.xyz/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetTogether",
    aliases: ["together"]
  },
  {
    id: "fireworks-ai",
    vendorKey: "fireworks-ai",
    name: "Fireworks",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetFireworks",
    aliases: ["fireworks"]
  },
  {
    id: OPENCODE_GO_API_STYLE,
    vendorKey: "opencode-go",
    name: OPENCODE_GO_NAME,
    baseUrl: OPENCODE_GO_BASE_URL,
    apiStyle: OPENCODE_GO_API_STYLE,
    labelKey: "settings.apiStyleOpenCodeGo"
  },
  {
    id: "zai",
    vendorKey: "zai",
    name: "Z.AI",
    baseUrl: "https://api.z.ai/api/paas/v4",
    apiStyle: "chat_completions",
    labelKey: "settings.presetZaiApi",
    zhipuCompat: true
  },
  {
    id: "zai-coding-plan",
    vendorKey: "zai-coding-plan",
    name: "Z.AI Coding Plan",
    baseUrl: "https://api.z.ai/api/coding/paas/v4",
    apiStyle: "chat_completions",
    labelKey: "settings.presetZaiCodingPlan",
    zhipuCompat: true
  },
  {
    id: "deepseek",
    vendorKey: "deepseek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    apiStyle: "chat_completions",
    labelKey: "settings.presetDeepseek"
  },
  {
    id: "alibaba-cn",
    vendorKey: "alibaba-cn",
    name: "Alibaba (China)",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetAlibabaCn",
    aliases: ["dashscope", "qwen"]
  },
  {
    id: "moonshotai-cn",
    vendorKey: "moonshotai-cn",
    name: "Moonshot AI (China)",
    baseUrl: "https://api.moonshot.cn/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetMoonshotCn",
    aliases: ["moonshot"]
  },
  {
    id: "zhipuai",
    vendorKey: "zhipuai",
    name: "Zhipu AI",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    apiStyle: "chat_completions",
    labelKey: "settings.presetZhipuApi",
    aliases: ["zhipu", "bigmodel"],
    zhipuCompat: true
  },
  {
    id: "zhipuai-coding-plan",
    vendorKey: "zhipuai-coding-plan",
    name: "Zhipu AI Coding Plan",
    baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
    apiStyle: "chat_completions",
    labelKey: "settings.presetZhipuCodingPlan",
    aliases: ["zai-coding-cn"],
    zhipuCompat: true
  },
  {
    id: "siliconflow-cn",
    vendorKey: "siliconflow-cn",
    name: "SiliconFlow (China)",
    baseUrl: "https://api.siliconflow.cn/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetSiliconflowCn"
  },
  {
    id: "volcengine",
    vendorKey: "volcengine",
    name: "Volcengine Ark",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    apiStyle: "chat_completions",
    labelKey: "settings.presetVolcengine",
    aliases: ["doubao", "ark"]
  },
  {
    id: "minimax-cn",
    vendorKey: "minimax-cn",
    name: "MiniMax",
    baseUrl: "https://api.minimaxi.com/anthropic/v1",
    apiStyle: "anthropic_messages",
    labelKey: "settings.presetMinimaxCn",
    aliases: ["minimax"]
  },
  {
    id: "minimax-cn-openai",
    vendorKey: "minimax-cn",
    name: "MiniMax (OpenAI)",
    baseUrl: "https://api.minimaxi.com/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetMinimaxCnOpenai",
    aliases: ["minimax-openai", "minimax-compatible"]
  },
  {
    id: "stepfun-plan",
    vendorKey: "stepfun-step-plan",
    name: "StepFun Plan",
    baseUrl: "https://api.stepfun.com/step_plan/v1",
    apiStyle: "anthropic_messages",
    labelKey: "settings.presetStepfunPlan"
  },
  {
    id: "xiaomi",
    vendorKey: "xiaomi",
    name: "Xiaomi",
    baseUrl: "https://api.xiaomimimo.com/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetXiaomi",
    aliases: ["mimo", "xiaomimimo"]
  },
  {
    id: "kimi-for-coding",
    vendorKey: "kimi-for-coding",
    name: "Kimi For Coding",
    baseUrl: "https://api.kimi.com/coding/v1",
    apiStyle: "anthropic_messages",
    labelKey: "settings.presetKimiCoding",
    aliases: ["kimi-coding", "kimi"]
  },
  {
    id: "ant-ling",
    vendorKey: "ant-ling",
    name: "Ant Ling",
    baseUrl: "https://api.ant-ling.com/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetAntLing"
  },
  {
    id: "baseten",
    vendorKey: "baseten",
    name: "Baseten",
    baseUrl: "https://inference.baseten.co/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetBaseten"
  },
  {
    id: "cerebras",
    vendorKey: "cerebras",
    name: "Cerebras",
    baseUrl: "https://api.cerebras.ai/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetCerebras"
  },
  {
    id: "huggingface",
    vendorKey: "huggingface",
    name: "Hugging Face",
    baseUrl: "https://router.huggingface.co/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetHuggingface",
    aliases: ["hugging-face", "hf"]
  },
  {
    id: "meta",
    vendorKey: "meta",
    name: "Meta",
    baseUrl: "https://api.meta.ai/v1",
    apiStyle: "responses",
    labelKey: "settings.presetMeta"
  },
  {
    id: "minimax",
    vendorKey: "minimax",
    name: "MiniMax (International)",
    baseUrl: "https://api.minimax.io/anthropic/v1",
    apiStyle: "anthropic_messages",
    labelKey: "settings.presetMinimaxIntl"
  },
  {
    id: "moonshotai",
    vendorKey: "moonshotai",
    name: "Moonshot AI (International)",
    baseUrl: "https://api.moonshot.ai/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetMoonshotIntl"
  },
  {
    id: "nvidia",
    vendorKey: "nvidia",
    name: "NVIDIA",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetNvidia",
    aliases: ["nim"]
  },
  {
    id: "opencode",
    vendorKey: "opencode",
    name: "OpenCode Zen",
    baseUrl: "https://opencode.ai/zen/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetOpenCodeZen",
    aliases: ["opencode-zen"]
  },
  {
    id: "vercel",
    vendorKey: "vercel",
    name: "Vercel AI Gateway",
    baseUrl: "https://ai-gateway.vercel.sh/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetVercelGateway",
    aliases: ["vercel-ai-gateway"]
  },
  {
    id: "alibaba-token-plan",
    vendorKey: "alibaba-token-plan",
    name: "Qwen Token Plan",
    baseUrl: "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetAlibabaTokenPlan",
    aliases: ["qwen-token-plan", "qwen-token-plan-individual"]
  },
  {
    id: "alibaba-token-plan-cn",
    vendorKey: "alibaba-token-plan-cn",
    name: "Qwen Token Plan (China)",
    baseUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetAlibabaTokenPlanCn",
    aliases: ["qwen-token-plan-cn"]
  },
  {
    id: "xiaomi-token-plan-cn",
    vendorKey: "xiaomi-token-plan-cn",
    name: "Xiaomi Token Plan (China)",
    baseUrl: "https://token-plan-cn.xiaomimimo.com/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetXiaomiTokenPlanCn"
  },
  {
    id: "xiaomi-token-plan-ams",
    vendorKey: "xiaomi-token-plan-ams",
    name: "Xiaomi Token Plan (Europe)",
    baseUrl: "https://token-plan-ams.xiaomimimo.com/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetXiaomiTokenPlanAms"
  },
  {
    id: "xiaomi-token-plan-sgp",
    vendorKey: "xiaomi-token-plan-sgp",
    name: "Xiaomi Token Plan (Singapore)",
    baseUrl: "https://token-plan-sgp.xiaomimimo.com/v1",
    apiStyle: "chat_completions",
    labelKey: "settings.presetXiaomiTokenPlanSgp"
  }
];
var ZHIPU_ENDPOINT_PRESETS = NAMED_ENDPOINT_PRESETS.filter(
  (preset) => preset.zhipuCompat
);

// deckwise-desktop-worktrees/courseware-par-A/apps/desktop/src/lib/session-thinking.ts
var THINKING_LEVELS2 = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max"
];
function providerThinkingLevels(provider) {
  if (!provider?.supportsReasoning) return [];
  const declared = new Set(
    Array.isArray(provider.supportedThinkingLevels) ? provider.supportedThinkingLevels : []
  );
  return THINKING_LEVELS2.filter((level) => declared.has(level));
}

// deckwise-desktop-worktrees/courseware-par-A/apps/desktop/src/features/chat/composer/model.ts
var THINKING_LEVELS3 = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max"
];
function thinkingLevelForProvider(provider, current) {
  const available = providerThinkingLevels(provider);
  if (!provider?.supportsReasoning) return "off";
  if (current === "omit") return current;
  if (available.includes(current)) return current;
  const requestedIndex = THINKING_LEVELS3.indexOf(current);
  for (let index = requestedIndex; index < THINKING_LEVELS3.length; index += 1) {
    const candidate = THINKING_LEVELS3[index];
    if (available.includes(candidate)) return candidate;
  }
  for (let index = requestedIndex - 1; index >= 0; index -= 1) {
    const candidate = THINKING_LEVELS3[index];
    if (available.includes(candidate)) return candidate;
  }
  return "off";
}
function thinkingProviderForModel(provider, modelId, modelCatalog) {
  if (!provider || !modelId) return provider;
  const model = modelCatalog?.find((candidate) => modelIdsMatch(candidate.modelId, modelId));
  if (!model) return provider;
  const binding = provider.models.find(
    (candidate) => modelIdsMatch(candidate.id, model.modelId)
  );
  const configuredLevels = binding ? THINKING_LEVELS3.filter((level) => binding.thinkingLevels.includes(level)) : void 0;
  const supportsReasoning = configuredLevels ? configuredLevels.some((level) => level !== "off") : model.reasoning === true || model.capabilities.includes("reasoning");
  return {
    ...provider,
    supportsReasoning,
    supportedThinkingLevels: configuredLevels ?? model.supportedThinkingLevels ?? provider.supportedThinkingLevels
  };
}
export {
  NAMED_ENDPOINT_PRESETS,
  bindingForCustomModel,
  bindingFromModelInfo,
  composerModelBadges,
  composerModelBinding,
  composerModelMatchesQuery,
  composerModelsForProvider,
  composerProviderDisplayName,
  composerProviderSearchText,
  formatTokenCount,
  initialThinkingLevelForBinding,
  modelIdsMatch,
  thinkingLevelForProvider,
  thinkingProviderForModel
};
