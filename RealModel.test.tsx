import { expect, open, test } from "nsh/test";

test("DeckWise real model edits the local PPT through native NSH and Pi Durable", async () => {
  const app = await open("./LegacyChat.tsx", { width: 1440, height: 900, network: "live" });
  await app.waitFor("text:就绪", { timeout: 15_000 });
  expect(app.texts().some((text) => text.startsWith("DeckWise AI ·"))).toBe(true);
  await app.press("text:打开演示PPT");
  await app.waitFor("text:编辑器就绪", { timeout: 90_000 });
  await app.type("label:消息", "请看看当前打开的课件，总共有多少页？请先读取文件再回答。");
  await app.press("text:发送");
  await app.waitUntil(() => app.texts().includes("已读取 3 页课件") && app.texts().includes("就绪"), { timeout: 90_000 });
  await app.type("label:消息", "请在当前页新建一个文本框，内容必须逐字为「NSHRealModelIntegration」，保留现有内容并保存。完成后重新读取课件，确认文字确实存在。");
  await app.press("text:发送");
  await app.waitUntil(() => app.texts().includes("文字已添加并保存，验证通过") && app.texts().includes("就绪"), { timeout: 150_000 });
  await app.press("label:添加文字详情");
  expect(app.texts().some((text) => text.includes('"verified":true'))).toBe(true);
  await app.screenshot(".tools/results/real-model-window.png");
}, 300_000);
