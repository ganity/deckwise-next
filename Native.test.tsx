import { expect, open, test } from "nsh/test";

test("native NSH chat edits and saves the real WiseOffice demo", async () => {
  const app = await open("./LegacyChat.tsx", { width: 1440, height: 900, network: "live" });
  await app.waitFor("text:就绪", { timeout: 15_000 });
  await app.press("text:打开演示PPT");
  await app.waitFor("text:编辑器就绪", { timeout: 90_000 });
  await app.type("label:消息", "读取PPT");
  await app.press("text:发送");
  await app.waitUntil(() => app.texts().includes("已读取 3 页课件") && app.texts().includes("就绪"), { timeout: 30_000 });
  await app.type("label:消息", "添加文字：NSHNativeIntegration");
  await app.press("text:发送");
  await app.waitUntil(() => app.texts().includes("文字已添加并保存，验证通过") && app.texts().includes("就绪"), { timeout: 30_000 });
  await app.press("label:添加文字详情");
  expect(app.texts().some((text) => text.includes('"verified":true'))).toBe(true);
  await app.screenshot(".tools/results/native-window.png");
}, 150_000);
