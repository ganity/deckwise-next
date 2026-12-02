import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createModels, createProvider } from "@earendil-works/pi-ai/models";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { fauxAssistantMessage, fauxToolCall, fauxProvider } from "@earendil-works/pi-ai/providers/faux";

const MANAGED_BASE_URL = "https://trainwise.efrobot.com/llm-ha/v1";
const MANAGED_MODEL_ID = "deepseek-v4-1-flash";

function textOf(message) {
  if (typeof message?.content === "string") return message.content;
  return (message?.content ?? []).filter((part) => part.type === "text").map((part) => part.text).join("\n");
}

export async function managedAccessToken() {
  if (process.env.DECKWISE_NEXT_API_KEY) return process.env.DECKWISE_NEXT_API_KEY;
  // Read the access token DeckWise already publishes for its local runtime. Never refresh or copy it.
  const file = await readFile(join(homedir(), ".ppt-master/.env"), "utf8");
  const block = file.split("# BEGIN DECKWISE MANAGED IMAGE RUNTIME")[1]?.split("# END DECKWISE MANAGED IMAGE RUNTIME")[0];
  const values = Object.fromEntries((block ?? "").split(/\r?\n/).flatMap((line) => {
    const match = /^([A-Z_]+)=(.*)$/.exec(line);
    return match ? [[match[1], match[2].trim()]] : [];
  }));
  if (values.OPENAI_BASE_URL?.replace(/\/$/, "") !== MANAGED_BASE_URL) throw new Error("Managed token endpoint differs; supply an explicit prototype API key instead");
  const key = values.OPENAI_API_KEY;
  if (!key) throw new Error("No managed access token; sign in using DeckWise or provide DECKWISE_NEXT_API_KEY");
  let expires;
  try { expires = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8")).exp; } catch { /* Server validates opaque tokens. */ }
  if (Number.isFinite(expires) && expires * 1000 <= Date.now()) throw new Error("Managed access token expired; sign in using DeckWise. Prototype does not refresh its login");
  return key;
}

export async function createAgentModels() {
  const mode = process.env.DECKWISE_NEXT_MODEL_MODE ?? "faux";
  const models = createModels();
  if (mode === "managed") {
    const baseUrl = new URL(process.env.DECKWISE_NEXT_BASE_URL ?? MANAGED_BASE_URL);
    if (baseUrl.protocol !== "https:" || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) throw new Error("Managed model requires a clean HTTPS base URL");
    if (baseUrl.href.replace(/\/$/, "") !== MANAGED_BASE_URL && !process.env.DECKWISE_NEXT_API_KEY) throw new Error("An explicit API key is required for another endpoint");
    await managedAccessToken();
    const modelId = process.env.DECKWISE_NEXT_MODEL_ID ?? MANAGED_MODEL_ID;
    /** @type {import("@earendil-works/pi-ai").Model<"openai-responses">} */
    const model = {
      id: modelId, name: "DeckWise AI", provider: "deckwise-managed", api: "openai-responses",
      baseUrl: baseUrl.href.replace(/\/$/, ""), reasoning: false, input: ["text"],
      contextWindow: 128_000, maxTokens: 2048,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    };
    models.setProvider(createProvider({
      id: model.provider, name: model.name, baseUrl: model.baseUrl, models: [model],
      auth: { apiKey: { name: "DeckWise access token (read-only)", resolve: async () => ({ auth: { apiKey: await managedAccessToken() } }) } },
      api: openAIResponsesApi(),
    }));
    return { models, reference: { provider: model.provider, modelId },
      info: { mode, modelId, provider: model.provider, api: model.api, baseUrl: model.baseUrl, costsKnown: false } };
  }
  if (mode !== "faux") throw new Error("DECKWISE_NEXT_MODEL_MODE must be faux or managed");
  const faux = fauxProvider({ models: [{ id: "deckwise-demo", contextWindow: 128_000, maxTokens: 1_000 }], tokensPerSecond: 40 });
  models.setProvider(faux.provider);
  function demoReply(transcript) {
    faux.appendResponses([demoReply]);
    if (transcript.messages.at(-1)?.role === "toolResult") {
      const result = transcript.messages.at(-1);
      const request=textOf(transcript.messages.findLast(message=>message.role==='user'));
      const nativeAdd=/^原版添加文字[:：]\s*([\s\S]+)$/.exec(request);
      if(request==='原版直接渐隐'&&result.toolName==='ppt_get_presentation_text'&&!result.isError){const context=JSON.parse(textOf(result)).context;if(!context.capabilities.some(item=>item.name==='set_slide_fade'))return fauxAssistantMessage('渐隐能力不可用');return fauxAssistantMessage(fauxToolCall('ppt_set_slide_fade',{editGeneration:context.editGeneration},{id:randomUUID()}),{stopReason:'toolUse'});}
      if(request==='原版直接渐隐'&&result.toolName==='ppt_set_slide_fade'&&!result.isError)return fauxAssistantMessage('渐隐已验证');
      if(nativeAdd&&result.toolName==='ppt_get_presentation_text'&&!result.isError){
        const generation=JSON.parse(textOf(result)).context.editGeneration;
        return fauxAssistantMessage(fauxToolCall('ppt_add_slide_text',{text:nativeAdd[1],editGeneration:generation},{id:randomUUID()}),{stopReason:'toolUse'});
      }
      if(nativeAdd&&result.toolName==='ppt_add_slide_text'&&!result.isError)return fauxAssistantMessage('WiseOffice 执行结果：verified');
      if (["Read","Task"].includes(result.toolName)) return fauxAssistantMessage(textOf(result));
      if (result.toolName?.startsWith("ppt_")) return fauxAssistantMessage(`${result.isError ? "操作未完成" : "WiseOffice 执行结果"}：${textOf(result)}`);
      return fauxAssistantMessage(`演示课件保留 8 页正文，Quiz 和互动页另计。当前仅查询示例状态，没有修改课件。你的要求：${textOf(transcript.messages.findLast((message) => message.role === "user"))}`);
    }
    const text = textOf(transcript.messages.findLast((message) => message.role === "user"));
    const delegated=/^委托 (\S+) ([\s\S]+)$/.exec(text);if(delegated)return fauxAssistantMessage(fauxToolCall("Task",{agentId:delegated[1],task:delegated[2]},{id:randomUUID()}),{stopReason:"toolUse"});
    const file=/^读取文件 (.+)$/.exec(text);if(file)return fauxAssistantMessage(fauxToolCall("Read",{path:file[1]},{id:randomUUID()}),{stopReason:"toolUse"});
    if (/^生成淡入候选$/.test(text)) return fauxAssistantMessage(fauxToolCall("ppt_propose_page_fade", {}, { id: randomUUID() }), { stopReason: "toolUse" });
    if(/^原版添加文字[:：]/.test(text))return fauxAssistantMessage(fauxToolCall('ppt_get_presentation_text',{}, {id:randomUUID()}),{stopReason:'toolUse'});
    if(text==='原版直接渐隐')return fauxAssistantMessage(fauxToolCall('ppt_get_presentation_text',{}, {id:randomUUID()}),{stopReason:'toolUse'});
    const narration=/^生成本页讲解词[:：]\s*([\s\S]+)$/.exec(text);
    if(narration)return fauxAssistantMessage(fauxToolCall("ppt_propose_page_narration",{instruction:narration[1]},{id:randomUUID()}),{stopReason:"toolUse"});
    const add = /^添加文字[:：]\s*([\s\S]+)$/.exec(text);
    if (add) return fauxAssistantMessage(fauxToolCall("ppt_add_text", { text: add[1] }, { id: randomUUID() }), { stopReason: "toolUse" });
    if (/^读取\s*PPT$/i.test(text)) return fauxAssistantMessage(fauxToolCall("ppt_get_text", {}, { id: randomUUID() }), { stopReason: "toolUse" });
    return fauxAssistantMessage(fauxToolCall("courseware_workflow_get", {}, { id: randomUUID() }), { stopReason: "toolUse" });
  }
  faux.setResponses([demoReply]);
  return { models, reference: { provider: "faux", modelId: "deckwise-demo" }, info: { mode, provider: "faux", modelId: "deckwise-demo" } };
}
