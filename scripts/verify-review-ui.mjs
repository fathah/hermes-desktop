/** Run with node scripts/verify-review-ui.mjs. REVIEW_VIDEO=1 also records the desktop walkthrough. */
/* eslint-disable @typescript-eslint/explicit-function-return-type -- Node acceptance runner. */
import assert from "node:assert/strict";
import { mkdir, rename } from "node:fs/promises";
import { resolve } from "node:path";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright";

const output = resolve(".sandbox/recovery");
await mkdir(output, { recursive: true });
const server = await createServer({
  configFile: false,
  plugins: [react(), tailwindcss()],
  server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
  optimizeDeps: { entries: ["tests/fixtures/recovery.html"] },
});
await server.listen();
let browser;
try {
  browser = await chromium.launch();
  for (const width of [1100, 480]) {
    const size = { width, height: 760 };
    const recording = width > 600 && process.env.REVIEW_VIDEO === "1";
    const page = await browser.newPage({
      viewport: size,
      ...(recording && { recordVideo: { dir: output, size } }),
    });
    const pause = async () => {
      if (recording) await page.waitForTimeout(1850);
    };
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.goto(
      "http://127.0.0.1:" +
        server.httpServer.address().port +
        "/tests/fixtures/recovery.html",
    );
    const button = (name) => page.getByRole("button", { name });
    const item = (text) =>
      page.locator(".review-row").filter({ hasText: text });
    const details = page.getByRole("article");
    await item("Daily report").waitFor();
    await page.evaluate(() => window.dropBuild());
    await button("Refresh").click();
    await item("Packaging").getByText("Last known").waitFor();
    assert.equal(await page.locator(".review-row").count(), 3);
    assert.deepEqual(await page.evaluate(() => window.reviewEvents), []);
    await pause();
    await item("Daily report").focus();
    await page.keyboard.press("Enter");
    await details.getByText(/18 sources checked/).waitFor();
    await details.getByText("Delivery failed", { exact: true }).waitFor();
    assert(
      !(await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      )),
    );
    await page.screenshot({
      path: resolve(output, "report-" + width + ".png"),
    });
    await pause();
    await page.keyboard.press("Escape");
    await item("Waiting for approval").click();
    await details.getByText("~/Projects/research").waitFor();
    await pause();
    await button("Review in chat").click();
    await page.getByText(/Another viewer answered/).waitFor();
    await pause();
    await button("Return to review").click();
    await page.getByText(/no longer in this view/).waitFor();
    await button("Hide").click();
    await item("Packaging").click();
    await details.getByText(/source is unavailable/).waitFor();
    await pause();
    const reconnect = button("Connect dashboard");
    assert.equal(await reconnect.count(), 1, await details.innerText());
    await reconnect.click();
    await details.getByText(/Signing is waiting/).waitFor();
    await pause();
    assert.deepEqual(await page.evaluate(() => window.reviewEvents), [
      "output:report-session:report-0840",
      "open:local-run",
      "connect:fixture-build",
      "task:package",
    ]);
    assert.deepEqual(errors, []);
    const video = page.video();
    await page.close();
    if (video)
      await rename(await video.path(), resolve(output, "recovery.webm"));
    console.log(
      "PASS recovery rehearsal with synthetic IPC at " + width + "px",
    );
  }
} finally {
  await browser?.close();
  await server.close();
}
