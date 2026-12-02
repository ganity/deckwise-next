import { expect, open, test } from "nsh/test";

test("real DeckWise courseware opens, reads Quiz pages and saves in native NSH", async () => {
  const app = await open("./LegacyChat.tsx", { width: 1440, height: 900, network: "live" });
  await app.waitFor("text:就绪", { timeout: 15_000 });
  await app.press("text:打开演示PPT");
  await app.waitFor("text:编辑器就绪", { timeout: 150_000 });
  await app.type("label:消息", "请读取全部课件，告诉我总页数，并列出所有 Quiz 页和最后一页的互动问题。不要修改文件。");
  await app.press("text:发送");
  await app.waitUntil(() => app.texts().includes("已读取 12 页课件") && app.texts().includes("就绪"), { timeout: 90_000 });
  await app.press("label:读取课件详情");
  expect(app.texts().some((text) => text.includes("相册的封面上写着哪个英文词"))).toBe(true);
  expect(app.texts().some((text) => text.includes("举起你的相册页"))).toBe(true);
  await app.screenshot(".tools/results/real-courseware-before.png");
  await app.type("label:消息", "请原样保存当前课件，不要添加文字或修改内容，必须调用保存工具。保存完成后重新读取，确认 Quiz 和互动页仍在。");
  await app.press("text:发送");
  await app.waitUntil(() => app.texts().includes("课件已保存") && app.texts().includes("就绪"), { timeout: 180_000 });
  await app.press("label:保存课件详情");
  expect(app.texts().some((text) => text.includes('"sha256":'))).toBe(true);
  await app.screenshot(".tools/results/real-courseware-window.png");
}, 450_000);
