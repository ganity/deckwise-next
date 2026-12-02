import { expect, open, test } from "nsh/test";

const stateUrl = "http://127.0.0.1:8791/api/state";
const inputUrl = "http://127.0.0.1:8791/api/input";
const initial = {
  entries: [] as { id: string; role: string; text: string; toolName?: string }[], busy: false, failure: null,
  model: { mode: "faux", modelId: "demo" }, editor: { ready: false, connected: false, failure: "" },
};

test("chat sends once, shows tool details and preserves the DeckWise shell across sizes", async () => {
  let state = { ...initial };
  const app = await open("./LegacyChat.tsx", { width: 1440, height: 900, network: {
    [stateUrl]: () => ({ body: state }),
    [`POST ${inputUrl}`]: (request) => {
      const input = JSON.parse(request.body ?? "{}");
      state = { ...initial, entries: [
        { id: "user", role: "user", text: input.text },
        { id: "tool", role: "toolResult", toolName: "ppt_get_text", text: '{"totalSlides":12}' },
        { id: "answer", role: "assistant", text: "这份课件共有 **12 页**。" },
      ] };
      return { status: 202, body: { submissionId: input.requestId } };
    },
  } });
  await app.waitFor("text:模拟模型");
  await app.screenshot(".tools/results/chat-pages-home.png");
  expect(app.enabled("label:发送")).toBe(false);
  await app.press("text:课堂讲解");
  expect(app.value("label:消息")).toContain("认识分数");
  await app.clear("label:消息");
  await app.type("label:消息", "读取PPT");
  await app.press("label:发送");
  await app.waitFor("text:已读取 12 页课件");
  expect(app.requests().filter((request) => request.method === "POST").length).toBe(1);
  await app.press("label:读取课件详情");
  expect(app.texts()).toContain('{"totalSlides":12}');
  await app.screenshot(".tools/results/chat-pages-conversation.png");

  expect(app.requests().filter((request) => request.method === "POST").length).toBe(1);
  await app.setViewport(390, 844);
  expect(app.shows("text:项目")).toBe(false);
  expect(app.shows("label:消息")).toBe(true);
  await app.press("label:切换导航");
  expect(app.shows("text:项目")).toBe(true);
  await app.press("label:切换导航");
  await app.setColorScheme("dark");
  await app.screenshot(".tools/results/chat-pages-mobile-dark.png");
});

test("failed send retries with the same request id and keeps the draft", async () => {
  const attempts: { text: string; requestId: string }[] = [];
  const app = await open("./LegacyChat.tsx", { width: 1100, height: 800, network: {
    [stateUrl]: { body: initial },
    [`POST ${inputUrl}`]: (request) => {
      attempts.push(JSON.parse(request.body ?? "{}"));
      return attempts.length === 1 ? { error: "Connection reset" } : { status: 202, body: { submissionId: "retry" } };
    },
  } });
  await app.waitFor("text:模拟模型");
  await app.type("label:消息", "读取PPT");
  await app.press("label:发送");
  await app.waitUntil(() => attempts.length === 1 && app.enabled("label:发送"));
  expect(app.value("label:消息")).toBe("读取PPT");
  await app.press("label:发送");
  await app.waitUntil(() => attempts.length === 2);
  expect(attempts[0].requestId).toBe(attempts[1].requestId);
});
