/* global window, document, requestAnimationFrame */
import { test, expect } from "@playwright/test";
import { createServer } from "node:http";

test.beforeEach(async ({ page }) => {
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/");
  await page.waitForFunction(() => window.outputTest);
});

test("game-neutral default exposes only Channels and routes any anchored channel prefix", async ({ page }) => {
  await page.goto("/?presets=default");
  await page.waitForFunction(() => window.outputTest);
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
  await expect(page.getByRole("tab", { name: /^Player Filters/ })).toHaveText("Player Filters [0/1]");
  await page.getByLabel("Channels", { exact: true }).check();
  await expect(page.getByRole("tab", { name: /^GM Filters/ })).toHaveText("GM Filters [0/0]");
  await expect(page.getByRole("tab", { name: /^Coder Filters/ })).toHaveText("Coder Filters [0/0]");
  await page.locator("#button-client-options-close").click();
  await page.locator("#button-output-split").click();
  await page.evaluate(() => window.outputTest.feed("[-][Example] routed\n[-] also routed\n[+][Example] primary routed\n[+] also routed\nbefore [-] stays main\nbefore [+] stays main\n"));
  await expect(page.locator("#secondaryBuffer")).toContainText("[-][Example] routed");
  await expect(page.locator("#secondaryBuffer")).toContainText("[-] also routed");
  await expect(page.locator("#secondaryBuffer")).toContainText("[+][Example] primary routed");
  await expect(page.locator("#secondaryBuffer")).toContainText("[+] also routed");
  await expect(page.locator("#lineBuffer")).toContainText("before [-] stays main");
  await expect(page.locator("#lineBuffer")).toContainText("before [+] stays main");
});

async function trackAutocompleteResponses(page) {
  await page.addInitScript(() => {
    const fetchCommands = window.fetch.bind(window);
    window.completedAutocomplete = [];
    window.fetch = async (resource, ...args) => {
      const response = await fetchCommands(resource, ...args);
      if (typeof resource !== "string" || !resource.startsWith("/ac/")) return response;
      const json = response.json.bind(response);
      response.json = async () => {
        const value = await json();
        window.setTimeout(() => window.completedAutocomplete.push(resource), 0);
        return value;
      };
      return response;
    };
  });
}

test("real command hints keep the newest role when the old response arrives last", async ({ page }) => {
  await trackAutocompleteResponses(page);
  const older = Promise.withResolvers();
  const requested = Promise.withResolvers();
  await page.route("**/ac/p", async (route) => {
    requested.resolve();
    await older.promise;
    await route.fulfill({ json: ["uxold | Old role hint"] });
  });
  await page.route("**/ac/c", (route) => route.fulfill({ json: ["uxcurrent <name> | Current role hint"] }));
  const initial = await (await page.request.get("/fixture/state")).json();
  await page.goto("/?entry=real");
  await requested.promise;
  await expect.poll(async () => (await (await page.request.get("/fixture/state")).json()).connections).toBeGreaterThan(initial.connections);
  expect((await page.request.post("/fixture/data", {
    data: { text: "#$# user user-type creator\r\n" }
  })).ok()).toBe(true);

  const input = page.locator("#inputBuffer");
  const list = page.locator(".command-suggestions");
  await expect.poll(() => page.evaluate(() => window.completedAutocomplete)).toEqual(["/ac/c"]);
  await input.fill("ux");
  await expect(list.locator("li")).toHaveCount(1);
  await expect(list).toContainText("Current role hint");
  await expect(list.locator(".command-syntax i")).toHaveText("<name>");
  const inputBox = await input.boundingBox();
  const listBox = await list.boundingBox();
  expect(listBox.y + listBox.height).toBeLessThan(inputBox.y);
  expect(Math.abs(listBox.x - inputBox.x)).toBeLessThan(2);
  older.resolve();
  await expect.poll(() => page.evaluate(() => window.completedAutocomplete)).toEqual(["/ac/c", "/ac/p"]);
  await input.fill("");
  await input.fill("ux");
  await expect(list.locator("li")).toHaveCount(1);
  await expect(list).toContainText("Current role hint");
  await list.locator("li").click();
  await expect(list).toBeHidden();
  await expect(input).toHaveValue("uxcurrent");
  expect((await (await page.request.get("/fixture/state")).json()).commands).toEqual(initial.commands);
  await input.press("Enter");
  await expect.poll(async () => (await (await page.request.get("/fixture/state")).json()).commands.slice(initial.commands.length))
    .toEqual(["uxcurrent"]);
});

test("real command hints stay off when disabled during a refresh and load again on enable", async ({ page }) => {
  await trackAutocompleteResponses(page);
  const loading = Promise.withResolvers();
  const requested = Promise.withResolvers();
  let loadCount = 0;
  await page.route("**/ac/p", async (route) => {
    loadCount++;
    if (loadCount === 1) {
      requested.resolve();
      await loading.promise;
      await route.fulfill({ json: ["uxold | Obsolete preference hint"] });
    } else {
      await route.fulfill({ json: ["uxnew | New preference hint"] });
    }
  });
  await page.goto("/?entry=real");
  await requested.promise;
  const options = page.locator("#button-client-options");
  const close = page.locator("#button-client-options-close");
  const hints = page.locator("#commands-option");
  await options.click();
  await page.getByRole("tab", { name: "General", exact: true }).click();
  await hints.getByRole("button", { name: "No", exact: true }).click();
  await close.click();
  loading.resolve();
  await expect.poll(() => page.evaluate(() => window.completedAutocomplete)).toEqual(["/ac/p"]);
  const input = page.locator("#inputBuffer");
  const list = page.locator(".command-suggestions");
  await input.fill("ux");
  await expect(list).toHaveCount(0);

  await options.click();
  await hints.getByRole("button", { name: "Yes", exact: true }).click();
  await close.click();
  await expect.poll(() => page.evaluate(() => window.completedAutocomplete)).toEqual(["/ac/p", "/ac/p"]);
  await input.fill("");
  await input.fill("ux");
  await expect(list.locator("li")).toHaveCount(1);
  await expect(list).toContainText("New preference hint");
});

test("real command hints stay aligned and scrollable when the viewport changes", async ({ page }) => {
  const commands = Array.from({ length: 50 }, (_, i) => "ux" + (i + 1) + " <name> | Fixture command " + (i + 1));
  await page.route("**/ac/p", (route) => route.fulfill({ json: commands }));
  await page.setViewportSize({ width: 1080, height: 720 });
  await page.goto("/?entry=real");
  const input = page.locator("#inputBuffer");
  const list = page.locator(".command-suggestions");
  await expect(list).toHaveCount(1);
  await input.fill("ux");
  await expect(list.locator("li")).toHaveCount(commands.length);
  const layout = () => list.evaluate((element) => {
    const listBox = element.getBoundingClientRect();
    const inputBox = document.querySelector("#inputBuffer").getBoundingClientRect();
    return {
      leftOffset: Math.round(listBox.left - inputBox.left),
      widthDifference: Math.round(listBox.width - inputBox.width),
      gap: Math.round(inputBox.top - listBox.bottom),
      topOverflow: Math.max(0, Math.round(-listBox.top)),
      scrollable: window.getComputedStyle(element).overflowY === "auto" && element.scrollHeight > element.clientHeight
    };
  });
  const expected = { leftOffset: 0, widthDifference: 0, gap: 16, topOverflow: 0, scrollable: true };
  await expect.poll(layout).toEqual(expected);

  await page.setViewportSize({ width: 520, height: 380 });
  await expect.poll(layout).toEqual(expected);
  await expect(input).toHaveValue("ux");
  await list.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(list.locator("li").last()).toBeInViewport();
  await expect(input).toBeFocused();

  await page.setViewportSize({ width: 1020, height: 640 });
  await expect.poll(layout).toEqual(expected);
  await input.fill("u");
  await expect(list).toBeHidden();
});

test("real command hints use an exact URL opt-out and honor Search Command Help", async ({ page }) => {
  const requests = [];
  await page.route("**/ac/p", (route) => {
    requests.push(route.request().url());
    return route.fulfill({ json: [
      "@archive <record> | Store a record | member access",
      "@read <record> | Read a record |"
    ] });
  });
  await page.goto("/?entry=real&source=ac=no&ac=none");
  const input = page.locator("#inputBuffer");
  const list = page.locator(".command-suggestions");
  await expect(list).toHaveCount(1);
  await expect(list).toBeHidden();
  await input.fill("member");
  await expect(list.locator(".command-syntax")).toHaveText("@archive <record>");
  await expect(list.locator(".command-requires")).toHaveText("member access");
  await input.fill("unmatched");
  await expect(list).toBeHidden();
  await expect(list).toBeEmpty();

  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "General", exact: true }).click();
  await page.locator("#broadly-option").getByRole("button", { name: "No", exact: true }).click();
  await page.locator("#button-client-options-close").click();
  await expect(list).toHaveCount(1);
  await input.fill("member");
  await expect(list).toBeHidden();
  await input.fill("@re");
  await expect(list.locator(".command-syntax")).toHaveText("@read <record>");
  await expect(list.locator(".command-requires")).toHaveCount(0);

  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const prior = await connections();
  const requestCount = requests.length;
  await page.goto("/?entry=real&ac=n%6f");
  await expect.poll(connections).toBeGreaterThan(prior);
  await input.fill("@re");
  await expect(list).toHaveCount(0);
  expect(requests).toHaveLength(requestCount);
});

async function copyThroughNativeEvent(page, expected) {
  await expect.poll(async () => {
    await page.keyboard.press("Control+c");
    return page.evaluate(() => window.copiedOutput);
  }).toBe(expected);
  await page.evaluate(() => {
    const textarea = document.createElement("textarea");
    textarea.id = "clipboard-verification";
    document.body.append(textarea);
    textarea.focus();
  });
  await page.keyboard.press("Control+v");
  await expect(page.locator("#clipboard-verification")).toHaveValue(expected);
}

async function popOut(page) {
  const opened = page.waitForEvent("popup");
  await page.locator("#button-output-popout").click();
  const popup = await opened;
  await expect(page.locator("#button-output-split")).toHaveText("REDOCK");
  await expect(popup.locator("#button-output-redock")).toBeVisible();
  return popup;
}

async function redockCompanion(popup) {
  await popup.locator("#button-output-redock").click().catch((error) => {
    if (!popup.isClosed()) throw error; // Firefox may close it before click acknowledgement.
  });
}

test("ANSI extended xterm colors reach the real output stylesheet", async ({ page }) => {
  await page.evaluate(() => window.outputTest.feed("\u001b[38;5;21;48;5;196mextended palette row\u001b[0m\n"));
  const text = page.locator("#lineBuffer").getByText("extended palette row", { exact: true });
  await expect(text).toHaveCSS("color", "rgb(0, 0, 255)");
  await expect(text).toHaveCSS("background-color", "rgb(255, 0, 0)");

  await page.evaluate(() => window.outputTest.feed("\u001b[3;4;38;2;-2;256;128mstyled truecolor\u001b[23;24;39m plain again\n"));
  const styled = page.locator("#lineBuffer").getByText("styled truecolor", { exact: true });
  await expect(styled).toHaveCSS("color", "rgb(0, 255, 128)");
  await expect(styled).toHaveCSS("font-style", "italic");
  await expect(styled).toHaveCSS("text-decoration-line", "underline");
  const plain = page.locator("#lineBuffer .output-row").filter({ hasText: "plain again" });
  await expect(plain).toHaveText("styled truecolor plain again");
  await expect(plain).toHaveCSS("font-style", "normal");
});

for (const legacy of [true, false]) {
  test("word alerts follow visible styled " + (legacy ? "legacy output" : "virtual output"), async ({ page }) => {
    const counts = await page.evaluate(async (legacy) => {
      const { client, manager } = window.outputTest;
      if (legacy) {
        manager.destroy();
        delete client.outputWindows;
      }
      const calls = { tone: 0, attention: 0 };
      client.alert = { active: true, pattern: /target &/gi, tone: { play() { calls.tone++; } } };
      client.windowAlert = () => { calls.attention++; };
      client.parseSocketData("TA\u001b[4mRGET\u001b[24m & text\n");
      await client.outputWindows?.idle();
      const matched = { ...calls };

      client.alert.pattern = "ansi-underline";
      client.parseSocketData("\u001b[4mordinary\u001b[24m\n");
      await client.outputWindows?.idle();
      return { matched, afterUnrelated: calls };
    }, legacy);
    await expect(page.locator("#lineBuffer")).toContainText("TARGET & text");
    expect(counts).toEqual({
      matched: { tone: 1, attention: 1 }, afterUnrelated: { tone: 1, attention: 1 }
    });
  });
}

test("real legacy output preserves numeric link fragments and nearby references", async ({ page }) => {
  await page.route("https://media.example/**", (route) => route.abort());
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  // The real terminal entry falls back to its legacy renderer without a workspace.
  await page.route(/\?entry=real&splits=off$/, async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    const workspace = "id=\"output-workspace\"";
    expect(html).toContain(workspace);
    await route.fulfill({ response, body: html.replace(workspace, "id=\"legacy-fixture-workspace\"") });
  }, { times: 1 });
  await page.goto("/?entry=real&splits=off");
  await expect.poll(connections).toBeGreaterThan(previous);
  const link = "https://media.example/picture.png?format=png&size=4#123";
  await page.request.post("/fixture/data", {
    data: { text: "legacy fragment #42 \u001b[31m" + link + "\u001b[0m after $thing\r\n" }
  });
  const output = page.locator("#lineBuffer");
  const anchor = output.getByRole("link", { name: link, exact: true });
  await expect(anchor).toHaveAttribute("href", link);
  await expect(anchor.locator("..")).toHaveClass(/xterm256-Red/);
  await expect(output.locator(".all-copy")).toHaveText(["#42", "$thing"]);
  const preview = output.locator("[data-image-url]");
  await expect(preview).toHaveAttribute("data-image-url", link);
  await expect(output.locator("img")).toHaveCount(0);
  await preview.click();
  await expect(output.locator("img")).toHaveAttribute("src", link);
  const secondLink = "https://media.example/second.png";
  await page.request.post("/fixture/data", { data: { text: secondLink + "\r\n" } });
  const secondPreview = output.locator(`[data-image-url="${secondLink}"]`);
  await secondPreview.click();
  await expect(output.locator("img")).toHaveCount(2);
  await expect(secondPreview.locator("..").locator("img")).toHaveAttribute("src", secondLink);
  await output.locator(`[data-image-url="${link}"]`).click();
  await expect(output.locator("img")).toHaveAttribute("src", secondLink);

  const setWrap = async (name) => {
    await page.locator("#button-client-options").click();
    await page.locator("#sdwcnowrap-option").getByRole("button", { name, exact: true }).click();
    await page.locator("#button-client-options-close").click();
  };
  await setWrap("Yes");
  await page.request.post("/fixture/data", {
    data: { text: "#$# SDWC-START-NOWRAP\r\ninside the block\r\n" }
  });
  const block = output.locator(".sdwc-nowrap-block");
  await expect(block).toHaveText("inside the block");
  await setWrap("No");
  await page.request.post("/fixture/data", {
    data: { text: "plain while disabled\r\n#$# SDWC-END-NOWRAP\r\nplain after end\r\n" }
  });
  await expect(output).toContainText("plain after end");
  await expect(block).toHaveText("inside the block");
  await expect(output.locator(":scope > div").filter({ hasText: /^plain while disabled$/ })).toBeVisible();
});

test("docked and detached output keep named keyboard regions and list positions", async ({ page }) => {
  await page.evaluate(async () => {
    const { manager, feed } = window.outputTest;
    manager.updateSettings({ open: true, selected: ["team-chat"] });
    await feed("main line\n[-][Team-Chat] first\n[-][Team-Chat] second\n");
  });

  const main = page.getByRole("region", { name: "Main output", exact: true });
  await expect(main.getByRole("list").getByRole("listitem")).toHaveText("main line");
  const verifySecondary = async (host) => {
    const region = host.getByRole("region", { name: "Secondary output", exact: true });
    const rows = region.getByRole("list").getByRole("listitem");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveAttribute("aria-posinset", "1");
    await expect(rows.last()).toHaveAttribute("aria-posinset", "2");
    await expect(rows.last()).toHaveAttribute("aria-setsize", "2");
    await expect(region.locator(".output-spacer[aria-hidden=true]")).toHaveCount(2);
    await expect(region).toHaveAttribute("tabindex", "0");
    await rows.first().focus();
    await rows.first().press("ArrowDown");
    await expect(rows.last()).toBeFocused();
  };

  await verifySecondary(page);
  const popup = await popOut(page);
  await verifySecondary(popup);
  await redockCompanion(popup);
  await verifySecondary(page);
});

async function expectCenteredFind(host, selector) {
  await expect.poll(() => host.locator(selector).evaluate((element) => {
    const mark = element.querySelector("mark");
    if (!mark) return Infinity;
    const fragment = mark.getClientRects()[0];
    if (!fragment) return Infinity;
    const bounds = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    const top = bounds.top + element.clientTop + parseFloat(style.paddingTop);
    const height = element.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    return Math.abs(fragment.top + fragment.height / 2 - (top + height / 2));
  }), { message: "the highlighted text should be centered in the usable output viewport" }).toBeLessThan(2);
}

test("Find centers wrapped results in Main, splits and pop-outs without hiding boundary matches", async ({ page }) => {
  await page.evaluate(async () => {
    const { manager, feed } = window.outputTest;
    manager.updateSettings({ open: true, selected: ["team-chat"] });
    const rows = ["FIRST_CENTER_EDGE"];
    for (let i = 0; i < 1200; i++) {
      rows.push(i === 400 ? "CENTER_MAIN_NEEDLE short" : i === 600
        ? "wrapped context ".repeat(400) + "CENTER_MAIN_NEEDLE" + " following context".repeat(400) : "main line " + i);
      rows.push("[-][Team-Chat] " + (i === 601
        ? "secondary context ".repeat(300) + "CENTER_SECONDARY_NEEDLE" + " following context".repeat(300) : "secondary line " + i));
    }
    rows.push("LAST_CENTER_EDGE");
    await feed(rows.join("\n") + "\n");
  });
  await page.locator("#inputBuffer").focus();
  await page.keyboard.press("Control+f");
  const query = page.locator("#output-find-query");
  await query.fill("CENTER_MAIN_NEEDLE");
  await expect(page.locator("#output-find-count")).toHaveText("1 of 2");
  await expectCenteredFind(page, "#lineBuffer");
  await query.press("Enter");
  await expect(page.locator("#output-find-count")).toHaveText("2 of 2");
  await expectCenteredFind(page, "#lineBuffer");
  await page.locator("#output-find-previous").click();
  await expect(page.locator("#output-find-count")).toHaveText("1 of 2");
  await expectCenteredFind(page, "#lineBuffer");
  await query.fill("CENTER_SECONDARY_NEEDLE");
  await expectCenteredFind(page, "#secondaryBuffer");
  const popup = await popOut(page);
  await expectCenteredFind(popup, "#secondaryBuffer");
  await popup.locator("#button-output-find").click();
  await popup.locator("#output-find-query").fill("CENTER_SECONDARY_NEEDLE");
  await expectCenteredFind(popup, "#secondaryBuffer");
  await redockCompanion(popup);
  await expectCenteredFind(page, "#secondaryBuffer");
  await page.evaluate(() => window.outputTest.manager.updateSettings({ position: "bottom" }));
  await expectCenteredFind(page, "#secondaryBuffer");
  expect(await page.locator("[data-output-id]").count()).toBeLessThan(400);
  await query.fill("FIRST_CENTER_EDGE");
  await expect(page.locator("#lineBuffer mark")).toHaveText("FIRST_CENTER_EDGE");
  await expect.poll(async () => {
    const match = await page.locator("#lineBuffer mark").boundingBox();
    const toolbar = page.locator(".mini-controls:not(.output-toolbar-measure)");
    const viewport = await page.locator("#lineBuffer").boundingBox();
    const controls = await toolbar.boundingBox();
    const compact = await toolbar.evaluate((element) => element.classList.contains("compact-controls"));
    return match.y - (compact ? viewport.y : controls.y + controls.height);
  }).toBeGreaterThanOrEqual(0);
  await query.fill("LAST_CENTER_EDGE");
  await expect(page.locator("#lineBuffer mark")).toHaveText("LAST_CENTER_EDGE");
  await expect.poll(async () => {
    const match = await page.locator("#lineBuffer mark").boundingBox();
    const viewport = await page.locator("#lineBuffer").boundingBox();
    return viewport.y + viewport.height - match.y - match.height;
  }).toBeGreaterThanOrEqual(0);
});

test("cross-origin navigation without a lifecycle notification redocks and retains incoming output", async ({ page }) => {
  const otherOrigin = createServer((_req, response) => response.end("Another origin"));
  await new Promise((resolve) => otherOrigin.listen(0, "127.0.0.1", resolve));
  try {
    for (const emptyPaused of [false, true]) {
      await page.evaluate(async (empty) => {
        const { manager, client } = window.outputTest;
        manager.clear();
        manager.updateSettings({ open: true, selected: ["team-chat"] });
        if (empty) manager.views.secondary.setPaused(true);
        else { client.parseSocketData("main\n[-][Team-Chat] before\n"); await manager.idle(); }
        window.navigationIndex = manager.views.secondary.index;
      }, emptyPaused);
      const popup = await popOut(page);
      await popup.evaluate(() => {
        window.addEventListener("pagehide", (event) => event.stopImmediatePropagation(), { capture: true });
      });
      await popup.goto("http://127.0.0.1:" + otherOrigin.address().port);
      const state = await page.evaluate(async () => {
        const { client, manager } = window.outputTest;
        client.parseSocketData("[-][Team-Chat] after navigation\n");
        await manager.idle();
        return { detached: manager.popout.isDetached(), retained: manager.history.length, sameIndex: manager.views.secondary.index === window.navigationIndex };
      });
      expect(state).toEqual({ detached: false, retained: emptyPaused ? 1 : 3, sameIndex: true });
      await expect(page.locator("#secondaryBuffer")).toContainText("after navigation");
      await expect.poll(() => popup.isClosed()).toBe(true);
    }
  } finally { await new Promise((resolve) => otherOrigin.close(resolve)); }
});

test("the real Options import distinguishes malformed files from a partial import", async ({ page }) => {
  const connectionCount = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connectionCount();
  await page.goto("/?entry=real");
  await expect.poll(connectionCount).toBeGreaterThan(previous);
  await page.locator("#button-client-options").click();
  await page.locator("#client-options-tab-importexport").click();
  const toast = page.locator("#client-options-import-export-indicator");
  const file = page.locator("#client-options-import-file");
  const output = page.locator("#lineBuffer");
  const importText = (text) => file.setInputFiles({
    name: "settings.json", mimeType: "application/json", buffer: Buffer.from(text)
  });
  const exportPreferences = async () => {
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export File", exact: true }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/^dome-client-options-.*\.json$/);
    let json = "";
    for await (const part of await download.createReadStream()) json += part;
    return JSON.parse(json);
  };
  const original = await exportPreferences();
  await expect(toast).toHaveText("Preferences exported.");
  for (const [text, message] of [
    ["{broken", "Client options import error: invalid JSON file."],
    ["[]", "Client options import error: JSON must be an object of option keys."]
  ]) {
    await importText(text);
    await expect(toast).toHaveText("Import failed.");
    await expect(toast).toHaveClass(/is-error/);
    await expect(output.getByText(message, { exact: true })).toBeAttached();
    await expect(file).toHaveValue("");
  }
  await importText(JSON.stringify({ preferences: false, outfontsize: 18.5 }));
  await expect(output.getByText("Client options import error: JSON must be an object of option keys.", { exact: true })).toHaveCount(2);
  await expect(toast).toHaveText("Import failed.");
  await expect(toast).toHaveClass(/is-error/);
  await expect(file).toHaveValue("");
  const afterErrors = await exportPreferences();
  expect(afterErrors.preferences).toEqual(original.preferences);
  expect(afterErrors.outputWindows).toEqual(original.outputWindows);

  await importText(JSON.stringify({
    preferences: { outfontsize: 12.5, inputfontcolor: "invalid color" },
    outputWindows: {
      version: 1, open: true, position: "left",
      custom: [{ id: "custom-missing-name", name: "", pattern: "fixture" }]
    }
  }));
  await expect(toast).toHaveText("Preferences imported.");
  await expect(toast).not.toHaveClass(/is-error/);
  await expect(output.getByText("Imported 1 client option.", { exact: true })).toBeAttached();
  await expect(output.getByText("Skipped 2 invalid imported option values.", { exact: true })).toBeAttached();
  await expect(file).toHaveValue("");
  const accepted = await exportPreferences();
  expect(accepted.preferences.outfontsize).toBe(12.5);
  expect(accepted.preferences.inputfontcolor).toBe(original.preferences.inputfontcolor);
  expect(accepted.outputWindows).toMatchObject({ open: true, position: "left", custom: [] });

  await importText(JSON.stringify({
    preferences: { outfontsize: 14.5, secondaryoutfontsize: 16, inputfontcolor: "invalid color" }
  }));
  await expect(output.getByText("Imported 2 client options.", { exact: true })).toBeAttached();
  await expect(output.getByText("Skipped 1 invalid imported option value.", { exact: true })).toBeAttached();
  await importText(JSON.stringify({ outfontsize: 17.5 }));
  await expect(output.getByText("Imported 1 client option.", { exact: true })).toHaveCount(2);
  await expect(output.getByText("Skipped 0 invalid imported option values.", { exact: true })).toHaveCount(0);
  const latest = await exportPreferences();
  expect(latest.preferences.outfontsize).toBe(17.5);
  expect(latest.outputWindows).toEqual(accepted.outputWindows);

  await page.getByRole("tab", { name: "Presentation", exact: true }).click();
  await expect(page.locator("#outfontsize-option input")).toHaveValue("17.5");
  await page.getByRole("tab", { name: "Secondary Window", exact: true }).click();
  await expect(page.locator("#secondaryoutfontsize-option input")).toHaveValue("17.5");
});

test("real Options imports built-in filters while retaining custom filters disabled by the game", async ({ page }) => {
  const savedFilter = { id: "custom-kept", name: "Kept custom filter", pattern: "^saved custom" };
  await page.addInitScript((custom) => {
    const key = "dc-output-windows";
    if (!window.localStorage.getItem(key)) {
      window.localStorage.setItem(key, JSON.stringify({ version: 1, open: true, selected: [custom.id], custom: [custom] }));
    }
  }, savedFilter);
  const connect = async () => {
    const previous = (await (await page.request.get("/fixture/state")).json()).connections;
    await page.goto("/?entry=real&custom=off");
    await expect.poll(async () => (await (await page.request.get("/fixture/state")).json()).connections).toBeGreaterThan(previous);
  };
  await connect();
  const importedFilter = { id: "custom-unavailable", name: "Unavailable imported filter", pattern: "^imported custom" };
  await page.locator("#button-client-options").click();
  await page.locator("#client-options-tab-importexport").click();
  await page.locator("#client-options-import-file").setInputFiles({
    name: "output-settings.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({
      preferences: {},
      outputWindows: { version: 1, open: true, position: "left", selected: ["grid-output", importedFilter.id], custom: [importedFilter] }
    }))
  });
  await expect(page.locator("#client-options-import-export-indicator")).toHaveText("Preferences imported.");
  await expect(page.locator("#lineBuffer")).toContainText("Skipped 1 invalid imported option value.");
  await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
  await page.getByRole("tab", { name: /^Custom Filters/ }).click();
  const retained = page.getByRole("checkbox", { name: /Kept custom filter/ });
  await expect(retained).toBeChecked();
  await expect(retained).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: /Unavailable imported filter/ })).toHaveCount(0);
  await page.getByRole("tab", { name: /^Player Filters/ }).click();
  await expect(page.getByLabel("Grid Output", { exact: true })).toBeChecked();
  await page.locator("#button-client-options-close").click();

  await connect();
  const response = await page.request.post("/fixture/data", { data: { text: "[g] imported preset\nsaved custom line\nimported custom line\n" } });
  expect(response.ok()).toBe(true);
  await expect(page.locator("#output-workspace")).toHaveAttribute("data-position", "left");
  await expect(page.locator("#secondaryBuffer [data-output-id]")).toHaveText(["[g] imported preset"]);
  await expect(page.locator("#lineBuffer [data-output-id]")).toHaveText(["saved custom line", "imported custom line"]);
});

test("the real Options import keeps newer imports and resets when an older file finishes late", async ({ page }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previous);
  await page.locator("#button-client-options").click();
  await page.locator("#client-options-tab-importexport").click();
  const file = page.locator("#client-options-import-file");
  const toast = page.locator("#client-options-import-export-indicator");
  const output = page.locator("#lineBuffer");
  const imported = output.getByText("Imported 1 client option.", { exact: true });
  const exportFontSize = async () => {
    const pending = page.waitForEvent("download");
    await page.locator("#client-options-export").click();
    let json = "";
    for await (const part of await (await pending).createReadStream()) json += part;
    return JSON.parse(json).preferences.outfontsize;
  };
  const defaultSize = await exportFontSize();
  const select = (name, outfontsize) => file.setInputFiles({
    name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ outfontsize }))
  });
  // Hold just the fixture file read, while the real Options controls stay usable.
  await page.evaluate(() => {
    const read = File.prototype.text;
    window.preferenceReads = new Map();
    File.prototype.text = async function () {
      const text = await read.call(this);
      if (this.name.startsWith("slow-")) {
        await new Promise((resolve) => { window.preferenceReads.set(this.name, resolve); });
      }
      if (this.name === "slow-read-failure.json") throw new Error("Fixture file read failure");
      return text;
    };
  });
  const waitForRead = (name) => expect.poll(() =>
    page.evaluate((key) => window.preferenceReads.has(key), name)
  ).toBe(true);
  const release = (name) => page.evaluate((key) => {
    window.preferenceReads.get(key)();
    window.preferenceReads.delete(key);
  }, name);
  await select("slow-first.json", 18.5);
  await waitForRead("slow-first.json");
  await select("newer.json", 12.5);
  await expect(imported).toHaveCount(1);
  await release("slow-first.json");
  await expect(file).toHaveValue("");
  expect(await exportFontSize()).toBe(12.5);
  await expect(imported).toHaveCount(1);

  const outstanding = ["slow-before-reset.json", "slow-read-failure.json"];
  for (const name of outstanding) {
    await select(name, 18.5);
    await waitForRead(name);
  }
  await page.locator("#client-options-reset-defaults").click();
  await expect(toast).toHaveText("Defaults restored.");
  for (const name of outstanding) await release(name);
  await expect(file).toHaveValue("");
  expect(await exportFontSize()).toBe(defaultSize);
  await expect(imported).toHaveCount(1);
  await expect(output.getByText("Client options import error: invalid JSON file.", { exact: true })).toHaveCount(0);
});

test("real Options retries the same preference file after a read failure", async ({ page }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previous);
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "Import/Export", exact: true }).click();
  const button = page.getByRole("button", { name: "Import File", exact: true });
  const file = page.locator("#client-options-import-file");
  const status = page.locator("#client-options-import-export-indicator");
  const output = page.locator("#lineBuffer");
  await page.evaluate(() => {
    const read = File.prototype.text;
    let failed = false;
    File.prototype.text = function () {
      if (this.name === "retry-options.json" && !failed) {
        failed = true;
        return Promise.reject(new Error("Fixture preference file could not be read"));
      }
      return read.call(this);
    };
  });
  page.removeAllListeners("dialog");
  const selected = {
    name: "retry-options.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ preferences: { outfontsize: 16.5 } }))
  };
  const choose = async () => {
    const confirmation = page.waitForEvent("dialog").then(async (dialog) => {
      const message = dialog.message();
      await dialog.accept();
      return message;
    });
    const chooser = page.waitForEvent("filechooser");
    await button.click();
    expect(await confirmation).toContain("Importing preferences will overwrite your current settings.");
    await (await chooser).setFiles(selected);
  };

  await choose();
  await expect(status).toHaveText("Import failed.");
  await expect(status).toHaveClass(/is-error/);
  await expect(file).toHaveValue("");
  await expect(output).toHaveCSS("font-size", "13px");
  await expect(output.getByText("Client options import error: invalid JSON file.", { exact: true })).toHaveCount(1);

  await choose();
  await expect(status).toHaveText("Preferences imported.");
  await expect(status).not.toHaveClass(/is-error/);
  await expect(file).toHaveValue("");
  await expect(output).toHaveCSS("font-size", "22px");
  await expect(output.getByText("Imported 1 client option.", { exact: true })).toHaveCount(1);
  await expect(output.getByText("Client options import error: invalid JSON file.", { exact: true })).toHaveCount(1);
});

test("the real Options export reports a failed download and releases the abandoned URL", async ({ page }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previous);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.locator("#button-client-options").click();
  await page.locator("#client-options-tab-importexport").click();
  await page.evaluate(() => {
    const revoke = window.URL.revokeObjectURL.bind(window.URL);
    const click = window.HTMLAnchorElement.prototype.click;
    window.preferenceDownloads = { attempted: [], released: [] };
    window.URL.revokeObjectURL = (url) => {
      window.preferenceDownloads.released.push(url);
      revoke(url);
    };
    window.HTMLAnchorElement.prototype.click = function () {
      if (this.download.startsWith("dome-client-options-")) {
        window.preferenceDownloads.attempted.push(this.href);
        if (window.preferenceDownloads.attempted.length === 1) throw new Error("Fixture preference download failure");
      }
      click.call(this);
    };
  });

  const exportButton = page.getByRole("button", { name: "Export File", exact: true });
  const toast = page.locator("#client-options-import-export-indicator");
  const exportLinks = page.locator("a[download^=dome-client-options-]");
  await exportButton.click();
  await expect(toast).toHaveText("Export failed.");
  await expect(toast).toHaveClass(/is-error/);
  await expect(page.locator("#lineBuffer").getByText("Client options export error: unable to download preferences.", { exact: true })).toBeAttached();
  await expect(exportLinks).toHaveCount(0);
  const downloads = () => page.evaluate(() => window.preferenceDownloads);
  const failed = await downloads();
  expect(failed.attempted).toHaveLength(1);
  expect(failed.released).toEqual(failed.attempted);

  const pending = page.waitForEvent("download");
  await exportButton.click();
  const saved = await pending;
  let json = "";
  for await (const part of await saved.createReadStream()) json += part;
  expect(JSON.parse(json)).toMatchObject({ type: "dome-client-options", version: 1 });
  await expect(toast).toHaveText("Preferences exported.");
  await expect(toast).not.toHaveClass(/is-error/);
  await expect(exportLinks).toHaveCount(0);
  const completed = await downloads();
  expect(completed.attempted).toHaveLength(2);
  expect(completed.released).toEqual(completed.attempted);
  expect(errors).toEqual([]);
});

test("real Options refreshes toggles and presentation after confirming a reset", async ({ page }) => {
  await page.goto("/?entry=real");
  await page.locator("#button-client-options").click();
  const hints = page.locator("#commands-option");
  const enabled = hints.getByRole("button", { name: "Yes", exact: true });
  const disabled = hints.getByRole("button", { name: "No", exact: true });
  const general = page.getByRole("tab", { name: "General", exact: true });
  const presentation = page.getByRole("tab", { name: "Presentation", exact: true });
  const imports = page.getByRole("tab", { name: "Import/Export", exact: true });
  const reset = page.getByRole("button", { name: "Reset to Defaults", exact: true });
  const theme = page.locator("#colorset-option select");
  const size = page.locator("#outfontsize-option input");
  const output = page.locator("#lineBuffer");

  await disabled.click();
  await expect(disabled).toHaveClass(/btn-primary/);
  await expect(enabled).not.toHaveClass(/btn-primary/);
  await presentation.click();
  await theme.selectOption("snow");
  await size.fill("16.5");
  await size.press("Tab");
  await expect(output).toHaveClass(/colorset-snow/);
  await expect(output).toHaveCSS("font-size", "22px");

  await imports.click();
  page.removeAllListeners("dialog");
  page.once("dialog", (dialog) => dialog.dismiss());
  await reset.click();
  await presentation.click();
  await expect(theme).toHaveValue("snow");
  await expect(size).toHaveValue("16.5");
  await general.click();
  await expect(disabled).toHaveClass(/btn-primary/);
  await expect(enabled).not.toHaveClass(/btn-primary/);

  await imports.click();
  page.once("dialog", (dialog) => dialog.accept());
  await reset.click();
  await expect(page.locator("#client-options-import-export-indicator")).toHaveText("Defaults restored.");
  await general.click();
  await expect(enabled).toHaveClass(/btn-primary/);
  await expect(disabled).not.toHaveClass(/btn-primary/);
  await presentation.click();
  await expect(theme).toHaveValue("normal");
  await expect(size).toHaveValue("9.75");
  await expect(output).not.toHaveClass(/colorset-snow/);
  await expect(output).toHaveCSS("font-size", "13px");

  await page.reload();
  await page.locator("#button-client-options").click();
  await expect(enabled).toHaveClass(/btn-primary/);
  await presentation.click();
  await expect(theme).toHaveValue("normal");
  await expect(size).toHaveValue("9.75");
});

test("real Options saves the full number entered for the scrollback limit", async ({ page }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previous);
  await page.request.post("/fixture/data", { data: { text: "first retained\r\nsecond retained\r\nthird retained\r\n" } });
  const output = page.locator("#lineBuffer [data-output-id]").filter({ hasText: /^(first|second|third) retained$/ });
  const retained = ["first retained", "second retained", "third retained"];
  await expect(output).toHaveText(retained);
  const options = page.locator("#button-client-options");
  const close = page.locator("#button-client-options-close");
  await options.click();
  const limit = page.locator("#buffer-option input");
  await limit.fill("1e2");
  await limit.press("Tab");
  await close.click();
  await options.click();
  await expect(limit).toHaveValue("100");
  await expect(output).toHaveText(retained);

  await limit.fill("");
  await limit.press("Tab");
  await close.click();
  await options.click();
  await expect(limit).toHaveValue("100");
  await expect(output).toHaveText(retained);

  await page.reload();
  await options.click();
  await expect(limit).toHaveValue("100");
});

test("real Options keeps the hex field, picker and input color synchronized", async ({ page }) => {
  await page.goto("/?entry=real");
  const options = page.locator("#button-client-options");
  await options.click();
  await page.getByRole("tab", { name: "Presentation", exact: true }).click();
  const hex = page.getByLabel("Input Font Color hex", { exact: true });
  const picker = page.getByLabel("Input Font Color picker", { exact: true });
  const input = page.locator("#inputBuffer");
  await hex.fill("7b9ae1");
  await hex.press("Tab");
  await expect(hex).toHaveValue("#7B9AE1");
  await expect(picker).toHaveValue("#7b9ae1");
  await expect(input).toHaveCSS("color", "rgb(123, 154, 225)");

  await picker.fill("#e1927b");
  await expect(hex).toHaveValue("#E1927B");
  await expect(input).toHaveCSS("color", "rgb(225, 146, 123)");
  await hex.fill("invalid");
  await hex.press("Tab");
  await expect(hex).toHaveValue("#E1927B");
  await expect(picker).toHaveValue("#e1927b");
  await expect(input).toHaveCSS("color", "rgb(225, 146, 123)");

  await page.reload();
  await options.click();
  await page.getByRole("tab", { name: "Presentation", exact: true }).click();
  await expect(hex).toHaveValue("#E1927B");
  await expect(picker).toHaveValue("#e1927b");
});

test("secondary presentation supplied by a URL agrees with controls, exported preferences and later visits", async ({ page }) => {
  await page.evaluate(() => window.localStorage.clear());
  await page.goto("/?of=menlo&cl=acid&oz=14&sof=courier&scl=snow&soz=18");
  await page.waitForFunction(() => window.outputTest);
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "Presentation", exact: true }).click();
  const mainFontSize = page.locator("#outfontsize-option input");
  await mainFontSize.fill("15.5");
  await mainFontSize.press("Tab");
  await page.getByRole("tab", { name: "Secondary Window", exact: true }).click();
  await expect(page.locator("#secondaryoutfont-option select")).toHaveValue("courier");
  await expect(page.locator("#secondarycolorset-option select")).toHaveValue("snow");
  await expect(page.locator("#secondaryoutfontsize-option input")).toHaveValue("18");
  await page.getByRole("tab", { name: "Import/Export", exact: true }).click();
  const saved = page.waitForEvent("download");
  await page.locator("#client-options-export").click();
  let json = "";
  for await (const chunk of await (await saved).createReadStream()) json += chunk;
  const prefs = JSON.parse(json).preferences;
  expect([prefs.secondaryoutfont, prefs.secondarycolorset, prefs.secondaryoutfontsize]).toEqual(["courier", "snow", 18]);
  await page.evaluate(() => window.outputTest.client.setClientOption("secondaryLineBufferFont", "lucida"));
  const imported = JSON.stringify({
    preferences: { ...prefs, outfontsize: [22], inputfontcolor: null, secondaryoutfontsize: "18" }
  });
  await page.locator("#client-options-import-file").setInputFiles({
    name: "url-options.json", mimeType: "application/json", buffer: Buffer.from(imported)
  });
  const importedPresentation = () => page.evaluate(() => {
    const state = window.outputTest.client.preferences;
    return [state.lineBufferFontSizePt, state.inputFontColor, state.secondaryLineBufferFont];
  });
  await expect.poll(importedPresentation).toEqual([15.5, "#EEEEEE", "courier"]);
  await page.goto("/");
  await page.waitForFunction(() => window.outputTest);
  expect(await page.evaluate(() => {
    const prefs = window.outputTest.client.preferences;
    return [prefs.secondaryLineBufferFont, prefs.secondaryColorSet, prefs.secondaryLineBufferFontSizePt];
  })).toEqual(["courier", "snow", 18]);
  expect(await importedPresentation()).toEqual([15.5, "#EEEEEE", "courier"]);

  await page.goto("/?sof=unknown&scl=unknown&soz=24.01&cs=false&ic=sample%23AABBCC");
  await page.waitForFunction(() => window.outputTest);
  expect(await page.evaluate(() => {
    const prefs = window.outputTest.client.preferences;
    return { hints: prefs.commandSuggestions, inputColor: prefs.inputFontColor };
  })).toEqual({ hints: false, inputColor: "#EEEEEE" });
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "Presentation", exact: true }).click();
  await page.getByRole("tab", { name: "Secondary Window", exact: true }).click();
  await expect(page.locator("#secondaryoutfont-option select")).toHaveValue("courier");
  await expect(page.locator("#secondarycolorset-option select")).toHaveValue("snow");
  await expect(page.locator("#secondaryoutfontsize-option input")).toHaveValue("18");
});

test("exported logs keep large wrapped and nowrap fonts readable with embedded or linked CSS", async ({ page }) => {
  const { css, logs } = await page.evaluate(async () => {
    const { manager, client, feed, exportSnapshot } = window.outputTest;
    client.preferences.sdwcNowrapBlocks = true;
    await feed("FIRST_BIG_LINE\n" + "wrapped words ".repeat(60) + "\n#$# SDWC-START-NOWRAP\nNOWRAP_ONE\nNOWRAP_TWO\n#$# SDWC-END-NOWRAP\nLAST_BIG_LINE\n");
    const logs = [];
    for (const font of ["standard", "courier"]) {
      client.preferences.lineBufferFont = font;
      client.preferences.lineBufferFontSizePt = 24;
      for (const inlineCss of [true, false]) logs.push((await exportSnapshot(await manager.snapshot(), { client, css: window.__LOG_EXPORT_CSS__, inlineCss })).join(""));
    }
    return { css: window.__LOG_EXPORT_CSS__, logs };
  });
  await page.route("https://**/*", (route) => route.abort());
  await page.route("https://play.sindome.org/css/client.css", (route) => route.fulfill({ contentType: "text/css", body: css }));
  for (const html of logs) {
    await page.goto("about:blank");
    await page.setContent(html);
    const layout = await page.evaluate(() => {
      const buffer = document.querySelector("#lineBuffer");
      const rows = [...buffer.querySelectorAll(":scope > div:not(.sdwc-nowrap-block), :scope > .sdwc-nowrap-block > div")];
      const boxes = rows.flatMap((row) => {
        const range = document.createRange();
        range.selectNodeContents(row);
        return [...range.getClientRects()].filter((box) => box.width > 0 && box.height > 0).map((box) => ({ top: box.top, bottom: box.bottom }));
      });
      // Chromium can return separate rectangles for text and trailing spaces
      // on the same visual line. Compare distinct lines, not those fragments.
      const lines = boxes.filter((box, index) => index === 0 || Math.abs(box.top - boxes[index - 1].top) > 1);
      return { fontSize: window.getComputedStyle(buffer).fontSize, lineHeight: window.getComputedStyle(buffer).lineHeight,
        overlapping: lines.filter((box, index) => index > 0 && box.top < lines[index - 1].bottom - 1), lines: lines.length };
    });
    expect(layout.fontSize).toBe("32px");
    expect(layout.lineHeight).toBe("40px");
    expect(layout.lines).toBeGreaterThan(6);
    expect(layout.overlapping).toEqual([]);
  }
});

test("the editor list stays hidden for IDE payloads and only shows live individual editor windows", async ({ page }) => {
  await page.evaluate(async () => {
    const { client, manager } = window.outputTest;
    window.fixtureIdeOpens = 0;
    client.openIDE = () => { window.fixtureIdeOpens++; };
    client.parseSocketData("#$# edit name: ide-one upload: @program foo\nline1\n.\n");
    await manager.idle();
    client.parseSocketData("#$# edit name: ide-two upload: @program foo\nline2\n");
    await manager.idle();
    client.parseSocketData(".\n");
    await manager.idle();
  });
  await expect(page.locator("#editor-list-view")).not.toBeVisible();
  expect(await page.evaluate(() => window.fixtureIdeOpens)).toBe(2);
  const opened = page.waitForEvent("popup");
  await page.evaluate(async () => {
    const { client, manager } = window.outputTest;
    client.preferences.editorType = "windows";
    client.parseSocketData("#$# edit name: individual upload: @program foo\nline3\n.\n");
    await manager.idle();
  });
  const editor = await opened;
  await expect(page.locator("#editor-list-view li")).toHaveCount(1);
  await expect(page.locator("#editor-list-view")).toContainText("individual");
  await page.locator("#editor-list-view a").click();
  await expect.poll(() => editor.isClosed()).toBe(true);
  await expect(page.locator("#editor-list-view")).not.toBeVisible();
});

test("presentation tabs save independent secondary display settings and keep logs styled as main", async ({ page }) => {
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "Presentation", exact: true }).click();
  await page.locator("#outfont-option select").selectOption("menlo");
  await page.locator("#colorset-option select").selectOption("acid");
  await page.getByRole("tab", { name: "Secondary Window", exact: true }).click();
  await expect(page.locator("#presentation-panel-secondary")).toContainText("Saved logs use Main Window presentation settings.");
  await expect(page.locator("#secondaryoutfont-option select")).toHaveValue("standard");
  await page.locator("#secondaryoutfont-option select").selectOption("courier");
  await page.locator("#secondarycolorset-option select").selectOption("snow");
  await page.locator("#secondaryoutfontsize-option input").fill("16");
  await page.locator("#secondaryoutfontsize-option input").press("Tab");
  await page.locator("#presentation-tab-secondary").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#presentation-tab-main")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#client-options-tab-fonts")).toHaveAttribute("aria-selected", "true");
  await page.locator("#outfontsize-option input").fill("12");
  await page.locator("#outfontsize-option input").press("Tab");
  await page.locator("#button-client-options-close").click();
  await expect(page.locator("#lineBuffer")).toHaveClass(/menloText/);
  await expect(page.locator("#secondaryBuffer")).not.toHaveClass(/menloText/);
  await page.reload();
  await page.waitForFunction(() => window.outputTest);
  await page.evaluate(async () => {
    window.outputTest.manager.updateSettings({ open: true, selected: ["team-chat"] });
    await window.outputTest.feed("MAIN_PRESENTATION\n[-][Team-Chat] SECONDARY_PRESENTATION\n");
  });
  await expect(page.locator("#secondaryBuffer")).toHaveClass(/courierText.*colorset-snow/);
  await expect(page.locator("#secondaryBuffer")).toHaveCSS("background-color", "rgb(226, 226, 226)");
  await expect(page.locator("#secondaryBuffer")).toHaveCSS("font-size", "21.3333px");
  const popup = await popOut(page);
  await expect(popup.locator("#secondaryBuffer")).toHaveClass(/courierText.*colorset-snow/);
  await expect(popup.locator("#secondaryBuffer")).toHaveCSS("background-color", "rgb(226, 226, 226)");
  const saved = page.waitForEvent("download");
  await page.locator("#button-save-mini").click();
  let html = "";
  for await (const chunk of await (await saved).createReadStream()) html += chunk;
  expect(html).toContain("id=\"lineBuffer\" class=\"menloText colorset-acid\" style=\"font-size:12pt;line-height:15pt\"");
  expect(html).toContain("SECONDARY_PRESENTATION");
  await popup.locator("[data-output-configure]").click();
  await page.getByRole("tab", { name: "Import/Export", exact: true }).click();
  const exported = page.waitForEvent("download");
  await page.locator("#client-options-export").click();
  let json = "";
  for await (const chunk of await (await exported).createReadStream()) json += chunk;
  expect(JSON.parse(json).preferences.secondaryoutfont).toBe("courier");
  await page.locator("#client-options-import-file").setInputFiles({ name: "older-options.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ preferences: { outfont: "lucida", colorset: "slither", outfontsize: 10 } })) });
  await expect(popup.locator("#secondaryBuffer")).toHaveClass(/lucidaText.*colorset-slither/);
  await expect(popup.locator("#secondaryBuffer")).toHaveCSS("font-size", "13.3333px");
  await page.locator("#client-options-import-file").setInputFiles({ name: "new-options.json", mimeType: "application/json", buffer: Buffer.from(json) });
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expect(page.locator("#secondaryBuffer")).toHaveClass(/courierText.*colorset-snow/);
  await page.locator("#client-options-reset-defaults").click();
  await expect.poll(() => popup.isClosed()).toBe(true);
  expect(await page.evaluate(() => window.outputTest.client.preferences.secondaryLineBufferFont)).toBe("standard");
  await page.reload();
  await page.waitForFunction(() => window.outputTest);
  expect(await page.evaluate(() => window.outputTest.client.preferences.secondaryColorSet)).toBe("normal");
});

test("real output placement and presentation follow the secondary pane into its own window", async ({ page }) => {
  await page.goto("/?entry=real");
  await page.locator("#button-output-split").click();
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "Presentation", exact: true }).click();
  await page.locator("#colorset-option select").selectOption("acid");
  await page.getByRole("tab", { name: "Secondary Window", exact: true }).click();
  await page.locator("#secondarycolorset-option select").selectOption("snow");
  await page.locator("#secondaryoutfont-option select").selectOption("courier");
  await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
  await page.getByLabel("Output layout", { exact: true }).selectOption("top");
  await page.locator("#button-client-options-close").click();

  const split = page.locator("#button-output-split");
  const divider = page.locator("#output-divider");
  const dock = page.locator("#output-secondary-panel");
  const workspace = page.locator("#output-workspace");
  await expect(divider).toHaveAttribute("aria-orientation", "horizontal");
  await expect(workspace).toHaveClass(/split-open/);
  await expect(dock).toBeVisible();
  await expect(split).toHaveAttribute("aria-expanded", "true");

  const companion = await popOut(page);
  await expect(dock).toBeHidden();
  await expect(divider).toBeHidden();
  await expect(workspace).not.toHaveClass(/split-open/);
  await expect(split).toHaveAttribute("aria-expanded", "true");
  const output = companion.locator("#secondaryBuffer");
  await expect(output).toHaveClass(/courierText.*colorset-snow/);
  const colors = await output.evaluate((element) => {
    const computed = window.getComputedStyle(element);
    return [computed.backgroundColor, computed.color];
  });
  const root = companion.locator("#browser-client");
  await expect(root).toHaveCSS("background-color", colors[0]);
  await expect(root).toHaveCSS("color", colors[1]);
  expect(await root.evaluate((element) => [
    element.style.getPropertyValue("--output-background"),
    element.style.getPropertyValue("--output-foreground")
  ])).toEqual(colors);
  await expect(page.locator("#lineBuffer")).toHaveClass(/colorset-acid/);

  await redockCompanion(companion);
  await expect(dock).toBeVisible();
  await expect(divider).toBeVisible();
  await expect(workspace).toHaveClass(/split-open/);
  await expect(page.locator("#secondaryBuffer")).toHaveClass(/courierText.*colorset-snow/);
});

test("grid nowrap blocks route intact through docked and popped-out views and unified logs", async ({ page }) => {
  await page.evaluate(async () => {
    const { manager, client, feed } = window.outputTest;
    client.preferences.sdwcNowrapBlocks = true;
    manager.updateSettings({ open: true, selected: ["grid-output"] });
    await feed("before grid\n#$# SDWC-START-NOWRAP\n\n\u001b[32m[g] GRID_HEADER " + "column ".repeat(100) + "\u001b[0m\n[g] GRID_BODY " + "column ".repeat(100) + "\n[g] GRID_SHORT " + "column ".repeat(22) + "\n");
  });
  await expect(page.locator("#secondaryBuffer")).toContainText("GRID_HEADER");
  await expect(page.locator("#lineBuffer")).not.toContainText("GRID_HEADER");
  const rows = page.locator("#secondaryBuffer .output-nowrap-row");
  await expect(rows).toHaveCount(4);
  const [headerLimit, bodyLimit, shortLimit] = await rows.evaluateAll((elements) =>
    elements.slice(1).map((row) => row.scrollWidth - row.clientWidth));
  const requested = shortLimit + 100;
  expect(Math.min(headerLimit, bodyLimit)).toBeGreaterThan(requested);
  await rows.nth(1).evaluate((row, position) => { row.scrollLeft = position; }, requested);
  const positions = () => rows.evaluateAll(async (elements) => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return elements.map((row) => Math.round(row.scrollLeft));
  });
  await expect.poll(positions).toEqual([0, requested, requested, shortLimit]);
  await page.evaluate(() => window.outputTest.feed("[g] GRID_LATER " + "column ".repeat(22) + "\n"));
  await expect(rows).toHaveCount(5);
  const lateLimit = await rows.last().evaluate((row) => row.scrollWidth - row.clientWidth);
  expect(requested).toBeGreaterThan(lateLimit);
  await expect.poll(positions).toEqual([0, requested, requested, shortLimit, lateLimit]);

  const popup = await popOut(page);
  await expect(popup.locator("#secondaryBuffer")).toContainText("GRID_BODY");
  await page.evaluate(() => window.outputTest.feed("[g] GRID_TAIL\n#$# SDWC-END-NOWRAP\nafter grid\n"));
  await expect(popup.locator("#secondaryBuffer")).toContainText("GRID_TAIL");
  await redockCompanion(popup);
  await expect(page.locator("#secondaryBuffer .output-nowrap-row")).toHaveCount(6);
  const downloading = page.waitForEvent("download");
  await page.locator("#button-save-mini").click();
  const stream = await (await downloading).createReadStream();
  let html = "";
  for await (const chunk of stream) html += chunk;
  expect(html).toContain("sdwc-nowrap-block");
  expect(html).toContain("xterm256-Green");
  const labels = ["before grid", "GRID_HEADER", "GRID_BODY", "GRID_SHORT", "GRID_LATER", "GRID_TAIL", "after grid"];
  for (let i = 1; i < labels.length; i++) expect(html.indexOf(labels[i])).toBeGreaterThan(html.indexOf(labels[i - 1]));
  for (const label of labels) expect(html.split(label)).toHaveLength(2);
  await page.locator("#button-output-split").click();
  await expect(page.locator("#lineBuffer")).toContainText("GRID_TAIL");
});

test("nowrap grids keep their horizontal scroll positions independent", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.evaluate(async () => {
    const { manager, client, feed } = window.outputTest;
    client.preferences.sdwcNowrapBlocks = true;
    manager.updateSettings({ open: true, selected: ["grid-output"] });
    const grid = (label) => "#$# SDWC-START-NOWRAP\n[g] " + label + " first " + "column ".repeat(100)
      + "\n[g] " + label + " second " + "column ".repeat(100) + "\n#$# SDWC-END-NOWRAP\n";
    await feed(grid("Alpha") + grid("Beta"));
  });
  const rows = page.locator("#secondaryBuffer .output-nowrap-row");
  await expect(rows).toHaveCount(4);
  const positions = () => rows.evaluateAll(async (elements) => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return elements.map((element) => Math.round(element.scrollLeft));
  });
  await rows.filter({ hasText: "Beta first" }).evaluate((element) => { element.scrollLeft = 220; });
  await expect.poll(positions).toEqual([0, 0, 220, 220]);
  await rows.filter({ hasText: "Alpha second" }).evaluate((element) => { element.scrollLeft = 80; });
  await expect.poll(positions).toEqual([80, 80, 220, 220]);

  const afterPrune = await rows.filter({ hasText: "Beta first" }).evaluate((row) => {
    const { manager, client } = window.outputTest;
    const alpha = row.parentElement.firstElementChild;
    client.preferences.performanceBuffer = 2;
    manager.prune();
    const indexed = manager.views.secondary.index.length;
    const oldRowStillMounted = alpha.isConnected && alpha.textContent.includes("Alpha first");
    // Deliver the scroll event before the scheduled repaint removes Alpha.
    row.scrollLeft = 150;
    row.dispatchEvent(new window.Event("scroll"));
    return { indexed, oldRowStillMounted };
  });
  expect(afterPrune).toEqual({ indexed: 2, oldRowStillMounted: true });
  await expect(rows).toHaveCount(2);
  await expect.poll(positions).toEqual([150, 150]);
  expect(errors).toEqual([]);
});

test("pop-out transfers one secondary index and preserves paused history through repeated redocking", async ({ page, browserName }) => {
  await page.evaluate(async () => {
    const { manager, feed } = window.outputTest;
    manager.updateSettings({ open: true, position: "left", secondarySize: 40, selected: ["team-chat"] });
    for (let start = 0; start < 20_000; start += 2500) {
      await feed(Array.from({ length: 2500 }, (_, i) => "[-][Team-Chat] transfer " + (start + i)).join("\n") + "\n");
    }
    manager.views.secondary.jump(500);
    window.transferIndex = manager.views.secondary.index;
    window.transferGeneration = manager.generation;
    await feed("[-][Team-Chat] unread after pause\nmain after pause\n");
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    const popup = await popOut(page);
    expect(await page.evaluate(() => {
      const { manager } = window.outputTest;
      return { sameIndex: manager.views.secondary.index === window.transferIndex, sameGeneration: manager.generation === window.transferGeneration,
        paused: manager.views.secondary.paused, unread: manager.views.secondary.unread, anchor: manager.views.secondary.anchor.id };
    })).toEqual({ sameIndex: true, sameGeneration: true, paused: true, unread: 1, anchor: 500 });
    await expect(page.locator("#output-divider")).not.toBeVisible();
    expect(await popup.locator("[data-output-id]").count()).toBeLessThan(400);
    await page.evaluate(() => {
      const view = window.outputTest.manager.views.secondary;
      window.retiredOutputHosts ||= [];
      window.retiredOutputHosts.push(new WeakRef(view), new WeakRef(view.element.ownerDocument));
    });
    if (attempt === 0) await redockCompanion(popup);
    else if (attempt === 1) await page.locator("#button-output-split").click();
    else await popup.close();
    await expect(page.locator("#output-secondary-panel")).toBeVisible();
    await expect(page.locator("#output-workspace")).toHaveAttribute("data-position", "left");
    expect(await page.evaluate(() => window.outputTest.manager.views.secondary.index === window.transferIndex)).toBe(true);
  }
  if (browserName === "chromium") {
    const cdp = await page.context().newCDPSession(page);
    await expect.poll(async () => {
      await cdp.send("HeapProfiler.collectGarbage");
      return page.evaluate(() => window.retiredOutputHosts.filter((reference) => reference.deref()).length);
    }, { message: "closed companion documents and retired renderers must be collectible" }).toBe(0);
    await cdp.detach();
  }
});

test("detached Pause toggles only secondary scrolling and honors prevented shortcuts", async ({ page }) => {
  await page.evaluate(() => {
    window.outputTest.manager.updateSettings({ open: true, selected: ["team-chat"] });
    return window.outputTest.feed("main output\n[-][Team-Chat] secondary output\n");
  });
  const popup = await popOut(page);
  const announcement = page.locator("#output-announcements");
  const selectionCleared = "The text selection was cleared while transferring the output window.";
  await expect(announcement).not.toHaveText(selectionCleared);
  const secondary = popup.getByRole("region", { name: "Secondary output", exact: true });
  const paused = () => page.evaluate(() => {
    const { views } = window.outputTest.manager;
    return [views.main.paused, views.secondary.paused];
  });
  await secondary.focus();
  await expect.poll(paused).toEqual([false, false]);
  await secondary.evaluate((element) => {
    window.addEventListener("keydown", (event) => {
      element.dataset.shortcutResult = event.key + ":" + event.defaultPrevented;
    });
  });
  await popup.keyboard.press("a");
  await expect(secondary).toHaveAttribute("data-shortcut-result", "a:false");
  expect(await paused()).toEqual([false, false]);
  await popup.keyboard.press("Pause");
  await expect(secondary).toHaveAttribute("data-shortcut-result", "Pause:true");
  await expect.poll(paused).toEqual([false, true]);

  await secondary.evaluate((element) => {
    element.addEventListener("keydown", (event) => { event.preventDefault(); }, { once: true });
  });
  await popup.keyboard.press("Pause");
  expect(await paused()).toEqual([false, true]);

  await popup.keyboard.press("Pause");
  await expect.poll(paused).toEqual([false, false]);
  await redockCompanion(popup);
  await expect(page.locator("#output-secondary-panel")).toBeVisible();
  await expect(announcement).not.toHaveText(selectionCleared);
});

test("real companion redock requests input focus only when the user chooses Redock", async ({ page }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  await page.addInitScript(() => {
    window.localStorage.setItem("dc-output-windows", JSON.stringify({ version: 1, open: true, selected: ["team-chat"] }));
  });
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previous);
  await page.request.post("/fixture/data", { data: { text: "[-][Team-Chat] retained on redock\r\n" } });
  const output = page.locator("#secondaryBuffer");
  const options = page.locator("#button-client-options");
  const input = page.locator("#inputBuffer");
  await expect(output).toContainText("retained on redock");

  const focusRequests = await observeWindowFocusRequests(page);
  await input.evaluate((element) => {
    const focus = element.focus.bind(element);
    element.redockFocusRequests = 0;
    element.focus = (options) => {
      if (options?.preventScroll) element.redockFocusRequests++;
      focus(options);
    };
  });
  const inputFocusRequests = () => input.evaluate((element) => element.redockFocusRequests);
  let companion = await popOut(page);
  await expect(companion.locator("#secondaryBuffer")).toContainText("retained on redock");
  await page.bringToFront();
  await options.focus();
  await expect(options).toBeFocused();
  await companion.evaluate(() => window.close());
  await expect.poll(() => companion.isClosed()).toBe(true);
  await expect(output).toBeVisible();
  await expect(options).toBeFocused();
  expect(await focusRequests()).toBe(0);
  expect(await inputFocusRequests()).toBe(0);

  companion = await popOut(page);
  await expect(companion.locator("#secondaryBuffer")).toContainText("retained on redock");
  await redockCompanion(companion);
  await expect.poll(() => companion.isClosed()).toBe(true);
  await expect.poll(focusRequests).toBe(1);
  await expect.poll(inputFocusRequests).toBe(1);
  await expect(output).toContainText("retained on redock");

  companion = await popOut(page);
  await expect(companion.locator("#secondaryBuffer")).toContainText("retained on redock");
  await page.bringToFront();
  const dialogs = [];
  page.on("dialog", (dialog) => dialogs.push(dialog.message()));
  const redock = page.getByRole("button", { name: "REDOCK", exact: true });
  await redock.click();
  await expect.poll(() => companion.isClosed()).toBe(true);
  await expect(page.getByRole("button", { name: "CLOSE SPLIT", exact: true })).toBeVisible();
  await expect(output).toContainText("retained on redock");
  await expect(page.locator("#lineBuffer")).not.toContainText("retained on redock");
  await expect.poll(inputFocusRequests).toBe(2);
  expect(dialogs).toEqual([]);
});

test("the real client announces a failed companion load and can retry without losing output", async ({ page, context }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  await page.addInitScript(() => {
    window.localStorage.setItem("dc-output-windows", JSON.stringify({ version: 1, open: true, selected: ["team-chat"] }));
  });
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previous);
  const feed = (text) => page.request.post("/fixture/data", { data: { text: "[-][Team-Chat] " + text + "\r\n" } });
  await feed("before the failure");
  const output = page.locator("#secondaryBuffer");
  const announcement = page.locator("#output-announcements");
  await expect(output).toContainText("before the failure");

  // The actual companion entry script still loads, but its response has no usable output element.
  await context.route("**/output-window/", async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    const bufferId = "id=\"secondaryBuffer\"";
    expect(html).toContain(bufferId);
    await route.fulfill({ response, body: html.replace(bufferId, "id=\"unavailableBuffer\"") });
  }, { times: 1 });
  const focusRequests = await observeWindowFocusRequests(page);
  await page.locator("#button-output-popout").click();
  await expect(announcement).toHaveAttribute("aria-live", "polite");
  await expect(announcement).toHaveText("The pop-out could not load. Secondary output remains docked.");
  expect(await focusRequests()).toBe(0);
  await expect(output).toContainText("before the failure");
  await feed("after the failure");
  await expect(output).toContainText("after the failure");

  const popup = await popOut(page);
  await expect(popup.locator("#secondaryBuffer")).toContainText("before the failure");
  await expect(popup.locator("#secondaryBuffer")).toContainText("after the failure");
  await redockCompanion(popup);
  await expect(output).toContainText("after the failure");
});

test("companion controls announce selection transfer, pause locally, and redock from Options", async ({ page }) => {
  await page.evaluate(async () => {
    const { manager, feed } = window.outputTest;
    manager.updateSettings({ open: true, selected: ["team-chat"] });
    await feed("main stays here\n[-][Team-Chat] selection transfers\n");
  });
  const launch = page.locator("#button-output-popout");
  await launch.focus();
  const dock = page.locator("#secondaryBuffer");
  await dock.getByText("[-][Team-Chat] selection transfers", { exact: true }).evaluate((row) => {
    const selection = document.getSelection();
    const mainText = document.querySelector("#lineBuffer .output-row").firstChild;
    selection.setBaseAndExtent(row.firstChild, 5, mainText, 4);
  });
  expect(await page.evaluate(() => document.getSelection().isCollapsed)).toBe(false);
  const opened = page.waitForEvent("popup");
  await page.keyboard.press("Enter");
  const popup = await opened;
  await expect(page.locator("#button-output-split")).toHaveText("REDOCK");
  await expect(page.locator("#output-announcements")).toHaveText("The text selection was cleared while transferring the output window.");
  expect(await page.evaluate(() => document.getSelection().rangeCount)).toBe(0);
  await expect(popup.locator("#secondaryBuffer")).toContainText("selection transfers");
  await expect(popup.locator("#output-popout-status")).toBeEmpty();
  await expect(popup.locator("#output-find-scope")).toHaveValue("secondary");
  await expect(popup.locator("#output-find-scope")).toBeHidden();

  await popup.getByRole("button", { name: "Pause secondary scrolling" }).click();
  await expect(popup.getByRole("button", { name: "Resume secondary scrolling" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pause main scrolling" })).toBeVisible();
  await popup.getByRole("button", { name: "Resume secondary scrolling" }).click();
  await expect(popup.getByRole("button", { name: "Pause secondary scrolling" })).toBeVisible();

  const workspace = popup.locator("#output-workspace");
  const headerHeight = () => workspace.evaluate((element) =>
    parseFloat(element.style.getPropertyValue("--secondary-header-height")));
  await expect.poll(headerHeight).toBeGreaterThanOrEqual(32);
  const height = await popup.locator(".output-panel-header").evaluate((header) => {
    header.style.minHeight = "96px";
    return header.getBoundingClientRect().height;
  });
  expect(height).toBeGreaterThan(80);
  await expect.poll(headerHeight).toBe(height);
  await expect(popup.locator("#secondaryBuffer")).toHaveCSS("padding-top", `${height + 10}px`);

  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
  await expect(page.locator("#output-placement-status")).toHaveText("Secondary output is popped out.");
  await page.locator("#output-options-redock").click();
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expect(page.locator("#output-placement-status")).toBeEmpty();
  await expect(page.locator("#output-options-redock")).toBeHidden();
  await page.locator("#button-client-options-close").click();
  await expect(dock).toContainText("selection transfers");
  await expect(page.locator("#lineBuffer")).toContainText("main stays here");
});

test("companion Find, filters, themes, media, pruning and clearing use the shared session", async ({ page }) => {
  await page.route("https://media.example/popout.png", (route) => route.fulfill({ contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20'></svg>" }));
  await page.evaluate(async () => {
    const { manager, feed, client } = window.outputTest;
    client.preferences.imagePreview = true;
    manager.updateSettings({ open: true, selected: ["team-chat"] });
    await feed("main before\n[-][Team-Chat] https://media.example/popout.png\n" + Array.from({ length: 1000 }, (_, i) => "[-][Team-Chat] find row " + i).join("\n") + "\n");
  });
  const popup = await popOut(page);
  await popup.locator("#button-output-find").click();
  await expect(popup.getByRole("search", { name: "Find in output" })).toBeVisible();
  await expect(popup.locator("label:has(#output-find-scope)")).toBeHidden();
  await expect(popup.locator("#output-find-scope")).toBeHidden();
  await expect(popup.locator("#output-find-scope")).toHaveValue("secondary");
  await popup.locator("#output-find-query").fill("main before");
  await expect(popup.locator("#output-find-count")).toHaveText("No matches");
  await popup.locator("#output-find-query").fill("find row 123");
  await expect(popup.locator("mark")).toHaveText("find row 123");
  await popup.locator("#output-find-query").press("Escape");
  await popup.locator("[data-output-configure]").click();
  await expect(page.locator("#client-options-tab-output")).toHaveAttribute("aria-selected", "true");
  await page.locator("#button-client-options-close").click();
  await page.evaluate(() => {
    const { manager, client } = window.outputTest;
    client.buffer.classList.remove("colorset-acid");
    client.buffer.classList.add("colorset-snow");
    client.preferences.secondaryColorSet = "snow";
    manager.refreshPresentation();
    manager.views.secondary.jump(2);
  });
  await expect(popup.locator("#secondaryBuffer")).toHaveClass(/colorset-snow/);
  await expect(popup.locator("img")).toHaveCount(0);
  await popup.locator("[data-output-media]").click();
  await expect(popup.locator("img")).toHaveCount(1);
  await page.evaluate(() => {
    const { manager, client } = window.outputTest;
    client.preferences.performanceBuffer = 5;
    manager.prune();
  });
  await expect(popup.locator("img")).toHaveCount(0);
  await page.evaluate(() => window.outputTest.manager.clear());
  await expect(popup.locator("#output-secondary-help")).toContainText("Waiting for matching output.");
  expect(await page.evaluate(() => window.outputTest.manager.history.length)).toBe(0);
  await popup.close();
});

test("real companion Find tracks new output and resets after Clear Buffer", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  await page.addInitScript(() => {
    window.localStorage.setItem("dc-output-windows", JSON.stringify({ version: 1, open: true, selected: ["team-chat"] }));
  });
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previous);
  await page.evaluate(() => { window.gameName = "Companion Fixture"; });
  const feed = (text) => page.request.post("/fixture/data", { data: { text } });
  await feed("main needle\r\n[-][Team-Chat] first needle\r\n[-][Team-Chat] second needle\r\n");
  await expect(page.locator("#secondaryBuffer")).toContainText("second needle");
  const popup = await popOut(page);
  await expect(popup).toHaveTitle("Secondary Output — Companion Fixture");
  const output = popup.locator("#secondaryBuffer");
  const count = popup.locator("#output-find-count");
  const form = popup.getByRole("search", { name: "Find in output" });
  await popup.getByRole("button", { name: "Find", exact: true }).click();
  const query = form.getByRole("searchbox", { name: "Find" });
  await query.fill("needle");
  await expect(count).toHaveText("1 of 2");
  await expect(output.locator("mark")).toHaveText("needle");
  await feed("another main needle\r\n[-][Team-Chat] third needle\r\n");
  await expect(count).toHaveText("1 of 3");
  await query.press("Shift+F3");
  await expect(count).toHaveText("3 of 3");
  await expect(output.getByRole("listitem").filter({ hasText: "third needle" }).locator("mark")).toHaveText("needle");

  // The opener still exports the unified log while the window is detached.
  await page.bringToFront();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save session log" }).click();
  let html = "";
  for await (const part of await (await downloading).createReadStream()) html += part;
  expect(html).toMatch(/main needle[\s\S]+first needle[\s\S]+second needle[\s\S]+another main needle[\s\S]+third needle/);
  await expect(popup.locator("#output-popout-status")).toHaveText("Log saved.");

  const clear = page.locator("#button-clear-buffer");
  const countAtClear = await count.evaluateHandle((element) => {
    const observed = {};
    const button = window.opener.document.querySelector("#button-clear-buffer");
    // Observe Clear before a later incremental search can discard stale results.
    button.addEventListener("click", () => { observed.text = element.textContent; }, { once: true });
    return observed;
  });
  await clear.click();
  expect(popup.isClosed()).toBe(false);
  expect(await countAtClear.evaluate((observed) => observed.text)).toBe("No matches");
  await countAtClear.dispose();
  await expect(query).toHaveValue("needle");
  await expect(output.locator("mark")).toHaveCount(0);
  await feed("new main needle\r\n[-][Team-Chat] replacement needle\r\n");
  await expect(count).toHaveText("1 of 1");
  await query.press("Enter");
  await expect(output.getByRole("listitem").filter({ hasText: "replacement needle" }).locator("mark")).toHaveText("needle");
  await redockCompanion(popup);
  await expect(page.locator("#secondaryBuffer")).toContainText("replacement needle");

  await page.evaluate(() => { window.gameName = ""; });
  await expect(await popOut(page)).toHaveTitle("Secondary Output — Webclient");
});

test("clearing the main buffer aborts a pending detached Find snapshot", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await page.evaluate(async () => {
    const { manager, feed } = window.outputTest;
    manager.updateSettings({ open: true, selected: ["team-chat"] });
    await feed("[-][Team-Chat] old needle\n");
  });
  const popup = await popOut(page);
  await popup.getByRole("button", { name: "Find", exact: true }).click();
  const query = popup.getByRole("searchbox", { name: "Find" });
  const count = popup.locator("#output-find-count");
  await expect(count).toHaveText("");
  await page.evaluate(() => {
    const { manager } = window.outputTest;
    const snapshot = manager.snapshot;
    manager.snapshot = async (signal, ...bounds) => {
      manager.snapshot = snapshot;
      const result = await snapshot.call(manager, signal, ...bounds);
      const gate = Promise.withResolvers();
      window.pendingDetachedFind = { signal, release: gate.resolve };
      await gate.promise;
      return result;
    };
  });
  await query.fill("needle");
  await expect.poll(() => page.evaluate(() => window.pendingDetachedFind?.signal.aborted)).toBe(false);
  await page.bringToFront();
  await page.locator("#button-clear-buffer").click();
  const aborted = await page.evaluate(() => {
    const pending = window.pendingDetachedFind;
    pending.release();
    return pending.signal.aborted;
  });
  expect(aborted).toBe(true);
  expect(popup.isClosed()).toBe(false);
  await expect(count).toHaveText("No matches");
  await page.evaluate(() => window.outputTest.feed("[-][Team-Chat] new needle\n"));
  await expect(count).toHaveText("1 of 1");
  await expect(popup.locator("#secondaryBuffer")).not.toContainText("old needle");
});

test("Find highlights only the matching text across styled output spans", async ({ page }) => {
  await page.evaluate(() => window.outputTest.feed(
    "first \u001b[32mstyled prefix\u001b[0m https://example.invalid/sample.png before \u001b[31mneedle\u001b[34mwork\u001b[0m after\n" +
    "second \u001b[35mshorter prefix\u001b[0m \u001b[33ma few words before need\u001b[0mlework at the end\n"
  ));
  await page.locator("#button-output-find").click();
  const query = page.locator("#output-find-query");
  await query.fill("needlework");
  const buffer = page.locator("#lineBuffer");
  const first = buffer.getByRole("listitem").filter({ hasText: "first styled prefix" });
  const second = buffer.getByRole("listitem").filter({ hasText: "second shorter prefix" });
  const count = page.locator("#output-find-count");

  await expect(first.getByRole("button", { name: "Toggle media preview" })).toHaveAttribute("aria-expanded", "false");
  await expect(count).toHaveText("1 of 2");
  await expect(first.locator("mark")).toHaveText(["needle", "work"]);
  await expect(second.locator("mark")).toHaveCount(0);
  await query.press("Enter");
  await expect(count).toHaveText("2 of 2");
  await expect(first.locator("mark")).toHaveCount(0);
  await expect(second.locator("mark")).toHaveText(["need", "lework"]);
  await query.press("Escape");
  await expect(buffer.locator("mark")).toHaveCount(0);
  await expect(second).toHaveText("second shorter prefix a few words before needlework at the end");
});

test("the real Find highlights displayed text after complete and ANSI-split host tags", async ({ page }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previous);
  await page.request.post("/fixture/data", { data: { text:
    "first [host=example.invalid] needle tail\r\nsecond [ho\u001b[31mst=example.invalid\u001b[0m] needle tail\r\n"
  } });
  const first = page.locator("#lineBuffer [data-output-id]").filter({ hasText: "first example.invalid needle tail" });
  const second = page.locator("#lineBuffer [data-output-id]").filter({ hasText: "second [host=example.invalid] needle tail" });
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await page.locator("#button-output-find").click();
  const query = page.locator("#output-find-query");
  const count = page.locator("#output-find-count");
  await query.fill("needle");
  await expect(count).toHaveText("1 of 2");
  await expect(first.locator("mark")).toHaveText("needle");
  await query.press("Enter");
  await expect(count).toHaveText("2 of 2");
  await expect(second.locator("mark")).toHaveText("needle");

  await query.fill("[host=");
  await expect(count).toHaveText("1 of 1");
  await expect(first.locator("mark")).toHaveCount(0);
  await expect(second.locator("mark")).toHaveText(["[ho", "st="]);
});

test("Find shortcuts respect modifiers and the active dialog", async ({ page }) => {
  await page.goto("/?entry=real");
  const input = page.locator("#inputBuffer");
  const query = page.locator("#output-find-query");
  await input.press("Control+f");
  await expect(query).toBeFocused();
  await query.press("Escape");
  await expect(query).toBeHidden();
  await expect(input).toBeFocused();

  const dispatch = (element, keys, consumed = false) => element.evaluate((target, { keys, consumed }) => {
    const event = new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...keys });
    if (consumed) event.preventDefault();
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }, { keys, consumed });
  for (const keys of [{ key: "f" }, { key: "f", ctrlKey: true, altKey: true }, { key: "x", ctrlKey: true }]) {
    expect(await dispatch(input, keys)).toBe(false);
    await expect(query).toBeHidden();
  }
  for (const key of ["Escape", "F3"]) {
    expect(await dispatch(input, { key })).toBe(false);
  }
  expect(await dispatch(input, { key: "f", ctrlKey: true }, true)).toBe(true);
  await expect(query).toBeHidden();
  expect(await dispatch(input, { key: "F", metaKey: true })).toBe(true);
  await expect(query).toBeFocused();
  expect(await dispatch(query, { key: "F3" })).toBe(true);
  expect(await dispatch(query, { key: "Escape" })).toBe(true);
  await expect(query).toBeHidden();

  await page.locator("#button-client-options").click();
  const general = page.getByRole("tab", { name: "General", exact: true });
  expect(await dispatch(general, { key: "f", ctrlKey: true })).toBe(false);
  await expect(query).toBeHidden();
  await page.locator("#button-client-options-close").click();

  await input.press("Control+r");
  const historyQuery = page.locator("#history-search-query");
  await expect(historyQuery).toBeVisible();
  expect(await dispatch(historyQuery, { key: "f", ctrlKey: true })).toBe(false);
  await expect(query).toBeHidden();
});

test("the real Find Match case control reindexes matches and navigation wraps", async ({ page }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previous);
  await page.request.post("/fixture/data", { data: { text: "first needle\r\nsecond Needle\r\nlast NEEDLE\r\n" } });
  const buffer = page.locator("#lineBuffer");
  await expect(buffer).toContainText("last NEEDLE");
  await page.locator("#button-output-find").click();
  const query = page.locator("#output-find-query");
  const count = page.locator("#output-find-count");
  const mark = buffer.locator("mark");
  const caseControl = page.getByLabel("Match case");
  await query.fill("Needle");
  await expect(count).toHaveText("1 of 3");
  await expect(mark).toHaveText("needle");

  await caseControl.check();
  await expect(count).toHaveText("1 of 1");
  await expect(mark).toHaveText("Needle");
  await caseControl.uncheck();
  await expect(count).toHaveText("1 of 3");
  await expect(mark).toHaveText("needle");

  await query.press("Shift+F3");
  await expect(count).toHaveText("3 of 3");
  await expect(mark).toHaveText("NEEDLE");
  await query.press("F3");
  await expect(count).toHaveText("1 of 3");
  await expect(mark).toHaveText("needle");

  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await query.fill("unmatched query");
  await expect(count).toHaveText("No matches");
  await page.getByRole("button", { name: "Next match" }).click();
  await page.getByRole("button", { name: "Previous match" }).click();
  await expect(mark).toHaveCount(0);
  await expect(count).toHaveText("No matches");
  await query.fill("Needle");
  await expect(count).toHaveText("1 of 3");
  await expect(mark).toHaveText("needle");
  await caseControl.check();
  await expect(count).toHaveText("1 of 1");
  await expect(mark).toHaveText("Needle");
  const appended = await page.request.post("/fixture/data", {
    data: { text: "excluded needle arrival\r\nnew Needle arrival\r\n" }
  });
  expect(appended.ok()).toBe(true);
  await expect(count).toHaveText("1 of 2");
  await expect(buffer.locator("mark").locator("..")).toHaveText("second Needle");
  await query.press("F3");
  await expect(count).toHaveText("2 of 2");
  await expect(buffer.locator("mark").locator("..")).toHaveText("new Needle arrival");

  await query.fill("future marker");
  await expect(count).toHaveText("No matches");
  await query.press("F3");
  const firstMatches = await page.request.post("/fixture/data", {
    data: { text: "future marker first\r\nfuture marker last\r\n" }
  });
  expect(firstMatches.ok()).toBe(true);
  await expect(count).toHaveText("1 of 2");
  await expect(mark).toHaveCount(0);
  await page.getByRole("button", { name: "Previous match" }).click();
  await expect(count).toHaveText("2 of 2");
  await expect(mark.locator("..")).toHaveText("future marker last");
  expect(errors).toEqual([]);
});

test("real Find reindexes retained output when the Secondary scope closes and history clears", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 720 });
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previous);
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
  await page.getByRole("tab", { name: /^Player Filters/ }).click();
  await page.getByLabel("Grid Output", { exact: true }).check();
  await page.locator("#button-client-options-close").click();

  const split = page.locator("#button-output-split");
  const main = page.locator("#lineBuffer");
  const secondary = page.locator("#secondaryBuffer");
  const form = page.getByRole("search", { name: "Find in output" });
  const query = form.getByRole("searchbox");
  const scope = form.getByRole("combobox", { name: "In" });
  const count = form.getByRole("status");
  const next = form.getByRole("button", { name: "Next match" });
  const feed = (text) => page.request.post("/fixture/data", { data: { text } });
  await split.click();
  await feed("needle main first\r\n[g] needle secondary first\r\nneedle main last\r\n[g] needle secondary last\r\n");
  await expect(main).toContainText("needle main last");
  await expect(secondary).toContainText("needle secondary last");
  await page.locator("#button-output-find").click();
  await query.fill("needle");
  await scope.selectOption("secondary");
  await expect(count).toHaveText("1 of 2");
  await expect(secondary.locator("mark")).toHaveText("needle");
  await expect(main.locator("mark")).toHaveCount(0);

  await split.click();
  await expect(form).toBeVisible();
  await expect(scope).toHaveValue("all");
  await expect(scope.locator("option[value=secondary]")).toBeDisabled();
  await expect(count).toHaveText("1 of 4");
  await next.click();
  await expect(count).toHaveText("2 of 4");
  await expect(main.getByRole("listitem").filter({ hasText: "needle secondary first" }).locator("mark")).toHaveText("needle");

  await page.locator("#button-clear-buffer").click();
  await expect(query).toHaveValue("needle");
  await expect(count).toHaveText("No matches");
  await expect(main.locator("mark")).toHaveCount(0);
  await feed("ordinary after clear\r\nneedle new first\r\nneedle new last\r\n");
  await expect(count).toHaveText("1 of 2");
  await next.click();
  await expect(count).toHaveText("2 of 2");
  await expect(main.getByRole("listitem").filter({ hasText: "needle new last" }).locator("mark")).toHaveText("needle");
});

test("Find ignores an older snapshot while the next query debounces", async ({ page }) => {
  await page.evaluate(() => window.outputTest.feed("old needle\nnew replacement\n"));
  await page.locator("#button-output-find").click();
  const query = page.locator("#output-find-query");
  await expect(page.locator("#output-find-count")).toBeEmpty();
  await page.evaluate(() => {
    const { manager } = window.outputTest;
    const snapshot = manager.snapshot.bind(manager);
    manager.snapshot = () => {
      manager.snapshot = snapshot;
      const pending = Promise.withResolvers();
      window.releaseFindSnapshot = () => pending.resolve(manager.history.snapshot());
      return pending.promise;
    };
    const view = manager.views.main;
    const jump = view.jump.bind(view);
    window.fixtureFindJumps = [];
    view.jump = (id, ...args) => {
      window.fixtureFindJumps.push(id);
      return jump(id, ...args);
    };
  });
  await query.fill("needle");
  await page.waitForFunction(() => Boolean(window.releaseFindSnapshot));
  await query.evaluate((input) => {
    input.value = "replacement";
    input.dispatchEvent(new Event("input"));
    window.releaseFindSnapshot();
  });
  const match = page.locator("#lineBuffer mark");
  await expect(match).toHaveText("replacement");
  const current = await match.evaluate((mark) => Number(mark.closest("[data-output-id]").dataset.outputId));
  expect(await page.evaluate(() => window.fixtureFindJumps)).toEqual([current]);
});

test("submitting a newly edited Find query cannot navigate the old results", async ({ page }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previous);
  await page.request.post("/fixture/data", { data: { text: "first needle\r\nsecond needle\r\nnew replacement\r\n" } });
  const buffer = page.locator("#lineBuffer");
  await expect(buffer).toContainText("new replacement");
  await page.locator("#button-output-find").click();
  const query = page.locator("#output-find-query");
  const count = page.locator("#output-find-count");
  await query.fill("needle");
  await expect(count).toHaveText("1 of 2");
  await expect(buffer.locator("mark")).toHaveText("needle");

  // Submitting in the same input task keeps the debounce from starting first.
  const statusBeforeSearch = await query.evaluate(async (input) => {
    input.value = "replacement";
    input.dispatchEvent(new Event("input"));
    input.form.requestSubmit();
    await Promise.resolve();
    return document.querySelector("#output-find-count").textContent;
  });
  expect(statusBeforeSearch).not.toBe("2 of 2");
  await expect(count).toHaveText("1 of 1");
  await expect(buffer.locator("mark")).toHaveText("replacement");
});

test("reopening Find does not jump on a query typed before closing", async ({ page }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previous);
  await page.request.post("/fixture/data", { data: { text: "first needle\r\nsecond needle\r\n" } });
  await expect(page.locator("#lineBuffer")).toContainText("second needle");
  await page.locator("#button-output-find").click();
  const query = page.locator("#output-find-query");
  const count = page.locator("#output-find-count");
  const mark = page.locator("#lineBuffer mark");
  await expect(count).toBeEmpty();

  // Keep the close and reopen inside the pending input debounce.
  await query.evaluate((input) => {
    input.value = "needle";
    input.dispatchEvent(new Event("input"));
    document.querySelector("#output-find-close").click();
    document.querySelector("#button-output-find").click();
  });
  await expect(query).toBeFocused();
  await expect(count).toHaveText("1 of 2");
  await page.evaluate(() => new Promise((resolve) => window.setTimeout(resolve, 180)));
  await expect(mark).toHaveCount(0);
  await query.press("Enter");
  await expect(count).toHaveText("2 of 2");
  await expect(mark).toHaveText("needle");
});

test("closing Find clears the highlight even when the next result waits for indexing", async ({ page }) => {
  await page.evaluate(() => window.outputTest.feed("first needle\nsecond needle\n"));
  await page.locator("#button-output-find").click();
  const query = page.locator("#output-find-query");
  await query.fill("needle");
  await expect(page.locator("#output-find-count")).toHaveText("1 of 2");
  await expect(page.locator("#lineBuffer mark")).toHaveText("needle");

  await page.evaluate(() => {
    const index = Promise.withResolvers();
    window.releaseFindIndex = index.resolve;
    window.outputTest.manager.whenIndexed = () => {
      window.findJumpWaiting = true;
      return index.promise;
    };
  });
  await query.press("Enter");
  await page.waitForFunction(() => window.findJumpWaiting);
  await page.locator("#output-find-close").click();
  await page.evaluate(async () => {
    window.releaseFindIndex();
    await new Promise(requestAnimationFrame);
  });
  await expect(page.locator("#output-find")).toBeHidden();
  await expect(page.locator("#lineBuffer mark")).toHaveCount(0);
  expect(await page.evaluate(() => window.outputTest.manager.views.main.highlight)).toBeNull();
});

test("main Find locates popped-out output and reload closes the companion without restoring a popup", async ({ page }) => {
  await page.evaluate(async () => {
    window.outputTest.manager.updateSettings({ open: true, selected: ["team-chat"] });
    await window.outputTest.feed("first needle in main\n[-][Team-Chat] needle in companion\nlast needle in main\n");
  });
  const popup = await popOut(page);
  // Count focus requests without assuming how the desktop activates windows.
  for (const windowPage of [page, popup]) {
    await windowPage.evaluate(() => {
      const focus = window.focus.bind(window);
      window.findFocusRequests = 0;
      window.focus = () => {
        window.findFocusRequests++;
        focus();
      };
    });
  }
  await page.locator("#button-output-find").click();
  await page.locator("#output-find-query").fill("needle");
  const count = page.locator("#output-find-count");
  const previous = page.getByRole("button", { name: "Previous match" });
  const main = page.locator("#lineBuffer");
  await expect(count).toHaveText("1 of 3");
  await expect(main.getByText("first needle in main", { exact: true }).locator("mark")).toHaveText("needle");

  await previous.click();
  await expect(count).toHaveText("3 of 3");
  await expect(main.getByText("last needle in main", { exact: true }).locator("mark")).toHaveText("needle");

  await previous.click();
  await expect(count).toHaveText("2 of 3");
  await expect(popup.locator("#secondaryBuffer mark")).toHaveText("needle");
  await expect(main.locator("mark")).toHaveCount(0);
  expect(await popup.evaluate(() => window.findFocusRequests)).toBe(1);
  expect(await page.evaluate(() => window.findFocusRequests)).toBe(0);
  await page.reload();
  await page.waitForFunction(() => window.outputTest);
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expect(page.locator("#output-secondary-panel")).toBeVisible();
  await expect(page.locator("#button-output-split")).toHaveText("CLOSE SPLIT");
});

test("real client reload restores the saved split docked after closing its companion", async ({ page, context }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previous);
  await page.locator("#button-output-split").click();
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
  await page.getByRole("tab", { name: /^Player Filters/ }).click();
  await page.getByLabel("Grid Output", { exact: true }).check();
  await page.getByLabel("Output layout", { exact: true }).selectOption("left");
  await page.locator("#button-client-options-close").click();
  const feed = (text) => page.request.post("/fixture/data", { data: { text: "[g] " + text + "\r\n" } });
  const popup = await popOut(page);
  await feed("before reload");
  await expect(popup.locator("#secondaryBuffer")).toContainText("before reload");

  const connected = await connections();
  await page.reload();
  await expect.poll(connections).toBeGreaterThan(connected);
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expect(page.locator("#button-output-split")).toHaveText("CLOSE SPLIT");
  await expect(page.locator("#output-workspace")).toHaveAttribute("data-position", "left");
  await feed("after reload");
  await expect(page.locator("#secondaryBuffer")).toContainText("after reload");
  expect(context.pages()).toEqual([page]);
});

test("blocked pop-outs retain the split and native app bridges hide the launch control", async ({ page }) => {
  await page.evaluate(() => {
    window.outputTest.manager.updateSettings({ open: true });
    window.open = () => null;
  });
  await page.locator("#button-output-popout").click();
  await expect(page.locator("#output-secondary-panel")).toBeVisible();
  await expect(page.getByText("The browser blocked the pop-out. Allow pop-ups for this site and try again.", { exact: true })).toBeVisible();
  await page.evaluate(() => {
    window.DomeNative = { sendInput() {} };
    window.outputTest.manager.popout.refresh();
  });
  await expect(page.locator("#button-output-popout")).not.toBeVisible();
});

test("companion copies unmounted history and updates while main is in the background", async ({ page }) => {
  await page.evaluate(async () => {
    window.outputTest.manager.updateSettings({ open: true, selected: ["team-chat"] });
    await window.outputTest.feed(Array.from({ length: 2000 }, (_, i) => "[-][Team-Chat] copy " + i).join("\n") + "\n");
  });
  const popup = await popOut(page);
  const expected = await popup.evaluate(() => {
    const view = window.opener.outputTest.manager.views.secondary;
    Object.defineProperty(window.navigator, "clipboard", { get() { throw new Error("Async clipboard must not be used"); } });
    document.addEventListener("copy", (event) => { window.copiedOutput = event.clipboardData.getData("text/plain"); });
    view.setPaused(true);
    view.element.focus();
    const tail = view.mounted.get(2000).firstChild;
    document.getSelection().setBaseAndExtent(tail, 2, tail, 8);
    view.element.scrollTop = 0;
    view.onScroll(); view.render();
    document.getSelection().setBaseAndExtent(tail, 8, view.mounted.get(1).firstChild, 2);
    const parts = Array.from({ length: 2000 }, (_, i) => "[-][Team-Chat] copy " + i);
    parts[0] = parts[0].slice(2);
    parts[1999] = parts[1999].slice(0, 8);
    return parts.join("\n");
  });
  await copyThroughNativeEvent(popup, expected);
  await popup.evaluate(() => {
    document.getSelection().removeAllRanges();
    window.opener.outputTest.manager.views.secondary.setPaused(false);
  });
  await popup.bringToFront();
  await page.evaluate(async () => {
    const { client, manager } = window.outputTest;
    client.parseSocketData("[-][Team-Chat] background main arrival\n");
    await manager.idle();
  });
  await expect(popup.locator("#secondaryBuffer")).toContainText("background main arrival");

  await popup.evaluate(() => {
    const opener = window.opener;
    const manager = opener.outputTest.manager;
    const view = manager.views.secondary;
    view.setPaused(true);
    view.element.focus();
    const tail = view.mounted.get(2001).firstChild;
    document.getSelection().setBaseAndExtent(tail, 2, tail, 8);
    view.element.scrollTop = 0;
    view.onScroll();
    view.render();
    document.getSelection().setBaseAndExtent(tail, 8, view.mounted.get(1).firstChild, 3);
    const snapshot = manager.snapshot.bind(manager);
    manager.snapshot = async (signal, ...bounds) => {
      const gate = Promise.withResolvers();
      opener.pendingCompanionCopy = { signal, release: gate.resolve };
      await gate.promise;
      return snapshot(signal, ...bounds);
    };
  });
  await popup.keyboard.press("Control+c");
  await expect.poll(() => page.evaluate(() => window.pendingCompanionCopy?.signal.aborted)).toBe(false);
  // Activate Redock without a pointer-down that would clear the native selection first.
  await popup.locator("#button-output-redock").evaluate((button) => button.click()).catch((error) => {
    if (!popup.isClosed()) throw error;
  });
  await expect.poll(() => popup.isClosed()).toBe(true);
  expect(await page.evaluate(() => {
    const pending = window.pendingCompanionCopy;
    pending.release();
    return pending.signal.aborted;
  })).toBe(true);
  await page.getByRole("button", { name: "Resume secondary scrolling" }).click();
  await expect(page.locator("#secondaryBuffer")).toContainText("background main arrival");
});

test("refreshing the companion redocks it and closing secondary entirely still confirms and merges", async ({ page }) => {
  await page.evaluate(async () => {
    window.outputTest.manager.updateSettings({ open: true, selected: ["team-chat"] });
    await window.outputTest.feed("first\n[-][Team-Chat] second\nthird\n");
  });
  let popup = await popOut(page);
  await popup.evaluate(() => { window.setTimeout(() => window.location.reload(), 0); });
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expect(page.locator("#output-secondary-panel")).toBeVisible();
  popup = await popOut(page);
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
  page.removeAllListeners("dialog");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.locator("#output-layout").selectOption("single");
  expect(popup.isClosed()).toBe(false);
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("#output-layout").selectOption("single");
  await expect.poll(() => popup.isClosed()).toBe(true);
  expect(await page.evaluate(() => window.outputTest.manager.views.main.index.length)).toBe(3);
});

test("cancelling main navigation preserves its live companion", async ({ page }) => {
  test.setTimeout(15_000);
  await page.evaluate(() => window.outputTest.manager.updateSettings({ open: true }));
  const popup = await popOut(page);
  await page.evaluate(() => window.addEventListener("beforeunload", (event) => {
    event.preventDefault(); event.returnValue = "";
  }));
  page.removeAllListeners("dialog");
  const prompted = page.waitForEvent("dialog");
  const navigation = page.evaluate(() => { window.setTimeout(() => window.location.reload(), 0); });
  const dialog = await prompted;
  await dialog.dismiss();
  await navigation;
  expect(popup.isClosed()).toBe(false);
  expect(await page.evaluate(() => window.outputTest.manager.popout.isDetached())).toBe(true);
  await redockCompanion(popup);
  page.on("dialog", (dialog) => dialog.accept());
});

test("routing, split positions, keyboard resize and close preserve output", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.evaluate(() => window.outputTest.feed("before\n"));
  await page.getByRole("button", { name: "SPLIT", exact: true }).click();
  await page.getByRole("button", { name: "Configure output window" }).click();
  await page.getByRole("tab", { name: /^GM Filters/ }).click();
  await page.getByLabel("Team Chat", { exact: true }).check();
  await page.locator("#output-layout").selectOption("bottom");
  await page.locator("#button-client-options-close").click();
  await page.evaluate(() => window.outputTest.feed("main one\n\u001b[31m[-][Team-Chat] chat\u001b[0m\n[+][Team-Chat] primary chat\nmain two\n"));
  await expect(page.locator("#secondaryBuffer")).toContainText("[-][Team-Chat] chat");
  await expect(page.locator("#secondaryBuffer")).toContainText("[+][Team-Chat] primary chat");
  await expect(page.locator("#lineBuffer")).not.toContainText("[-][Team-Chat] chat");
  await expect(page.locator("#lineBuffer")).not.toContainText("[+][Team-Chat] primary chat");
  const divider = page.getByRole("separator");
  await divider.focus();
  await divider.press("End");
  await expect(divider).toHaveAttribute("aria-valuenow", "85");
  for (const [key, size] of [["ArrowLeft", "83"], ["ArrowDown", "81"], ["ArrowRight", "83"], ["ArrowUp", "85"]]) {
    await divider.press(key);
    await expect(divider).toHaveAttribute("aria-valuenow", size);
  }
  await divider.press("Home");
  await expect(divider).toHaveAttribute("aria-valuenow", "15");
  const keepsDefault = (key) => divider.evaluate((element, pressedKey) => element.dispatchEvent(
    new window.KeyboardEvent("keydown", { key: pressedKey, bubbles: true, cancelable: true })
  ), key);
  expect(await keepsDefault("a")).toBe(true);
  await expect(divider).toHaveAttribute("aria-valuenow", "15");
  expect(await keepsDefault("ArrowUp")).toBe(false);
  await expect(divider).toHaveAttribute("aria-valuenow", "17");
  await page.getByRole("button", { name: "Close secondary output window" }).click();
  await expect(page.locator("#lineBuffer")).toContainText("[-][Team-Chat] chat");
  await expect(page.locator("#secondaryBuffer")).not.toBeVisible();
  expect(errors).toEqual([]);
});

test("the real layout picker redocks without stealing focus and can cancel a split close", async ({ page }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previous);
  await page.locator("#button-output-split").click();
  const openOptions = async () => {
    await page.locator("#button-client-options").click();
    await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
  };
  const closeOptions = () => page.locator("#button-client-options-close").click();
  const feed = (line) => page.request.post("/fixture/data", { data: { text: line + "\n" } });
  const layout = page.getByLabel("Output layout", { exact: true });
  const main = page.locator("#lineBuffer");
  const dock = page.locator("#secondaryBuffer");

  await openOptions();
  await page.getByRole("tab", { name: /^Player Filters/ }).click();
  await page.getByLabel("Grid Output", { exact: true }).check();
  await layout.selectOption("right");
  await closeOptions();

  const retained = "[g] Retained split fixture";
  let popup = await popOut(page);
  await feed(retained);
  await expect(popup.locator("#secondaryBuffer")).toContainText(retained);
  await page.bringToFront();
  await openOptions();
  await page.getByRole("tab", { name: /^Player Filters/ }).click();
  await page.getByLabel("SIC", { exact: true }).check();
  const sic = "|C| Fresh SIC after filter change";
  await feed(sic);
  await expect(popup.locator("#secondaryBuffer")).toContainText("Fresh SIC after filter change");
  await layout.focus();
  await layout.selectOption("left");
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expect(layout).toBeFocused();
  await expect(page.locator("#output-workspace")).toHaveAttribute("data-position", "left");
  await expect(dock).toContainText(retained);
  await closeOptions();

  popup = await popOut(page);
  await expect(popup.locator("#secondaryBuffer")).toContainText(retained);
  await page.bringToFront();
  await openOptions();
  page.removeAllListeners("dialog");
  const chooseSingle = async (accept) => {
    const confirmation = page.waitForEvent("dialog", { timeout: 5000 }).then(async (dialog) => {
      const message = dialog.message();
      if (accept) await dialog.accept();
      else await dialog.dismiss();
      return message;
    });
    const [message] = await Promise.all([confirmation, layout.selectOption("single")]);
    expect(message).toBe("Close the secondary output window? Its retained output will return to the main window.");
  };
  await chooseSingle(false);
  await expect(layout).toHaveValue("left");
  await expect(popup.locator("#secondaryBuffer")).toContainText(retained);
  await chooseSingle(true);
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expect(layout).toHaveValue("single");
  await expect(main).toContainText(retained);

  await layout.selectOption("bottom");
  await closeOptions();
  const fresh = "[g] Fresh split fixture";
  await feed(fresh);
  await expect(dock).toContainText(fresh);
  await expect(dock).not.toContainText(retained);
  await expect(main).toContainText(retained);
});

test("real Pause follows focus in the secondary header without toggling the main pane", async ({ page }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const initial = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(initial);
  const dock = page.locator("#secondaryBuffer");
  const split = page.getByRole("button", { name: "SPLIT", exact: true });
  await expect(dock).toBeHidden();
  await split.click();
  await expect(page.getByRole("button", { name: "CLOSE SPLIT", exact: true })).toBeVisible();
  await expect(dock).toBeVisible();
  const main = page.locator("#lineBuffer");
  await main.focus();
  const secondaryHeader = page.locator("#output-secondary-panel header");
  const closeSecondary = secondaryHeader.getByRole("button", { name: "Close secondary output window" });
  await closeSecondary.focus();
  await expect(closeSecondary).toBeFocused();
  await page.keyboard.press("Pause");
  await expect(secondaryHeader.getByRole("button", { name: "Resume secondary scrolling" })).toBeVisible();
  await expect(page.locator("#button-auto-scroll")).toHaveAttribute("title", "Pause main output scrolling");
  await expect(main).not.toHaveClass(/scroll-disabled/);
  await expect(dock).toHaveClass(/scroll-disabled/);
});

test("real split reprojection preserves paused main scrollback and keeps old routed rows in main", async ({ page }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const initial = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(initial);
  const feed = async (text) => {
    const response = await page.request.post("/fixture/data", { data: { text } });
    expect(response.ok()).toBe(true);
  };
  await page.locator("#button-output-split").click();
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
  await page.getByLabel("Grid Output", { exact: true }).check();
  await page.locator("#button-client-options-close").click();

  const main = page.locator("#lineBuffer");
  const secondary = page.locator("#secondaryBuffer");
  await feed(Array.from({ length: 200 }, (_, index) => "projection row " + index).join("\n")
    + "\n#$# SDWC-START-NOWRAP\n[g] formerly routed\nformer block body\n#$# SDWC-END-NOWRAP\n");
  await expect(main).toContainText("projection row 199");
  await expect(secondary).toContainText("former block body");
  await page.locator("#button-auto-scroll").click();
  await expect(main).toHaveClass(/scroll-disabled/);
  await main.evaluate((element) => { element.scrollTop = 850; });
  const anchor = await main.evaluate(async (element) => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const top = element.getBoundingClientRect().top;
    const row = [...element.querySelectorAll("[data-output-id]")].find((candidate) => candidate.getBoundingClientRect().bottom > top);
    return { id: row.dataset.outputId, offset: row.getBoundingClientRect().top - top, height: row.getBoundingClientRect().height };
  });
  const row = main.locator(`[data-output-id="${anchor.id}"]`);
  // Changing pane widths remounts and remeasures rows in the virtual viewport.
  const distanceFromAnchor = async () => Math.abs(await row.evaluate((element) =>
    element.getBoundingClientRect().top - element.closest("#lineBuffer").getBoundingClientRect().top) - anchor.offset);
  await page.locator("#button-output-split").click();
  await expect(page.locator("#output-secondary-panel")).toBeHidden();
  await expect.poll(distanceFromAnchor).toBeLessThan(anchor.height * 2);
  await page.locator("#button-output-split").click();
  await expect(page.locator("#output-secondary-panel")).toBeVisible();
  await expect.poll(distanceFromAnchor).toBeLessThan(anchor.height * 2);
  await feed("[g] newly routed\n");
  await expect(secondary).toContainText("newly routed");
  await expect(secondary).not.toContainText("formerly routed");
  await expect.poll(distanceFromAnchor).toBeLessThan(anchor.height * 2);
  await page.locator("#button-auto-scroll").click();
  await expect(main).toContainText("formerly routed");
  await expect(main).toContainText("former block body");
});

test("large history stays bounded and Find locates an unmounted message", async ({ page }) => {
  await page.evaluate(() => window.outputTest.feed(Array.from({ length: 20_000 }, (_, i) => "history message " + i).join("\n") + "\n"));
  expect(await page.locator("[data-output-id]").count()).toBeLessThan(400);
  await page.locator("#inputBuffer").focus();
  await page.keyboard.press("Control+f");
  await page.locator("#output-find-query").fill("history message 1234");
  await expect(page.locator("#output-find-count")).toContainText("of");
  await expect(page.locator("#lineBuffer mark").first()).toHaveText("history message 1234");
  expect(await page.locator("[data-output-id]").count()).toBeLessThan(400);
  await page.locator("#output-find-query").press("Escape");
  await expect(page.locator("#output-find")).not.toBeVisible();
});

test("panels pause independently and split settings survive a reload", async ({ page }) => {
  await page.evaluate(() => {
    window.outputTest.manager.updateSettings({ open: true, position: "left", selected: ["team-chat"] });
    return window.outputTest.feed("main\n[-][Team-Chat] one\n");
  });
  await page.getByRole("button", { name: "Pause secondary scrolling", exact: true }).click();
  await page.evaluate(() => window.outputTest.feed("main two\n[-][Team-Chat] two\n"));
  await expect(page.locator("[data-output-unread=secondary]")).toContainText("1 unread");
  await expect(page.locator("[data-output-unread=main]")).toBeEmpty();
  await page.reload();
  await page.waitForFunction(() => window.outputTest);
  await expect(page.locator("#output-workspace")).toHaveAttribute("data-position", "left");
  expect(await page.evaluate(() => window.outputTest.manager.history.length)).toBe(0);
});

test("Pause follows secondary header focus and pointer activity until the split closes", async ({ page }) => {
  await page.goto("/?entry=real");
  const main = page.getByRole("region", { name: "Main output", exact: true });
  const secondary = page.getByRole("region", { name: "Secondary output window", exact: true });
  const mainPause = page.locator("#button-auto-scroll");
  const secondaryPause = secondary.locator("[data-output-pause=secondary]");
  await page.getByRole("button", { name: "SPLIT", exact: true }).click();

  await main.focus();
  await secondary.getByRole("button", { name: "Close secondary output window" }).focus();
  await page.getByRole("separator").press("ArrowRight");
  await page.keyboard.press("Pause");
  await expect(secondaryPause).toHaveAccessibleName("Resume secondary scrolling");
  await expect(mainPause).toHaveAccessibleName("Pause main scrolling");
  await page.keyboard.press("Pause");
  await expect(secondaryPause).toHaveAccessibleName("Pause secondary scrolling");

  await main.focus();
  await secondaryPause.hover();
  // Isolate pointer activation from the browser's normal focus change.
  await page.evaluate(() => document.addEventListener("mousedown", (event) => event.preventDefault(), { once: true }));
  await page.mouse.down();
  try {
    await expect(main).toBeFocused();
    await page.keyboard.press("Pause");
    await expect(secondaryPause).toHaveAccessibleName("Resume secondary scrolling");
    await expect(mainPause).toHaveAccessibleName("Pause main scrolling");
  } finally {
    await page.locator("#inputBuffer").hover();
    await page.mouse.up();
  }

  await page.getByRole("button", { name: "CLOSE SPLIT", exact: true }).click();
  await page.getByRole("button", { name: "SPLIT", exact: true }).click();
  const secondaryState = await secondaryPause.getAttribute("aria-label");
  await page.locator("#inputBuffer").press("Pause");
  await expect(mainPause).toHaveAccessibleName("Resume main scrolling");
  await expect(secondaryPause).toHaveAccessibleName(secondaryState);
});

test("resizing the split fills its enlarged viewport without ResizeObserver", async ({ page }) => {
  await page.addInitScript(() => { delete window.ResizeObserver; });
  await page.goto("/");
  await page.waitForFunction(() => window.outputTest);
  await page.evaluate(() => window.outputTest.manager.updateSettings({
    open: true, position: "bottom", secondarySize: 20, selected: ["team-chat"]
  }));
  await page.getByRole("button", { name: "Pause secondary scrolling", exact: true }).click();
  await page.evaluate(() => window.outputTest.feed(Array.from({ length: 300 }, (_, index) =>
    "[-][Team-Chat] row " + index + "\n").join("")));
  const rows = page.getByRole("region", { name: "Secondary output", exact: true }).getByRole("listitem");
  const mountedBefore = await rows.count();
  expect(mountedBefore).toBeGreaterThan(0);

  const divider = page.getByRole("separator");
  await divider.press("End");
  await expect(divider).toHaveAttribute("aria-valuenow", "85");
  await expect.poll(() => rows.count()).toBeGreaterThan(mountedBefore);
});

test("output announcements keep queued lines separate and retain only recent text", async ({ page }) => {
  await page.evaluate(() => {
    const { client } = window.outputTest;
    client.parseSocketData("first arrival\r\n");
    client.parseSocketData("\u001b[32msecond arrival\u001b[0m\r\n");
  });
  const output = page.locator("#lineBuffer");
  await expect(output.getByRole("listitem")).toHaveText(["first arrival", "second arrival"]);
  const announcement = () => page.locator("#output-announcements").textContent();
  await expect.poll(announcement).toBe("first arrival\nsecond arrival");

  const lines = Array.from({ length: 25 }, (_, i) => "short output line " + (i + 1));
  const send = (rows) => page.evaluate((rows) => {
    window.outputTest.client.parseSocketData(rows.join("\r\n") + "\r\n");
  }, rows);
  await send(lines);
  await expect.poll(announcement).toBe(lines.slice(-20).join("\n"));

  const longLines = ["Earlier " + "a".repeat(790), "Later " + "b".repeat(790)];
  await send(longLines);
  await expect.poll(announcement).toBe(longLines.join("\n").slice(-1500));
});

test("Find works with splits disabled and does not reannounce old output", async ({ page }) => {
  await page.goto("/?splits=off");
  await page.waitForFunction(() => window.outputTest);
  await expect(page.locator("#button-output-split")).not.toBeVisible();
  await page.evaluate(() => window.outputTest.feed("old searchable line\nlast line\n"));
  const announcement = await page.locator("#output-announcements").textContent();
  await page.locator("#button-output-find").click();
  await page.locator("#output-find-query").fill("old searchable");
  await expect(page.locator("mark")).toHaveText("old searchable");
  await expect(page.locator("#output-announcements")).toHaveText(announcement);
  await expect(page.locator("#lineBuffer")).not.toHaveAttribute("aria-live");
});

test("real terminal overlays refresh Options and dismiss through their own controls", async ({ page }) => {
  await page.setViewportSize({ width: 1080, height: 720 });
  await page.route("**/ac/p", (route) => route.fulfill({ json: [] }));
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const initial = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(initial);
  const optionsButton = page.locator("#button-client-options");
  const options = page.locator("#client-options-overlay");
  const close = options.getByRole("button", { name: "Close", exact: true });
  const size = options.locator("#outfontsize-option input");
  await expect(options).toBeHidden();

  await optionsButton.press("Enter");
  await expect(options).toBeVisible();
  await options.getByRole("tab", { name: "Presentation", exact: true }).click();
  await expect(options).toBeVisible();
  await expect(size).toHaveValue("9.75");
  await options.getByRole("heading", { name: "Client Options" }).click();
  await expect(options).toBeVisible();
  await close.click();
  await expect(options).toBeHidden();

  await page.evaluate(() => window.localStorage.setItem("dc-toggle-outfontsize", "17.25"));
  await optionsButton.press("Enter");
  await expect(options).toBeVisible();
  await expect(size).toHaveValue("17.25");
  await size.focus();
  await page.keyboard.press("Escape");
  await expect(options).toBeHidden();
  await optionsButton.click();
  await options.click({ position: { x: 5, y: 5 } });
  await expect(options).toBeHidden();

  const shortcutsButton = page.locator("#button-shortcuts");
  const shortcuts = page.locator("#shortcuts-overlay");
  await shortcutsButton.press("Enter");
  await expect(shortcuts).toBeVisible();
  await shortcuts.getByRole("heading", { name: "Keyboard Shortcuts" }).click();
  await expect(shortcuts).toBeHidden();
  await shortcutsButton.press("Enter");
  await expect(shortcuts).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(shortcuts).toBeHidden();
  await expect(options).toBeHidden();
});

test("real terminal overlays allow startup without toolbar launchers", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/ac/p", (route) => route.fulfill({ json: [] }));
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const initial = await connections();
  await page.goto("/?entry=real&controls=off");
  await expect.poll(connections).toBeGreaterThan(initial);
  await expect(page.locator("#button-client-options")).toHaveCount(0);
  await expect(page.locator("#button-shortcuts")).toHaveCount(0);
  await expect(page.locator("#client-options-overlay")).toBeHidden();
  await expect(page.locator("#shortcuts-overlay")).toBeHidden();
  expect((await page.request.post("/fixture/data", { data: { text: "Output without toolbar launchers\r\n" } })).ok()).toBe(true);
  await expect(page.locator("#lineBuffer")).toContainText("Output without toolbar launchers");
  expect(errors).toEqual([]);
});

test("real Clear Buffer confirms only at narrow widths and resets both output panes", async ({ page }) => {
  await page.setViewportSize({ width: 767, height: 720 });
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previous);
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
  await page.getByRole("tab", { name: /^Player Filters/ }).click();
  await page.getByLabel("Grid Output", { exact: true }).check();
  await page.locator("#button-client-options-close").click();
  await page.locator("#button-output-split").click();
  const feed = (text) => page.request.post("/fixture/data", { data: { text } });
  await feed("old main line\r\n[g] old secondary line\r\n");
  const main = page.locator("#lineBuffer");
  const secondary = page.locator("#secondaryBuffer");
  const clear = page.locator("#button-clear-buffer");
  const overlay = page.getByRole("dialog", { name: "Clear Buffer?" });
  const expectRetained = async () => {
    await expect(main).toContainText("old main line");
    await expect(secondary).toContainText("old secondary line");
  };
  await expectRetained();
  await clear.click();
  await expect(overlay).toBeVisible();
  await expectRetained();
  await overlay.getByRole("heading").click();
  await expect(overlay).toBeVisible();
  await overlay.getByRole("button", { name: "Cancel" }).click();
  await expect(overlay).toBeHidden();
  await expectRetained();

  await clear.click();
  await page.keyboard.press("x");
  await expect(overlay).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(overlay).toBeHidden();
  await expectRetained();
  await clear.click();
  await overlay.click({ position: { x: 12, y: 12 } });
  await expect(overlay).toBeHidden();
  await expectRetained();

  const color = (row) => row.evaluate((element) => window.getComputedStyle(element.querySelector("span") || element).color);
  const plainColor = await color(main.locator("[data-output-id]").filter({ hasText: "old main line" }));
  await feed("\u001b[31mready to clear\r\nunfinished fragment");
  const colored = main.locator("[data-output-id]").filter({ hasText: "ready to clear" });
  await expect(colored).toBeVisible();
  expect(await color(colored)).not.toBe(plainColor);
  await clear.click();
  await overlay.getByRole("button", { name: "Clear Buffer", exact: true }).click();
  await expect(overlay).toBeHidden();
  await expect(main.locator("[data-output-id]")).toHaveCount(0);
  await expect(secondary.locator("[data-output-id]")).toHaveCount(0);

  await feed("fresh main line\r\n[g] fresh secondary line\r\n");
  await expect(main.locator("[data-output-id]")).toHaveText(["fresh main line"]);
  expect(await color(main.locator("[data-output-id]"))).toBe(plainColor);
  await expect(secondary).toContainText("fresh secondary line");
  await page.setViewportSize({ width: 768, height: 720 });
  await clear.click();
  await expect(overlay).toBeHidden();
  await expect(main.locator("[data-output-id]")).toHaveCount(0);
  await expect(secondary.locator("[data-output-id]")).toHaveCount(0);
});

test("unified download includes offscreen history once in arrival order", async ({ page }) => {
  await page.evaluate(() => {
    window.outputTest.manager.updateSettings({ open: true, selected: ["team-chat"] });
    return window.outputTest.feed("first unified\n[-][Team-Chat] middle unified\nlast unified\n");
  });
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#button-save-mini").click();
  const download = await downloadPromise;
  const stream = await download.createReadStream();
  let html = "";
  for await (const chunk of stream) html += chunk;
  expect(html.indexOf("first unified")).toBeLessThan(html.indexOf("middle unified"));
  expect(html.indexOf("middle unified")).toBeLessThan(html.indexOf("last unified"));
  expect(html.match(/middle unified/g)).toHaveLength(1);
  expect(html.includes("class=\"output-spacer\"")).toBe(false);
});

test("a cancelled log snapshot cannot download and a retry reports progress", async ({ page }) => {
  await page.evaluate(async () => {
    const { manager, feed } = window.outputTest;
    await feed(Array.from({ length: 300 }, (_, i) => "Local export row " + (i + 1)).join("\n") + "\n");
    const snapshot = manager.snapshot.bind(manager);
    const held = await snapshot();
    manager.snapshot = (signal) => {
      manager.snapshot = snapshot;
      return new Promise((resolve) => {
        window.heldLog = { signal, release: () => resolve(held) };
      });
    };
    const create = window.URL.createObjectURL;
    const operations = window.fixtureExportOperations = { objects: 0, messages: [] };
    window.URL.createObjectURL = function (blob) {
      operations.objects++;
      return create.call(this, blob);
    };
    const observer = new window.MutationObserver((records) => {
      for (const record of records) {
        operations.messages.push(...Array.from(record.addedNodes, (node) => node.textContent));
      }
    });
    observer.observe(document.querySelector("#output-operation-message"), { childList: true });
  });
  const save = page.getByRole("button", { name: "Save session log" });
  const operation = page.locator("#output-operation");
  const status = page.locator("#output-announcements");
  await save.click();
  await page.waitForFunction(() => window.heldLog);
  await expect(operation).toContainText("Preparing log…");
  await operation.getByRole("button", { name: "Cancel" }).click();
  expect(await page.evaluate(() => window.heldLog.signal.aborted)).toBe(true);
  await page.evaluate(() => window.heldLog.release());
  await expect(operation).toBeHidden();
  expect(await page.evaluate(() => window.fixtureExportOperations.objects)).toBe(0);
  await expect(status).not.toContainText("failed:");

  const downloading = page.waitForEvent("download");
  await save.click();
  let html = "";
  for await (const part of await (await downloading).createReadStream()) html += part;
  expect(html).toMatch(/Local export row 1<\/div>[\s\S]+Local export row 300<\/div>/);
  await expect(status).toHaveText("Log saved.");
  await expect(operation).toBeHidden();
  expect(await page.evaluate(() => window.fixtureExportOperations)).toEqual({
    objects: 1,
    messages: ["Preparing log…", "Preparing log…", "Preparing log… 256 / 300", "Preparing log… 300 / 300"]
  });
});

test("the real log export can be cancelled at final progress before download", async ({ page }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const initial = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(initial);
  const rows = Array.from({ length: 70 }, (_, index) => "Final progress row " + (index + 1));
  expect((await page.request.post("/fixture/data", { data: { text: rows.join("\n") + "\n" } })).ok()).toBe(true);
  await expect(page.locator("#lineBuffer")).toContainText("Final progress row 70");

  await page.evaluate(() => {
    const progress = document.querySelector("#output-operation-message");
    const cancel = document.querySelector("#output-operation-cancel");
    const create = window.URL.createObjectURL;
    const result = window.fixtureFinalLog = { progress: null, objectUrls: 0 };
    window.URL.createObjectURL = function (blob) {
      result.objectUrls++;
      return create.call(this, blob);
    };
    // The fixture has fewer than 256 rows. The first counted update is final.
    const observer = new window.MutationObserver(() => {
      if (!/\d+ \/ \d+$/.test(progress.textContent)) return;
      observer.disconnect();
      result.progress = progress.textContent;
      cancel.click();
    });
    observer.observe(progress, { childList: true });
  });

  const save = page.getByRole("button", { name: "Save session log" });
  await save.click();
  await expect.poll(() => page.evaluate(() => window.fixtureFinalLog.progress)).toBe("Preparing log… 70 / 70");
  await expect(page.locator("#output-operation")).toBeHidden();
  expect(await page.evaluate(() => window.fixtureFinalLog.objectUrls)).toBe(0);
  await expect(page.locator("#output-announcements")).not.toHaveText("Log saved.");

  const downloading = page.waitForEvent("download");
  await save.click();
  let html = "";
  for await (const chunk of await (await downloading).createReadStream()) html += chunk;
  expect(html).toContain("Final progress row 70");
  await expect(page.locator("#output-announcements")).toHaveText("Log saved.");
  expect(await page.evaluate(() => window.fixtureFinalLog.objectUrls)).toBe(1);
});

test("Save Session Log uses the chosen stylesheet mode and server-specific filename", async ({ page }) => {
  const state = async () => (await page.request.get("/fixture/state")).json();
  const initial = await state();
  await page.goto("/?entry=real");
  await expect.poll(async () => (await state()).connections).toBeGreaterThan(initial.connections);
  await page.request.post("/fixture/data", { data: { text: "Fixture export formatting\r\n" } });
  await expect(page.locator("#lineBuffer")).toContainText("Fixture export formatting");

  const stylesheet = ".fixture-log-marker { color: navy; }";
  await page.evaluate((stylesheet) => {
    window.__LOG_EXPORT_CSS__ = stylesheet;
    window.gameName = "Fixture Game";
    window.isMultiMud = false;
  }, stylesheet);
  const save = page.getByRole("button", { name: "Save session log" });
  const downloadLog = async () => {
    const downloading = page.waitForEvent("download");
    await save.click();
    const download = await downloading;
    let html = "";
    for await (const part of await download.createReadStream()) html += part;
    return { filename: download.suggestedFilename(), html };
  };
  const inline = await downloadLog();
  expect(inline.filename).toMatch(/^fixture-game\.log\..+\.html$/);
  expect(inline.html).toContain("<style>" + stylesheet + "</style>");
  expect(inline.html).not.toContain("https://play.sindome.org/css/client.css");
  await page.evaluate(() => { window.__LOG_EXPORT_CSS__ = ""; });
  expect((await downloadLog()).html).toContain("<style></style>");

  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "General", exact: true }).click();
  await page.locator("#logcss-option").getByRole("button", { name: "No" }).click();
  await page.locator("#button-client-options-close").click();
  await page.evaluate((stylesheet) => {
    window.isMultiMud = true;
    window.__LOG_EXPORT_CSS__ = stylesheet;
  }, stylesheet);
  const linked = await downloadLog();
  expect(linked.filename).toMatch(/^dome-client\.log\..+\.html$/);
  expect(linked.html).toContain("https://play.sindome.org/css/client.css");
  expect(linked.html).not.toContain(stylesheet);
  expect(linked.html).toContain("Fixture export formatting");
});

test("the real client reports a browser log download failure and can retry", async ({ page }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previousConnections = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previousConnections);
  const feed = (text) => page.request.post("/fixture/data", { data: { text: text + "\n" } });
  const output = page.locator("#lineBuffer");
  await feed("Log line before failed export");
  await expect(output).toContainText("Log line before failed export");

  await page.locator("#button-output-split").click();
  const popup = await popOut(page);
  const companionStatus = popup.locator("#output-popout-status");
  await expect(companionStatus).toBeEmpty();
  await page.bringToFront();

  await page.evaluate(() => {
    const create = window.URL.createObjectURL;
    window.URL.createObjectURL = () => {
      window.URL.createObjectURL = create;
      throw new Error("Fixture browser download failure");
    };
  });
  const nativeWarnings = [];
  page.on("console", (message) => {
    if (message.type() === "warning" && message.text().startsWith("Native log download failed")) nativeWarnings.push(message.text());
  });
  const downloads = [];
  page.on("download", (download) => downloads.push(download));
  const save = page.getByRole("button", { name: "Save session log" });
  const status = page.locator("#output-announcements");
  await save.click();
  const failure = "Preparing log… failed: Fixture browser download failure";
  await expect(status).toHaveText(failure);
  await expect(companionStatus).toHaveText(failure);
  await expect(page.locator("#output-rule-error")).toBeEmpty();
  await expect(page.locator("#output-operation")).toBeHidden();
  expect(downloads).toHaveLength(0);

  await page.evaluate(() => {
    const click = window.HTMLAnchorElement.prototype.click;
    const create = window.URL.createObjectURL;
    const revoke = window.URL.revokeObjectURL;
    window.fixtureLogDownloads = { clicked: [], revoked: [], types: [] };
    window.URL.createObjectURL = function (blob) {
      window.fixtureLogDownloads.types.push(blob.type);
      return create.call(this, blob);
    };
    window.HTMLAnchorElement.prototype.click = function () {
      if (this.href.startsWith("blob:") && this.download.endsWith(".html")) {
        window.fixtureLogDownloads.clicked.push(this.href);
        if (window.fixtureLogDownloads.clicked.length === 1) throw new Error("Fixture log download click failure");
      }
      return click.call(this);
    };
    window.URL.revokeObjectURL = function (url) {
      window.fixtureLogDownloads.revoked.push(url);
      return revoke.call(this, url);
    };
  });
  await save.click();
  const clickFailure = "Preparing log… failed: Fixture log download click failure";
  await expect(status).toHaveText(clickFailure);
  await expect(companionStatus).toHaveText(clickFailure);
  await expect(page.locator("#output-operation")).toBeHidden();
  expect(downloads).toHaveLength(0);
  const downloadAnchors = page.locator("a[download][href^=\"blob:\"]");
  const downloadState = () => page.evaluate(() => window.fixtureLogDownloads);
  await expect(downloadAnchors).toHaveCount(0);
  const { clicked: [failedUrl] } = await downloadState();
  expect(failedUrl).toMatch(/^blob:/);
  await expect.poll(async () => (await downloadState()).revoked).toContain(failedUrl);

  await feed("Log line after failed export");
  await expect(output).toContainText("Log line after failed export");
  const downloading = page.waitForEvent("download");
  await save.click();
  const download = await downloading;
  let html = "";
  for await (const part of await download.createReadStream()) html += part;
  expect(html).toMatch(/Log line before failed export[\s\S]+Log line after failed export/);
  await expect(status).toHaveText("Log saved.");
  await expect(companionStatus).toHaveText("Log saved.");
  await expect(page.locator("#output-operation")).toBeHidden();
  expect(downloads).toHaveLength(1);
  await expect(downloadAnchors).toHaveCount(0);
  const { clicked: [, savedUrl] } = await downloadState();
  expect(savedUrl).toMatch(/^blob:/);
  await expect.poll(async () => (await downloadState()).revoked).toContain(savedUrl);
  expect((await downloadState()).types).toEqual(["text/html;charset=utf-8", "text/html;charset=utf-8"]);
  expect(nativeWarnings).toEqual([]);
});

test("the real client reports a routing worker failure in Options and the pop-out", async ({ page }) => {
  let requests = 0;
  await page.route("**/output-rules-worker.js*", (route) => ++requests === 1
    ? route.fulfill({ status: 503, body: "Fixture routing worker unavailable" })
    : route.continue());
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previous);
  await page.locator("#button-output-split").click();
  const openFilters = async () => {
    await page.locator("#button-client-options").click();
    await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
    await page.getByRole("tab", { name: /^Player Filters/ }).click();
  };
  const closeOptions = () => page.locator("#button-client-options-close").click();
  const grid = page.getByLabel("Grid Output", { exact: true });
  await openFilters();
  await grid.check();
  await closeOptions();
  const popup = await popOut(page);
  const main = page.locator("#lineBuffer");
  const secondary = popup.locator("#secondaryBuffer");
  const feed = (text) => page.request.post("/fixture/data", { data: { text: text + "\n" } });
  const failure = "Output routing worker failed. Unresolved output stays in main.";

  await feed("[g] Grid during worker failure");
  await expect(main).toContainText("[g] Grid during worker failure");
  await expect(secondary).not.toContainText("[g] Grid during worker failure");
  await expect(page.locator("#output-announcements")).toHaveText(failure);
  await expect(popup.locator("#output-popout-status")).toHaveText(failure);

  await page.bringToFront();
  await openFilters();
  await expect(page.locator("#output-rule-error")).toHaveText(failure);
  await grid.uncheck();
  await grid.check();
  await closeOptions();
  await feed("[g] Grid after worker recovery");
  await expect(secondary).toContainText("[g] Grid after worker recovery");
  await expect(main).toContainText("[g] Grid during worker failure");
  await expect(main).not.toContainText("[g] Grid after worker recovery");
  expect(requests).toBe(2);
});

test("a failing native log download falls back to the same browser download", async ({ page }) => {
  await page.evaluate(async () => {
    await window.outputTest.feed("Browser fallback log fixture\n");
    window.nativeLogDownloads = [];
    window.revokedLogUrls = [];
    window.DomeNative = {
      downloadLog(filename, html) {
        window.nativeLogDownloads.push({ filename, html });
        throw new Error("Fixture native download failure");
      }
    };
    const revoke = window.URL.revokeObjectURL.bind(window.URL);
    window.URL.revokeObjectURL = (url) => {
      window.revokedLogUrls.push(url);
      revoke(url);
    };
  });
  const warning = page.waitForEvent("console", {
    predicate: (message) => message.type() === "warning" && message.text().startsWith("Native log download failed"),
    timeout: 5000
  });
  const ready = page.waitForEvent("download");
  await page.locator("#button-save-mini").click();
  const [download, logged] = await Promise.all([ready, warning]);
  expect(logged.text()).toContain("Native log download failed; using browser download.");
  expect(await logged.args()[1].evaluate((error) => error.message)).toBe("Fixture native download failure");
  let html = "";
  for await (const chunk of await download.createReadStream()) html += chunk;
  expect(html).toContain("Browser fallback log fixture");
  await expect.poll(() => page.evaluate(() => window.nativeLogDownloads)).toEqual([{
    filename: download.suggestedFilename(),
    html
  }]);
  await expect(page.locator("#output-announcements")).toHaveText("Log saved.");
  await expect.poll(() => page.evaluate(() => window.revokedLogUrls)).toEqual([download.url()]);
});

test("drag resizing and a paused variable-height anchor remain usable", async ({ page }, testInfo) => {
  await page.evaluate(() => {
    window.outputTest.manager.updateSettings({ open: true });
    return window.outputTest.feed(Array.from({ length: 1000 }, (_, i) => "line " + i + " wrapped content ".repeat(i % 8 + 1)).join("\n") + "\n");
  });
  await page.evaluate(() => window.outputTest.manager.views.main.jump(500));
  await expect(page.locator("#lineBuffer [data-output-id='500']")).toBeVisible();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const before = await page.locator("#lineBuffer [data-output-id='500']").boundingBox();
  const divider = page.locator("#output-divider");
  const box = await divider.boundingBox();
  if (testInfo.project.name === "narrow-touch") {
    const touch = await page.context().newCDPSession(page);
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
    await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...start, x: start.x - 35 }] });
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await touch.detach();
  } else {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x - 35, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
  }
  await expect(divider).not.toHaveAttribute("aria-valuenow", "30");
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const after = await page.locator("#lineBuffer [data-output-id='500']").boundingBox();
  expect(Math.abs(after.y - before.y)).toBeLessThan(3);
  expect(await page.locator("[data-output-id]").count()).toBeLessThan(400);
});

test("dragging the splitter tracks the chosen side and keeps the clamped size after reload", async ({ page }) => {
  const workspace = page.locator("#output-workspace");
  const divider = page.locator("#output-divider");
  const input = page.locator("#inputBuffer");
  await workspace.evaluate((element) => { element.style.transform = "translate(12px, 14px)"; });
  const liveSize = () => workspace.evaluate((element) => {
    const value = element.style.getPropertyValue("--secondary-size");
    return value.endsWith("%") ? Math.round(parseFloat(value)) : null;
  });
  await page.evaluate(() => window.outputTest.manager.updateSettings({ open: true, position: "left", secondarySize: 30 }));
  await divider.hover({ position: { x: 1, y: 1 } });
  await workspace.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await workspace.evaluate((element) => element.style.getPropertyValue("--secondary-size"))).toBe("30%");
  await expect(divider).toHaveAttribute("aria-valuenow", "30");

  for (const [position, horizontal, expected, edge] of [
    ["left", true, 42, 0.05], ["right", true, 58, 0.95],
    ["top", false, 42, 0.05], ["bottom", false, 58, 0.95]
  ]) {
    await page.evaluate((value) => {
      window.outputTest.manager.updateSettings({ open: true, position: value, secondarySize: 30 });
    }, position);
    await expect(workspace).toHaveAttribute("data-position", position);
    const bounds = await workspace.boundingBox();
    expect(bounds.x).toBeGreaterThan(0);
    expect(bounds.y).toBeGreaterThan(0);
    const drag = async (fraction, expectedSize) => {
      const split = await divider.boundingBox();
      const middle = { x: split.x + split.width / 2, y: split.y + split.height / 2 };
      const x = horizontal ? bounds.x + bounds.width * fraction : middle.x;
      const y = horizontal ? middle.y : bounds.y + bounds.height * fraction;
      await input.focus();
      await page.mouse.move(middle.x, middle.y);
      await page.mouse.down();
      try {
        await expect(input).toBeFocused();
        await page.mouse.move(x, y, { steps: 3 });
        await expect.poll(liveSize).toBe(expectedSize);
        await expect(divider).toHaveAttribute("aria-valuenow", String(expectedSize));
      } finally {
        await page.mouse.up();
      }
    };
    await drag(0.42, expected);
    await drag(1 - edge, 85);
    await drag(edge, 15);
  }
  await page.reload();
  await page.waitForFunction(() => window.outputTest);
  await expect(workspace).toHaveAttribute("data-position", "bottom");
  await expect(divider).toHaveAttribute("aria-valuenow", "15");
});

test("the real client Page Up and Page Down move focus through virtual scrollback", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previousConnections = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previousConnections);
  await page.setViewportSize({ ...page.viewportSize(), height: 235 });
  const output = page.locator("#lineBuffer");
  await expect(output).toHaveAttribute("tabindex", "0");
  const handled = (element, key) => !element.dispatchEvent(new window.KeyboardEvent("keydown", {
    key, bubbles: true, cancelable: true
  }));
  expect(await output.evaluate(handled, "PageDown")).toBe(false);
  const lines = Array.from({ length: 79 }, (_, index) => "Keyboard fixture row " + (index + 1));
  lines[1] += " https://example.invalid/navigation";
  await page.request.post("/fixture/data", { data: { text: lines.join("\n") + "\n" } });
  const exactRow = (number) => output.locator(`[data-output-id="${number}"]`);
  await expect(exactRow(79)).toHaveText(lines[78]);
  await expect(exactRow(59)).toHaveCount(0);
  await exactRow(79).click();
  expect(pageErrors).toEqual([]);
  await exactRow(79).focus();
  expect(await exactRow(79).evaluate(handled, "x")).toBe(false);

  await exactRow(79).evaluate((row) => {
    row.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
  });
  await page.keyboard.press("PageUp");
  await expect(exactRow(79)).toBeFocused();
  await expect(exactRow(59)).toHaveCount(0);

  const move = async (key, number) => {
    await page.keyboard.press(key);
    await expect(exactRow(number)).toBeFocused();
    await expect(exactRow(number)).toBeInViewport();
    await expect(exactRow(number)).toHaveText(lines[number - 1]);
    await expect(exactRow(number)).toHaveAttribute("aria-posinset", String(number));
    await expect(exactRow(number)).toHaveAttribute("aria-setsize", "79");
  };
  for (const number of [59, 39, 19, 1]) await move("PageUp", number);
  await move("ArrowUp", 1);

  // Tab reaches the pane before a row has focus.
  await output.focus();
  await expect(output).toBeFocused();
  await move("PageDown", 21);
  await move("PageUp", 1);
  const beforeArrow = await output.evaluate((element) => element.scrollTop);
  await move("ArrowDown", 2);
  // In virtual output the arrow should scroll to the focused row, even if it
  // is already visible. Merely moving focus would leave the old row at the top.
  await expect.poll(() => output.evaluate((element) => element.scrollTop)).toBeGreaterThan(beforeArrow);

  const link = exactRow(2).getByRole("link");
  await link.focus();
  expect(await link.evaluate(handled, "PageDown")).toBe(false);
  await expect(link).toBeFocused();

  await exactRow(2).focus();
  for (const number of [22, 42, 62, 79]) await move("PageDown", number);
  await move("ArrowDown", 79);
  expect(await exactRow(79).evaluate(handled, "PageDown")).toBe(true);
  await page.getByRole("button", { name: "Resume main scrolling" }).click();
  await expect(page.getByRole("button", { name: "Pause main scrolling" })).toBeVisible();
  await page.request.post("/fixture/data", { data: { text: "Keyboard fixture row 80\n" } });
  await expect(exactRow(80)).toHaveText("Keyboard fixture row 80");
  await expect(exactRow(80)).toBeInViewport();
});

test("native selection stays mounted while new output arrives", async ({ page }) => {
  await page.evaluate(() => window.outputTest.feed("select this text\nsecond line\n"));
  await page.evaluate(() => {
    const row = document.querySelector("#lineBuffer [data-output-id]");
    const range = document.createRange();
    range.selectNodeContents(row);
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);
  });
  await page.evaluate(() => window.outputTest.feed(Array.from({ length: 1000 }, (_, i) => "later " + i).join("\n") + "\n"));
  expect(await page.evaluate(() => document.getSelection().toString())).toBe("select this text");
  await page.evaluate(() => document.getSelection().removeAllRanges());
  await expect(page.locator("#lineBuffer")).toContainText("later 999");
});

test("manual scrolling works with default preferences and resumes on arriving output", async ({ page }) => {
  await page.evaluate(() => {
    window.outputTest.manager.updateSettings({ open: true });
    return window.outputTest.feed(Array.from({ length: 2000 }, (_, i) => "scrollback row " + i).join("\n") + "\n");
  });
  const output = page.locator("#lineBuffer");
  const before = await output.evaluate((element) => element.scrollTop);
  await output.hover();
  await page.mouse.wheel(0, -600);
  await expect.poll(() => output.evaluate((element) => element.scrollTop)).toBeLessThan(before - 200);
  // Allow row measurements and resize observers to trigger subsequent renders.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await output.evaluate((element) => element.scrollTop)).toBeLessThan(before - 200);
  expect(await page.evaluate(() => window.outputTest.manager.views.main.paused)).toBe(false);
  const anchor = await page.evaluate(() => window.outputTest.manager.views.main.anchor.id);
  await page.getByRole("button", { name: "Close secondary output window" }).click();
  await expect.poll(() => page.evaluate(() => window.outputTest.manager.views.main.anchor?.id)).toBe(anchor);
  expect(await page.evaluate(() => window.outputTest.manager.views.main.following)).toBe(false);
  await page.evaluate(() => window.outputTest.feed("new arriving row\n"));
  await expect(output).toContainText("new arriving row");
  expect(await output.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight)).toBeLessThan(25);
});

test("input clicks do not pause following output after a forward native scroll adjustment", async ({ page }) => {
  await page.evaluate(async () => {
    const { manager, client, feed } = window.outputTest;
    client.preferences.autoScroll = "dbl";
    client.preferences.scrollUpToPause = true;
    manager.updateSettings({ open: true, selected: ["team-chat"] });
    await feed(Array.from({ length: 3000 }, (_, i) => "main row " + i + "\n[-][Team-Chat] secondary row " + i).join("\n") + "\n");
  });
  for (const panel of ["main", "secondary"]) {
    await page.locator("#inputBuffer").click();
    const adjusted = await page.evaluate((panel) => {
      const view = window.outputTest.manager.views[panel];
      const previous = view.element.scrollTop;
      // Reproduce the geometry observed in headed Firefox: a media-sized row
      // growth and a small forward adjustment before ResizeObserver catches up.
      const row = view.mounted.get(view.index.at(view.index.length - 1).id);
      const preview = document.createElement("div");
      preview.style.height = "300px";
      row.append(preview);
      view.element.scrollTop = previous + 1;
      view.element.dispatchEvent(new Event("scroll"));
      return { paused: view.paused, following: view.following };
    }, panel);
    expect(adjusted).toEqual({ paused: false, following: true });
    const output = page.locator(panel === "main" ? "#lineBuffer" : "#secondaryBuffer");
    await expect.poll(() => output.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2);
    await page.locator("#inputBuffer").dblclick();
    expect(await page.evaluate((panel) => window.outputTest.manager.views[panel].paused, panel)).toBe(false);
    await output.dblclick({ position: { x: 20, y: 80 } });
    expect(await page.evaluate((panel) => window.outputTest.manager.views[panel].paused, panel)).toBe(true);
    await page.locator("#inputBuffer").click();
    expect(await page.evaluate((panel) => window.outputTest.manager.views[panel].paused, panel)).toBe(true);
    await output.dblclick({ position: { x: 20, y: 80 } });
    expect(await page.evaluate((panel) => window.outputTest.manager.views[panel].paused, panel)).toBe(false);
  }
});

for (const mode of ["single", "split", "disabled"]) {
  for (const autoPause of [false, true]) {
    test("small wheel movements and slow touch leave the tail: " + mode + ", auto-pause " + autoPause, async ({ page }, testInfo) => {
      if (mode === "disabled") {
        await page.goto("/?splits=off");
        await page.waitForFunction(() => window.outputTest);
      }
      await page.evaluate(async ({ mode, autoPause }) => {
        const { manager, client, feed } = window.outputTest;
        client.preferences.scrollUpToPause = autoPause;
        manager.updateSettings({ open: mode === "split", position: "bottom", secondarySize: 35, selected: ["team-chat"] });
        await feed(Array.from({ length: 600 }, (_, i) => "scroll row " + i + "\n[-][Team-Chat] chat " + i).join("\n") + "\n");
      }, { mode, autoPause });
      for (const panel of mode === "split" ? ["main", "secondary"] : ["main"]) {
        const output = page.locator(panel === "main" ? "#lineBuffer" : "#secondaryBuffer");
        const state = () => page.evaluate((panel) => {
          const view = window.outputTest.manager.views[panel];
          return { paused: view.paused, following: view.following, distance: view.element.scrollHeight - view.element.clientHeight - view.element.scrollTop };
        }, panel);
        await output.hover();
        for (let i = 1; i <= 3; i++) {
          await page.mouse.wheel(0, -5);
          await expect.poll(state).toMatchObject({ paused: autoPause, following: false });
          await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          await expect.poll(async () => (await state()).distance).toBeGreaterThanOrEqual(i * 4);
        }
        await page.mouse.wheel(0, 5);
        await expect.poll(state).toMatchObject({ paused: false, following: true });
        await expect.poll(async () => (await state()).distance).toBeLessThan(2);
        if (testInfo.project.name === "narrow-touch") {
          const touch = await page.context().newCDPSession(page);
          const box = await output.boundingBox();
          const point = { x: box.x + box.width / 2, y: box.y + box.height / 4 };
          await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
          for (let step = 1; step <= 12; step++) {
            await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...point, y: point.y + step * 10 }] });
            await page.waitForTimeout(20);
          }
          await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          await touch.detach();
          await expect.poll(state).toMatchObject({ paused: autoPause, following: false });
          expect((await state()).distance).toBeGreaterThan(60);
          expect(await page.locator("[data-output-id]").count()).toBeLessThan(400);
          // Let native touch inertia finish before testing a later arrival or
          // wheel gesture. Its remaining upward movement is still user input.
          let previous;
          let stable = 0;
          await expect.poll(async () => {
            const top = await output.evaluate((element) => element.scrollTop);
            stable = top === previous ? stable + 1 : 0;
            previous = top;
            return stable;
          }, { intervals: [50] }).toBeGreaterThanOrEqual(3);
        } else {
          await page.mouse.wheel(0, -10);
          await expect.poll(state).toMatchObject({ paused: autoPause, following: false });
        }
        // Arrivals retain the existing preference: follow when automatic
        // pausing is off, or hold the scrollback anchor when it is on.
        await page.evaluate(() => window.outputTest.feed("new scroll main\n[-][Team-Chat] new scroll chat\n"));
        await expect.poll(state).toMatchObject({ paused: autoPause, following: !autoPause });
        if (autoPause) {
          expect((await state()).distance).toBeGreaterThan(5);
          await output.hover();
          await page.mouse.wheel(0, 100_000);
          await expect.poll(state).toMatchObject({ paused: false, following: true });
        }
        await expect.poll(async () => (await state()).distance).toBeLessThan(2);
      }
    });
  }
}

test("native scrollbar up-arrow enters scrollback without bouncing", async ({ page, browserName, headless }, testInfo) => {
  test.skip(browserName !== "chromium" || headless || testInfo.project.name === "narrow-touch" || process.platform !== "linux",
    "Requires headed Linux Chromium's native scrollbar arrows; run under xvfb-run with --headed.");
  for (const mode of ["single", "split", "disabled"]) {
    for (const autoPause of [false, true]) {
      await page.goto(mode === "disabled" ? "/?splits=off" : "/");
      await page.waitForFunction(() => window.outputTest);
      await page.evaluate(async ({ mode, autoPause }) => {
        const { manager, client, feed } = window.outputTest;
        manager.clear();
        client.preferences.scrollUpToPause = autoPause;
        manager.updateSettings({ open: mode === "split", position: "bottom", secondarySize: 35, selected: ["team-chat"] });
        for (const view of Object.values(manager.views)) view.setPaused(false);
        await feed(Array.from({ length: 1000 }, (_, i) => "arrow row " + i + "\n[-][Team-Chat] arrow chat " + i).join("\n") + "\n");
      }, { mode, autoPause });
      for (const panel of mode === "split" ? ["main", "secondary"] : ["main"]) {
        const output = page.locator(panel === "main" ? "#lineBuffer" : "#secondaryBuffer");
        // Coordinate-based native controls must be painted after layout settles.
        await page.screenshot();
        await expect.poll(() => output.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight)).toBeLessThan(2);
        const arrow = await output.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          const style = window.getComputedStyle(element);
          const right = parseFloat(style.borderRightWidth);
          const width = element.offsetWidth - element.clientWidth - parseFloat(style.borderLeftWidth) - right;
          const x = rect.right - right - width / 2;
          const y = rect.top + parseFloat(style.borderTopWidth) + width / 2;
          return { width, x, y, top: element.scrollTop, hit: document.elementFromPoint(x, y)?.tagName };
        });
        expect(arrow.width, "classic scrollbar must be visible for a native arrow click").toBeGreaterThan(0);
        for (let click = 1; click <= 3; click++) {
          await output.hover();
          await page.mouse.click(arrow.x, arrow.y, { delay: 50 });
          expect(await page.evaluate(() => window.outputTest.manager.isSplitOpen()), "the arrow must not hit the split's Close button").toBe(mode === "split");
          await expect.poll(() => page.evaluate((panel) => {
            const view = window.outputTest.manager.views[panel];
            return { following: view.following, paused: view.paused };
          }, panel), { message: "native arrow: " + mode + "/" + panel + ", auto-pause " + autoPause + ", click " + click + ", " + JSON.stringify(arrow) })
            .toEqual({ following: false, paused: autoPause });
          await expect.poll(() => output.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight))
            .toBeGreaterThan(click * 20);
        }
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        expect(await output.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight)).toBeGreaterThan(60);
      }
    }
  }
});

test("collapsing media at the bottom does not look like an upward scrolling gesture", async ({ page }) => {
  await page.route("https://media.example/scroll-height.png", (route) => route.fulfill({
    contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='20' height='500'></svg>"
  }));
  for (const autoPause of [false, true]) {
    await page.evaluate(async (autoPause) => {
      const { manager, client, feed } = window.outputTest;
      manager.clear();
      client.preferences.scrollUpToPause = autoPause;
      client.preferences.imagePreview = true;
      await feed(Array.from({ length: 200 }, (_, i) => "media row " + i).join("\n") + "\nhttps://media.example/scroll-height.png\n");
    }, autoPause);
    await expect(page.locator("#lineBuffer img")).toBeVisible();
    await expect.poll(() => page.locator("#lineBuffer img").evaluate((image) => image.naturalHeight)).toBe(500);
    await page.locator("#lineBuffer [data-output-media]").click();
    await expect(page.locator("#lineBuffer img")).toHaveCount(0);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await page.evaluate(() => {
      const view = window.outputTest.manager.views.main;
      return { following: view.following, paused: view.paused };
    })).toEqual({ following: true, paused: false });
  }
});

test("single-window chrome stays at its original position and compact controls follow pane width", async ({ page }, testInfo) => {
  await expect(page.locator("#output-main-panel header")).toHaveCount(0);
  const main = await page.locator("#lineBuffer").boundingBox();
  expect(main.y).toBe(0);
  if (testInfo.project.name !== "narrow-touch") {
    await expect(page.locator("#output-main-panel > .mini-controls")).toBeVisible();
    const toolbar = await page.locator(".mini-controls").boundingBox();
    expect(toolbar.y).toBe(0);
  }
  await page.evaluate(() => window.outputTest.manager.updateSettings({ open: true, secondarySize: 75 }));
  await expect(page.locator("#browser-client > .compact-controls")).toBeVisible();
  const toolbar = await page.locator(".mini-controls").boundingBox();
  const output = await page.locator("#output-workspace").boundingBox();
  expect(toolbar.y).toBeGreaterThanOrEqual(output.y + output.height - 1);
  if (testInfo.project.name !== "narrow-touch") {
    await page.evaluate(() => window.outputTest.manager.updateSettings({ secondarySize: 15 }));
    await expect(page.locator("#output-main-panel > .mini-controls")).toBeVisible();
    const buttons = await page.locator(".mini-controls > button").evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().right));
    const bounds = await page.locator("#output-main-panel").boundingBox();
    expect(Math.max(...buttons)).toBeLessThanOrEqual(bounds.x + bounds.width);
  }
});

test("newest wrapped lines remain fully visible in every split direction", async ({ page }) => {
  for (const position of ["single", "right", "left", "top", "bottom"]) {
    await page.evaluate(async (position) => {
      const { manager, client, feed } = window.outputTest;
      manager.clear();
      manager.updateSettings({ open: position !== "single", position: position === "single" ? "right" : position, secondarySize: 35, selected: ["team-chat"] });
      client.buffer.style.fontSize = "18px";
      manager.refreshPresentation();
      await feed(Array.from({ length: 300 }, (_, i) => (i % 2 ? "[-][Team-Chat] " : "") + "\u001b[33mwrapped " + i + " text ".repeat(i % 12 + 1) + "\u001b[0m").join("\n") + "\nTAIL MAIN\n[-][Team-Chat] TAIL SECONDARY\n");
    }, position);
    await expect.poll(() => page.evaluate(() => {
      const { manager } = window.outputTest;
      return Object.entries(manager.views).every(([name, view]) => {
        if (name === "secondary" && !manager.isSplitOpen()) return true;
        const row = view.mounted.get(view.index.at(view.index.length - 1)?.id);
        const panel = view.element.getBoundingClientRect();
        return row && row.getBoundingClientRect().bottom <= panel.bottom - 2 && panel.bottom <= window.innerHeight;
      });
    }), { message: "last row clipped for " + position }).toBe(true);
    const input = await page.locator("#inputBuffer").boundingBox();
    expect(input.y + input.height).toBeLessThanOrEqual(await page.evaluate(() => window.innerHeight));
  }
});

test("clicking output does not add focus outlines and each pause button controls its own pane", async ({ page }) => {
  await page.evaluate(() => { window.outputTest.manager.updateSettings({ open: true }); return window.outputTest.feed("click this text\n"); });
  const row = page.locator("#lineBuffer [data-output-id]").first();
  await row.click({ position: { x: 5, y: 8 } });
  expect(await row.evaluate((element) => window.getComputedStyle(element).outlineStyle)).toBe("none");
  expect(await page.locator("#lineBuffer").evaluate((element) => window.getComputedStyle(element).outlineStyle)).toBe("none");
  await page.getByRole("button", { name: "Pause secondary scrolling", exact: true }).click();
  await page.getByRole("button", { name: "Pause main scrolling", exact: true }).click();
  expect(await page.evaluate(() => [window.outputTest.manager.views.main.paused, window.outputTest.manager.views.secondary.paused])).toEqual([true, true]);
  await page.getByRole("button", { name: "Resume main scrolling", exact: true }).click();
  expect(await page.evaluate(() => [window.outputTest.manager.views.main.paused, window.outputTest.manager.views.secondary.paused])).toEqual([false, true]);
});

test("closing a split confirms before merging history", async ({ page }) => {
  page.removeAllListeners("dialog");
  await page.evaluate(() => { window.outputTest.manager.updateSettings({ open: true, selected: ["team-chat"] }); return window.outputTest.feed("[-][Team-Chat] preserve me\n"); });
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "Close secondary output window" }).click();
  await expect(page.locator("#secondaryBuffer")).toContainText("preserve me");
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("#button-output-split").click();
  await expect(page.locator("#secondaryBuffer")).not.toBeVisible();
  await expect(page.locator("#lineBuffer")).toContainText("preserve me");
});

test("reverse selection survives at the retention boundary until the focused row is pruned", async ({ page }) => {
  await page.goto("/?pb=3");
  await page.waitForFunction(() => window.outputTest);
  await page.evaluate(() => window.outputTest.feed("first\nretained focus\nretained anchor\n"));
  const buffer = page.locator("#lineBuffer");
  await expect(buffer).toContainText("retained anchor");

  await page.evaluate(() => {
    const { mounted } = window.outputTest.manager.views.main;
    document.getSelection().setBaseAndExtent(mounted.get(3).firstChild, 3, mounted.get(2).firstChild, 2);
    return window.outputTest.feed("retention step\n");
  });
  await expect(buffer).toContainText("retention step");
  await expect(buffer).not.toContainText("first");
  expect(await page.evaluate(() => {
    const { anchorNode, anchorOffset, focusNode, focusOffset } = document.getSelection();
    return [anchorNode?.textContent, anchorOffset, focusNode?.textContent, focusOffset];
  })).toEqual(["retained anchor", 3, "retained focus", 2]);

  await page.evaluate(() => window.outputTest.feed("next output\n"));
  await expect(buffer).toContainText("next output");
  await expect(buffer).not.toContainText("retained focus");
  await expect(buffer).toContainText("retained anchor");
  await expect.poll(() => page.evaluate(() => document.getSelection().isCollapsed)).toBe(true);
  await expect.poll(() => page.evaluate(() => window.lastOutputStatus))
    .toBe("The text selection was cleared because some of its history was removed.");
});

test("scrolling while text is selected renders old rows and copies the entire logical selection", async ({ page, browserName }) => {
  // The context menu has its own preparation path. Count only native Copy here.
  await page.goto("/?context=off");
  await page.waitForFunction(() => window.outputTest);
  if (browserName === "chromium") {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Browser.setPermission", { permission: { name: "clipboard-write" }, setting: "denied", origin: "http://127.0.0.1:4318" });
    await cdp.detach();
  }
  await page.evaluate(() => {
    Object.defineProperty(window.navigator, "clipboard", { configurable: true, get() { throw new Error("Async clipboard is unavailable"); } });
    document.addEventListener("copy", (event) => { window.copiedOutput = event.clipboardData.getData("text/plain"); });
    return window.outputTest.feed(Array.from({ length: 2000 }, (_, i) => "selected history line " + i).join("\n") + "\n");
  });
  await page.evaluate(() => {
    const { manager } = window.outputTest;
    manager.views.main.setPaused(true);
    manager.views.main.element.focus({ preventScroll: true });
    const row = manager.views.main.mounted.get(2000);
    window.selectionAnchor = row.firstChild;
    document.getSelection().setBaseAndExtent(row.firstChild, 2, row.firstChild, 8);
  });
  await page.locator("#lineBuffer").hover();
  await page.mouse.wheel(0, -5000);
  await expect.poll(() => page.evaluate(() => Math.min(...window.outputTest.manager.views.main.mounted.keys()))).toBeLessThan(1800);
  expect(await page.evaluate(() => window.selectionAnchor.isConnected)).toBe(true);
  expect(await page.locator("[data-output-id]").count()).toBeLessThan(400);
  const expected = await page.evaluate(() => {
    const view = window.outputTest.manager.views.main;
    const top = view.index.offsetIndex(view.logicalTop());
    const row = view.mounted.get(view.index.at(top).id);
    const { manager } = window.outputTest;
    const snapshot = manager.snapshot.bind(manager);
    window.copyPreparations = [];
    manager.snapshot = async (signal, ...bounds) => {
      const pending = Promise.withResolvers();
      window.copyPreparations.push({ signal, release: pending.resolve, reject: pending.reject });
      await pending.promise;
      return snapshot(signal, ...bounds);
    };
    document.getSelection().setBaseAndExtent(window.selectionAnchor, 8, row.firstChild, 2);
    const id = Number(row.dataset.outputId);
    const parts = [];
    for (let n = id; n <= 2000; n++) parts.push("selected history line " + (n - 1));
    parts[0] = parts[0].slice(3);
    parts[parts.length - 1] = parts[parts.length - 1].slice(0, 8);
    return parts.join("\n");
  });
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+c");
  await expect(page.locator("#output-announcements")).toHaveText("Preparing selected output. Copy again when it is ready.");
  expect(await page.evaluate(() => window.copyPreparations.length)).toBe(1);
  await page.evaluate(() => {
    const selection = document.getSelection();
    selection.setBaseAndExtent(selection.anchorNode, selection.anchorOffset, selection.focusNode, 3);
  });
  await page.keyboard.press("Control+c");
  await expect.poll(() => page.evaluate(() => window.copyPreparations.map(({ signal }) => signal.aborted)))
    .toEqual([true, false]);
  // Finish the obsolete read first so its failure cannot be masked by the newer ready message.
  await page.evaluate(async () => {
    window.copyPreparations[0].reject(new Error("obsolete clipboard fixture failure"));
    await new Promise(requestAnimationFrame);
  });
  await expect(page.locator("#output-announcements")).toHaveText("Preparing selected output. Copy again when it is ready.");
  await page.evaluate(() => window.copyPreparations[1].release());
  await expect(page.locator("#output-announcements")).toContainText("Selected output is ready.");
  await copyThroughNativeEvent(page, expected);
});

test("mouse drag and wheel selection crosses unmounted history without losing copied text", async ({ page }) => {
  await page.evaluate(() => {
    Object.defineProperty(window.navigator, "clipboard", { configurable: true, get() { throw new Error("Async clipboard is unavailable"); } });
    document.addEventListener("copy", (event) => { window.copiedOutput = event.clipboardData.getData("text/plain"); });
    const { feed, manager } = window.outputTest;
    const snapshot = manager.snapshot.bind(manager);
    window.finishedCopyReads = [];
    manager.snapshot = async (signal, first, last) => {
      const rows = await snapshot(signal, first, last);
      return {
        first: rows.first,
        *[Symbol.iterator]() {
          yield* rows;
          window.setTimeout(() => window.finishedCopyReads.push([first, last]), 0);
        }
      };
    };
    return feed(Array.from({ length: 2000 }, (_, i) => "drag selected line " + i).join("\n") + "\n");
  });
  const tail = await page.locator("#lineBuffer [data-output-id='2000']").boundingBox();
  const pane = await page.locator("#lineBuffer").boundingBox();
  await page.mouse.move(tail.x + 16, tail.y + tail.height / 2);
  await page.mouse.down();
  await page.mouse.move(tail.x + 75, pane.y + pane.height / 2, { steps: 8 });
  await expect.poll(() => page.evaluate(() => document.getSelection().toString().length)).toBeGreaterThan(0);
  await page.mouse.wheel(0, -5000);
  await expect.poll(() => page.evaluate(() => Math.min(...window.outputTest.manager.views.main.mounted.keys()))).toBeLessThan(1800);
  await page.mouse.move(tail.x + 65, pane.y + pane.height / 2 - 10, { steps: 3 });
  await page.mouse.up();
  const expected = await page.evaluate(() => {
    const selection = document.getSelection();
    const endpoint = (node, offset) => {
      const row = (node.nodeType === 1 ? node : node.parentElement).closest("[data-output-id]");
      const prefix = document.createRange();
      prefix.selectNodeContents(row);
      prefix.setEnd(node, offset);
      return { id: Number(row.dataset.outputId), offset: prefix.toString().length };
    };
    const endpoints = [endpoint(selection.anchorNode, selection.anchorOffset), endpoint(selection.focusNode, selection.focusOffset)]
      .sort((a, b) => a.id - b.id || a.offset - b.offset);
    const parts = [];
    for (let id = endpoints[0].id; id <= endpoints[1].id; id++) parts.push("drag selected line " + (id - 1));
    parts[parts.length - 1] = parts[parts.length - 1].slice(0, endpoints[1].offset);
    parts[0] = parts[0].slice(endpoints[0].offset);
    return { text: parts.join("\n"), lines: parts.length, bounds: endpoints.map(({ id }) => id) };
  });
  expect(expected.lines).toBeGreaterThan(150);
  expect(await page.locator("[data-output-id]").count()).toBeLessThan(400);
  await expect.poll(() => page.evaluate((bounds) => window.finishedCopyReads.some(
    ([first, last]) => first === bounds[0] && last === bounds[1]
  ), expected.bounds)).toBe(true);
  await expect(page.locator("#output-announcements")).not.toContainText("Selected output is ready.");
  expect(await page.evaluate(() => window.lastOutputStatus ?? "")).not.toContain("Selected output is ready.");
  await copyThroughNativeEvent(page, expected.text);
});

test("real detached scrollback collapses retained previews but expands newly arriving previews", async ({ page }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const initial = await connections();
  await page.context().route("https://media.example/replay-*.png", (route) => route.fulfill({
    contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20'></svg>"
  }));
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(initial);
  await page.locator("#button-output-split").click();
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "General", exact: true }).click();
  await page.locator("#imageview-option").getByRole("button", { name: "Yes", exact: true }).click();
  await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
  await page.getByLabel("Grid Output", { exact: true }).check();
  await page.locator("#button-client-options-close").click();

  const feed = async (name) => {
    const response = await page.request.post("/fixture/data", { data: { text: "[g] https://media.example/replay-" + name + ".png\n" } });
    expect(response.ok()).toBe(true);
  };
  const dock = page.locator("#secondaryBuffer");
  const before = (buffer) => buffer.getByRole("listitem").filter({ hasText: "replay-before.png" });
  const after = (buffer) => buffer.getByRole("listitem").filter({ hasText: "replay-after.png" });
  const preview = (row) => row.getByRole("button", { name: "Toggle media preview" });
  await feed("before");
  await expect(preview(before(dock))).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("button", { name: "Pause secondary scrolling", exact: true }).click();
  const filler = Array.from({ length: 250 }, (_, index) => "[g] filler " + index).join("\n") + "\n";
  expect((await page.request.post("/fixture/data", { data: { text: filler } })).ok()).toBe(true);
  await feed("unseen");
  const unseen = (buffer) => buffer.getByRole("listitem").filter({ hasText: "replay-unseen.png" });
  await expect(before(dock)).toHaveAttribute("aria-setsize", "252");
  await expect(unseen(dock)).toHaveCount(0);
  const companion = await popOut(page);
  const detached = companion.locator("#secondaryBuffer");
  await expect(preview(before(detached))).toHaveAttribute("aria-expanded", "false");
  await expect(before(detached).locator("img")).toHaveCount(0);
  await expect(unseen(detached)).toHaveCount(0);
  await companion.getByRole("button", { name: "Resume secondary scrolling", exact: true }).click();
  await expect(preview(unseen(detached))).toHaveAttribute("aria-expanded", "false");
  await expect(unseen(detached).locator("img")).toHaveCount(0);
  await feed("after");
  await expect(preview(after(detached))).toHaveAttribute("aria-expanded", "true");
  await expect(after(detached).locator("img")).toHaveCount(1);
  await redockCompanion(companion);
  await expect(preview(unseen(dock))).toHaveAttribute("aria-expanded", "false");
  await expect(preview(after(dock))).toHaveAttribute("aria-expanded", "false");
  await preview(after(dock)).click();
  await expect(after(dock).locator("img")).toHaveCount(1);
});

test("presentation changes preserve active selection and redraw existing previews once unselected", async ({ page }) => {
  await page.route("https://media.example/presentation.png", (route) => route.fulfill({
    contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20'></svg>"
  }));
  await page.evaluate(async () => {
    const { client, feed } = window.outputTest;
    client.setClientOption("imagePreview", true);
    await feed("https://media.example/presentation.png\nSelected output phrase\n");
  });
  const output = page.locator("#lineBuffer");
  await expect(output.locator("img")).toHaveCount(1);
  const row = output.getByRole("listitem").filter({ hasText: "Selected output phrase" });
  await row.evaluate((element) => {
    document.getSelection().selectAllChildren(element);
    window.outputTest.client.setClientOption("lineBufferFontSizePt", 14);
  });
  await expect(output).toHaveCSS("font-size", /18\.66/);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.evaluate(() => document.getSelection().toString())).toBe("Selected output phrase");
  await expect(output.locator("img")).toHaveCount(1);

  await page.evaluate(() => document.getSelection().removeAllRanges());
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "General", exact: true }).click();
  await page.locator("#imageview-option").getByRole("button", { name: "No", exact: true }).click();
  await page.locator("#button-client-options-close").click();
  await expect(output.locator("img")).toHaveCount(0);
  await expect(output.locator("[data-output-media]")).toHaveAttribute("aria-expanded", "false");
  await expect(row).toHaveText("Selected output phrase");
});

test("a real saved log keeps nowrap blocks and interactive media across an export batch", async ({ page }) => {
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const initial = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(initial);
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "General", exact: true }).click();
  await page.locator("#sdwcnowrap-option").getByRole("button", { name: "Yes", exact: true }).click();
  await page.locator("#button-client-options-close").click();
  const rows = Array.from({ length: 260 }, (_, index) => "log fixture row " + (index + 1));
  rows[255] += " https://media.example/log-batch.png";
  await page.route("https://media.example/**", (route) => route.abort());
  const sent = await page.request.post("/fixture/data", {
    data: { text: "before block\n#$# SDWC-START-NOWRAP\n" + rows.join("\n") + "\n#$# SDWC-END-NOWRAP\nafter block\n" }
  });
  expect(sent.ok()).toBe(true);
  await expect(page.locator("#lineBuffer")).toContainText("after block");
  const download = page.waitForEvent("download");
  await page.locator("#button-save-mini").click();
  let html = "";
  for await (const chunk of await (await download).createReadStream()) html += chunk;
  await expect(page.locator("#output-announcements")).toHaveText("Log saved.");
  await page.goto("about:blank");
  await page.setContent(html);
  const buffer = page.locator("#lineBuffer");
  const group = buffer.locator(":scope > .sdwc-nowrap-block");
  await expect(group).toHaveCount(1);
  await expect(group.locator(":scope > div")).toHaveCount(260);
  await expect(group.locator(":scope > div").first()).toHaveText("log fixture row 1");
  await expect(group.locator(":scope > div").last()).toHaveText("log fixture row 260");
  const neighbors = await group.evaluate((element) => [
    element.previousElementSibling?.textContent,
    element.nextElementSibling?.textContent
  ]);
  expect(neighbors).toEqual(["before block", "after block"]);
  await expect(buffer).toHaveCSS("overflow-y", "visible");
  await expect(group.locator("img")).toHaveCount(0);
  const preview = group.getByRole("button", { name: "Toggle media preview" });
  await preview.click();
  await expect(group.locator("img")).toHaveAttribute("src", "https://media.example/log-batch.png");
  await preview.click();
  await expect(group.locator("img")).toHaveCount(0);
});

test("real output keeps multiple media toggles independent on one ANSI row", async ({ page }) => {
  await page.route("https://media.example/**", (route) => route.abort());
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const previous = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(previous);
  const image = "https://media.example/picture.png?a=1&b=2";
  const video = "https://media.example/movie.mp4";
  await page.request.post("/fixture/data", {
    data: { text: "media fixtures " + image + " \u001b[31m" + video + "\u001b[0m after #123\r\n" }
  });
  const row = page.locator("#lineBuffer [data-output-id]").filter({ hasText: "media fixtures" });
  await expect(row.getByRole("link").first()).toHaveAttribute("href", image);
  await expect(row.getByRole("link").nth(1)).toHaveAttribute("href", video);
  await expect(row.locator(".all-copy")).toHaveText("#123");
  const buttons = row.getByRole("button", { name: "Toggle media preview" });
  const first = buttons.nth(0);
  const second = buttons.nth(1);
  await expect(buttons).toHaveCount(2);
  await expect(row.locator("img, video")).toHaveCount(0);
  await first.focus();
  await first.press("Enter");
  await expect(first).toHaveAttribute("aria-expanded", "true");
  await expect(row.locator("img")).toHaveAttribute("src", image);
  await expect(second).toHaveAttribute("aria-expanded", "false");
  await second.click();
  await expect(row.locator("video source")).toHaveAttribute("src", video);
  await expect(second).toHaveAttribute("aria-expanded", "true");
  await first.click();
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await expect(row.locator("img")).toHaveCount(0);
  await expect(row.locator("video source")).toHaveAttribute("src", video);
});

test("downloaded media previews work independently and load only when opened", async ({ page }) => {
  await page.evaluate(() => window.outputTest.feed("https://media.example/picture.png\nhttps://media.example/movie.mp4\n"));
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#button-save-mini").click();
  const stream = await (await downloadPromise).createReadStream();
  let html = "";
  for await (const chunk of stream) html += chunk;
  await page.route("https://media.example/**", (route) => route.abort());
  // Loading just the saved document must not depend on the running webclient.
  await page.goto("about:blank");
  await page.setContent(html);
  await expect(page.locator("img, video")).toHaveCount(0);
  const controls = page.locator("[data-output-media]");
  await controls.nth(0).click();
  await expect(page.locator("img")).toHaveCount(1);
  await controls.nth(0).click();
  await expect(page.locator("img")).toHaveCount(0);
  await controls.nth(1).click();
  await expect(page.locator("video source")).toHaveAttribute("src", "https://media.example/movie.mp4");
  await controls.nth(1).click();
  await expect(page.locator("video")).toHaveCount(0);
});

test("a command echo stays in main even when its text matches a split filter", async ({ page }) => {
  const state = async () => (await page.request.get("/fixture/state")).json();
  const initial = await state();
  await page.goto("/?entry=real");
  await expect.poll(async () => (await state()).connections).toBeGreaterThan(initial.connections);

  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "General", exact: true }).click();
  await page.locator("#localecho-option").getByRole("button", { name: "Yes" }).click();
  await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
  await page.getByRole("tab", { name: /^Custom Filters/ }).click();
  const form = page.locator("#output-rule-form");
  await form.getByLabel("Name", { exact: true }).fill("Fixture echo");
  await form.getByLabel("Pattern (without / delimiters)").fill("^>fixture command$");
  await form.getByRole("button", { name: "Add filter" }).click();
  await page.getByRole("checkbox", { name: "Fixture echo", exact: true }).check();
  await page.locator("#output-layout").selectOption("bottom");
  await page.locator("#button-client-options-close").click();

  const input = page.locator("#inputBuffer");
  const commandsBefore = (await state()).commands.length;
  await input.fill("fixture command");
  await input.press("Enter");
  await expect.poll(async () => (await state()).commands.slice(commandsBefore)).toEqual(["fixture command"]);
  await expect(page.locator("#lineBuffer")).toContainText(">fixture command");
  await expect(page.locator("#secondaryBuffer")).not.toContainText(">fixture command");

  const response = await page.request.post("/fixture/data", { data: { text: ">fixture command\r\n" } });
  expect(response.ok()).toBe(true);
  await expect(page.locator("#secondaryBuffer")).toContainText(">fixture command");
  await expect(page.locator("#lineBuffer")).toContainText(">fixture command");
});

test("deleting a custom filter resets only that filter's draft", async ({ page }) => {
  await page.goto("/?entry=real");
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
  const filters = page.getByRole("tab", { name: /^Custom Filters/ });
  await filters.click();
  const form = page.locator("#output-rule-form");
  const name = form.getByLabel("Name", { exact: true });
  const pattern = form.getByLabel("Pattern (without / delimiters)");
  const cancel = form.getByRole("button", { name: "Cancel edit" });
  for (const [label, regex] of [["Alpha", "^alpha"], ["Beta", "^beta"]]) {
    await name.fill(label);
    await pattern.fill(regex);
    await form.getByRole("button", { name: "Add filter" }).click();
    await page.getByRole("checkbox", { name: label, exact: true }).check();
  }
  await expect(filters).toHaveText("Custom Filters [2/2]");

  await page.getByRole("button", { name: "Edit Alpha" }).click();
  await expect(name).toBeFocused();
  await pattern.fill("[");
  await form.getByRole("button", { name: "Test", exact: true }).click();
  await expect(page.locator("#output-rule-error")).not.toBeEmpty();
  await expect(form.getByRole("status")).toBeEmpty();
  await page.getByRole("button", { name: "Edit Beta" }).click();
  await expect(name).toBeFocused();
  await expect(page.locator("#output-rule-error")).toBeEmpty();
  await expect(pattern).toHaveValue("^beta");
  await form.getByLabel("Sample text").fill("beta match\r\nmiss\rbeta again");
  await form.getByRole("button", { name: "Test", exact: true }).click();
  await expect(form.getByRole("status")).toHaveText("✓ 1: beta match – 2: miss ✓ 3: beta again");

  await name.fill("Unsaved draft");
  await expect(form.getByRole("status")).toBeEmpty();
  await page.getByRole("button", { name: "Delete Alpha" }).click();
  await expect(filters).toHaveText("Custom Filters [1/1]");
  await expect(name).toHaveValue("Unsaved draft");
  await expect(cancel).toBeVisible();
  await page.getByRole("button", { name: "Delete Beta" }).click();
  await expect(filters).toHaveText("Custom Filters [0/0]");
  await expect(name).toBeEmpty();
  await expect(pattern).toBeEmpty();
  await expect(cancel).toBeHidden();
  await expect(form.getByRole("button", { name: "Add filter" })).toBeVisible();
});

test("real custom filter Test ignores results from a discarded draft", async ({ page }) => {
  await page.addInitScript(() => {
    const held = new WeakMap();
    const post = window.Worker.prototype.postMessage;
    const listen = window.Worker.prototype.addEventListener;
    window.Worker.prototype.postMessage = function (message, ...args) {
      if (message.lines?.includes("STALE sample")) held.set(this, message.id);
      return post.call(this, message, ...args);
    };
    window.Worker.prototype.addEventListener = function (type, listener, options) {
      if (type !== "message") return listen.call(this, type, listener, options);
      return listen.call(this, type, (event) => {
        if (event.data.id === held.get(this) && Array.isArray(event.data.matches)) {
          held.delete(this);
          window.holdFilterReply(() => listener(event));
        } else listener(event);
      }, options);
    };
  });
  const connections = async () => (await (await page.request.get("/fixture/state")).json()).connections;
  const initial = await connections();
  await page.goto("/?entry=real");
  await expect.poll(connections).toBeGreaterThan(initial);
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
  await page.getByRole("tab", { name: /^Custom Filters/ }).click();
  const form = page.locator("#output-rule-form");
  const name = form.getByLabel("Name", { exact: true });
  const pattern = form.getByLabel("Pattern (without / delimiters)");
  const sample = form.getByLabel("Sample text");
  const result = form.getByRole("status");

  await name.fill("Saved rule");
  await pattern.fill("^STALE");
  await form.getByRole("button", { name: "Add filter" }).click();
  await page.getByRole("button", { name: "Edit Saved rule" }).click();
  await sample.fill("STALE sample");
  const states = await form.evaluate(async (element) => {
    const result = element.querySelector("#output-rule-test-result");
    const completed = new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("Filter test fixture did not receive a reply")), 3000);
      window.holdFilterReply = (release) => { window.clearTimeout(timer); resolve(release); };
    });
    element.querySelector("#output-rule-test").click();
    const release = await completed;
    const beforeCancel = result.textContent;
    element.querySelector("#output-rule-cancel").click();
    release();
    await Promise.resolve();
    return [beforeCancel, result.textContent];
  });
  expect(states).toEqual(["Testing…", ""]);
  await expect(form.getByRole("button", { name: "Add filter" })).toBeVisible();
  await name.fill("Next rule");
  await pattern.fill("^READY");
  await sample.fill("miss\nREADY sample");
  await form.getByRole("button", { name: "Test", exact: true }).click();
  await expect(result).toHaveText("– 1: miss ✓ 2: READY sample");
  await sample.fill("changed sample");
  await expect(result).toBeEmpty();
});

test("Player, GM, Coder, and Custom filter views retain selections across groups", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.locator("#button-client-options").click();
  const outputTab = page.getByRole("tab", { name: "Output Windows", exact: true });
  await outputTab.click();
  const player = page.getByRole("tab", { name: /^Player Filters/ });
  const admin = page.getByRole("tab", { name: /^GM Filters/ });
  const custom = page.getByRole("tab", { name: /^Custom Filters/ });
  const customPanel = page.locator("#output-custom-panel");
  await expect(customPanel).toBeHidden();
  await expect(player).toHaveAttribute("aria-selected", "true");
  await expect(player).toHaveText("Player Filters [0/13]");
  await player.press("Shift");
  await expect(player).toBeFocused();
  await expect(player).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Grid Output", { exact: true })).toBeVisible();
  await expect(page.getByLabel("SIC", { exact: true })).toBeVisible();
  await expect(page.getByLabel("XHELP", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Television", { exact: true })).toBeVisible();
  const coder = page.getByRole("tab", { name: /^Coder Filters/ });
  await expect(coder).toHaveText("Coder Filters [0/6]");
  for (const [from, key, next] of [
    [player, "ArrowLeft", custom], [custom, "ArrowRight", player],
    [player, "End", custom], [custom, "Home", player]
  ]) {
    await from.press(key);
    await expect(next).toBeFocused();
    await expect(next).toHaveAttribute("aria-selected", "true");
    await expect(next).toHaveAttribute("tabindex", "0");
    await expect(from).toHaveAttribute("tabindex", "-1");
  }
  const ooc = page.getByLabel("OOC Chat", { exact: true });
  await ooc.press("Space");
  await expect(ooc).toBeChecked();
  await expect(ooc).toBeFocused();
  await player.press("ArrowRight");
  await expect(admin).toBeFocused();
  await expect(admin).toHaveAttribute("aria-selected", "true");
  await admin.press("ArrowRight");
  await expect(coder).toBeFocused();
  await expect(coder).toHaveAttribute("aria-selected", "true");
  await coder.press("ArrowLeft");
  await expect(admin).toBeFocused();
  await page.getByLabel("Puppet [All]", { exact: true }).check();
  await expect(player).toHaveText("Player Filters [1/13]");
  await expect(admin).toHaveText("GM Filters [1/33]");
  await custom.click();
  await expect(customPanel).toBeVisible();
  await expect(customPanel).toHaveAttribute("aria-labelledby", "output-filter-tab-custom");
  await page.getByLabel("Name", { exact: true }).fill("My output");
  await page.getByLabel("Pattern (without / delimiters)", { exact: true }).fill("^my output");
  await page.getByRole("button", { name: "Add filter", exact: true }).click();
  await expect(custom).toHaveText("Custom Filters [0/1]");
  await page.getByLabel("My output", { exact: true }).check();
  await expect(custom).toHaveText("Custom Filters [1/1]");
  await expect(customPanel.getByRole("button", { name: "Edit My output" })).toBeVisible();
  await expect(customPanel.getByRole("button", { name: "Delete My output" })).toBeVisible();
  await page.getByRole("tab", { name: "General", exact: true }).click();
  await outputTab.click();
  await expect(player).toHaveAttribute("aria-selected", "true");
  await expect(customPanel).toBeHidden();
  await expect(custom).toHaveText("Custom Filters [1/1]");
  await expect(page.getByLabel("OOC Chat", { exact: true })).toBeChecked();
  await page.locator("#output-layout").selectOption("right");
  await page.locator("#button-client-options-close").click();
  await page.evaluate(() => window.outputTest.feed("[-][OOC-Chat] player line\n[p2 puppet line\nmy output line\n"));
  await expect(page.locator("#secondaryBuffer")).toContainText("player line");
  await expect(page.locator("#secondaryBuffer")).toContainText("puppet line");
  await expect(page.locator("#secondaryBuffer")).toContainText("my output line");
  expect(pageErrors).toEqual([]);
});

test("real Options keyboard navigation retains checkbox focus and announces the active filter group", async ({ page }) => {
  await page.goto("/?entry=real&presets=default");
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
  const player = page.getByRole("tab", { name: /^Player Filters/ });
  const gm = page.getByRole("tab", { name: /^GM Filters/ });
  const custom = page.getByRole("tab", { name: /^Custom Filters/ });
  const channels = page.getByRole("checkbox", { name: "Channels", exact: true });
  const presetsPanel = page.locator("#output-presets");
  await expect(presetsPanel).toHaveAccessibleName("Player Filters [0/1]");
  await channels.press("Space");
  await expect(channels).toBeChecked();
  await expect(channels).toBeFocused();
  await expect(player).toHaveText("Player Filters [1/1]");
  await channels.press("Space");
  await expect(channels).not.toBeChecked();
  await expect(channels).toBeFocused();
  await player.press("ArrowRight");
  await expect(gm).toBeFocused();
  await expect(gm).toHaveAttribute("aria-selected", "true");
  await expect(presetsPanel).toHaveAccessibleName("GM Filters [0/0]");
  await expect(presetsPanel.getByRole("checkbox")).toHaveCount(0);
  await gm.press("End");
  await expect(custom).toBeFocused();
  await expect(presetsPanel).toBeHidden();
  await expect(page.getByRole("tabpanel", { name: "Custom Filters [0/0]" })).toBeVisible();
  await custom.press("ArrowRight");
  await expect(player).toBeFocused();
  await expect(presetsPanel).toHaveAccessibleName("Player Filters [0/1]");
});

test("real Options reopens on Player filters and preserves scroll while refreshing a checkbox", async ({ page }) => {
  await page.setViewportSize({ width: 470, height: 620 });
  await page.goto("/?entry=real");
  const options = page.locator("#button-client-options");
  const close = page.locator("#button-client-options-close");
  const player = page.getByRole("tab", { name: /^Player Filters/ });
  const gm = page.getByRole("tab", { name: /^GM Filters/ });
  const custom = page.getByRole("tab", { name: /^Custom Filters/ });
  await options.click();
  await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
  await gm.click();

  const well = page.locator("#client-options-overlay .well");
  const filter = page.locator("#output-presets").getByRole("checkbox").last();
  await filter.focus();
  await expect(filter).toBeFocused();
  expect(await well.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await well.evaluate((element) => { element.scrollTop = 0; });
  await page.keyboard.press("Space");
  await expect(filter).toBeChecked();
  await expect(filter).toBeFocused();
  expect(await well.evaluate((element) => element.scrollTop)).toBe(0);

  await custom.click();
  await expect(custom).toHaveAttribute("aria-selected", "true");
  await close.click();
  await options.click();
  await expect(player).toHaveAttribute("aria-selected", "true");
  await expect(gm).toHaveText("GM Filters [1/33]");
});

async function observeWindowFocusRequests(page) {
  // Browser window managers can ignore a request to raise a window.
  await page.evaluate(() => {
    const focus = window.focus.bind(window);
    window.outputFocusRequests = 0;
    window.focus = () => {
      window.outputFocusRequests++;
      focus();
    };
  });
  return () => page.evaluate(() => window.outputFocusRequests);
}

test("double-clicking either output pane toggles pause and restores the input cursor", async ({ page }) => {
  await page.evaluate(() => {
    window.outputTest.manager.updateSettings({ open: true, position: "bottom", selected: ["ooc-chat"] });
    window.outputTest.client.preferences.autoScroll = "dbl";
    return window.outputTest.feed("main double click\n[-][OOC-Chat] secondary double click\n");
  });
  await page.locator("#inputBuffer").fill("unfinished command");
  const focusRequests = await observeWindowFocusRequests(page);
  for (const name of ["main", "secondary"]) {
    const output = page.locator(name === "main" ? "#lineBuffer" : "#secondaryBuffer");
    for (const paused of [true, false]) {
      await output.dblclick({ position: { x: 20, y: 40 } });
      expect(await page.evaluate((name) => window.outputTest.manager.views[name].paused, name)).toBe(paused);
      await expect(page.locator("#inputBuffer")).toBeFocused();
      await expect(page.locator("#inputBuffer")).toHaveValue("unfinished command");
    }
  }
  expect(await focusRequests()).toBe(0);
});

test("real output double-click respects the media control and pause-button-only preference", async ({ page }) => {
  const state = async () => (await (await page.request.get("/fixture/state")).json());
  const previous = await state();
  await page.route("https://media.example/double-click.png", (route) => route.fulfill({
    contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20'></svg>"
  }));
  await page.goto("/?entry=real");
  await expect.poll(async () => (await state()).connections).toBeGreaterThan(previous.connections);
  const connected = await state();
  const response = await page.request.post("/fixture/data", {
    data: { text: "ordinary double-click fixture\nhttps://media.example/double-click.png\n" }
  });
  expect(response.ok()).toBe(true);
  const input = page.locator("#inputBuffer");
  await input.fill("retain this draft");
  const openScrollOptions = async (value) => {
    await page.locator("#button-client-options").click();
    await page.getByRole("tab", { name: "General", exact: true }).click();
    await page.locator("#scroll-option select").selectOption(value);
    await page.locator("#button-client-options-close").click();
  };
  const output = page.locator("#lineBuffer");
  const pause = page.getByRole("button", { name: "Pause main scrolling", exact: true });
  await openScrollOptions("dbl");
  const preview = output.getByRole("button", { name: "Toggle media preview" });
  await preview.focus();
  await preview.dblclick();
  await expect(pause).toBeVisible();
  await expect(input).not.toBeFocused();
  await openScrollOptions("none");
  await output.getByText("ordinary double-click fixture", { exact: true }).dblclick();
  await expect(pause).toBeVisible();
  await expect(input).toHaveValue("retain this draft");
  expect((await state()).commands).toEqual(connected.commands);
});

test("double-clicking detached output requests focus for the opener command input", async ({ page, browserName }) => {
  await page.evaluate(() => {
    const { client, manager, feed } = window.outputTest;
    client.preferences.autoScroll = "dbl";
    manager.updateSettings({ open: true, position: "bottom", selected: ["ooc-chat"] });
    return feed("[-][OOC-Chat] detached double click\n");
  });
  const input = page.locator("#inputBuffer");
  await input.fill("unfinished command");
  const popup = await popOut(page);
  const row = popup.getByText("[-][OOC-Chat] detached double click", { exact: true });
  await expect(row).toBeVisible();

  const focusRequests = await observeWindowFocusRequests(page);
  await input.evaluate((element) => {
    const focus = element.focus.bind(element);
    window.outputInputFocusRequests = [];
    element.focus = (options) => {
      if (options !== undefined) window.outputInputFocusRequests.push(options);
      focus(options);
    };
  });
  for (const paused of [true, false]) {
    await input.evaluate((element) => element.setSelectionRange(4, 10));
    await page.locator("#button-output-split").focus();
    await row.dblclick();
    await expect.poll(() => page.evaluate(() => window.outputTest.manager.views.secondary.paused)).toBe(paused);
    expect(await focusRequests()).toBe(paused ? 1 : 2);
    const inputRequests = await page.evaluate(() => window.outputInputFocusRequests);
    expect(inputRequests).toEqual(Array.from({ length: paused ? 1 : 2 }, () => ({ preventScroll: true })));
    if (browserName === "chromium") await expect(input).toBeFocused();
    await expect(input).toHaveValue("unfinished command");
    expect(await input.evaluate((element) => [element.selectionStart, element.selectionEnd])).toEqual([4, 10]);
  }
  expect(await page.evaluate(() => window.contextSent)).toEqual([]);
  await redockCompanion(popup);
});

test("paused secondary keeps its first available row when early history is pruned", async ({ page }) => {
  await page.goto("/?pb=60");
  await page.waitForFunction(() => window.outputTest);
  await page.evaluate(() => window.outputTest.manager.updateSettings({ open: true, selected: ["ooc-chat"] }));
  const secondary = page.locator("#secondaryBuffer");
  const rows = secondary.locator("[data-output-id]");
  await page.getByRole("button", { name: "Pause secondary scrolling", exact: true }).click();
  await expect(secondary).toHaveClass(/scroll-disabled/);
  await expect(page.locator("#output-secondary-help")).toBeVisible();

  const text = (start, count) => Array.from({ length: count }, (_, index) =>
    "[-][OOC-Chat] retained row " + (start + index)).join("\n") + "\n";
  await page.evaluate((burst) => window.outputTest.feed(burst), text(1, 60));
  await expect(rows.first()).toHaveText("[-][OOC-Chat] retained row 1");
  await page.evaluate((burst) => window.outputTest.feed(burst), text(61, 5));
  await expect(rows.first()).toHaveText("[-][OOC-Chat] retained row 6");
  await expect.poll(() => secondary.evaluate((element) => element.scrollTop)).toBe(0);
  await expect(page.getByRole("button", { name: "Resume secondary scrolling", exact: true })).toBeVisible();

  const anchorId = await page.evaluate(() => {
    const { manager } = window.outputTest;
    const view = manager.views.secondary;
    const index = 6;
    view.element.scrollTop = view.index.prefix(index) + 7;
    return view.index.at(index).id;
  });
  await expect.poll(() => page.evaluate((id) => {
    const anchor = window.outputTest.manager.views.secondary.anchor;
    return anchor?.id === id && anchor.offset > 1;
  }, anchorId)).toBe(true);
  const anchoredRow = secondary.locator(`[data-output-id="${anchorId}"]`);
  const rowOffset = () => anchoredRow.evaluate((row) =>
    Math.round(row.getBoundingClientRect().top - row.closest("#secondaryBuffer").getBoundingClientRect().top));
  const before = await rowOffset();
  const evicted = anchorId - 6;
  await page.evaluate((burst) => window.outputTest.feed(burst), text(66, evicted));
  await expect(rows.first()).toHaveText("[-][OOC-Chat] retained row " + anchorId);
  await expect.poll(rowOffset).toBe(before);

  await page.getByRole("button", { name: "Resume secondary scrolling", exact: true }).click();
  await expect(rows.last()).toHaveText("[-][OOC-Chat] retained row " + (65 + evicted));
  await expect.poll(() => secondary.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
});

test("empty secondary uses its configured theme on load and shows pause state before its first match", async ({ page }) => {
  await page.evaluate(() => window.outputTest.manager.updateSettings({ open: true, selected: ["ooc-chat"] }));
  const secondary = page.locator("#secondaryBuffer");
  const help = page.locator("#output-secondary-help");
  await expect(secondary).toBeVisible();
  await expect(help).toContainText("Waiting for matching output.");
  await expect(secondary).toHaveCSS("background-color", "rgb(0, 0, 0)");
  await expect(page.locator("#output-secondary-panel header")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  for (const theme of ["snow", "slither", "corpie", "normal"]) {
    await page.evaluate((theme) => {
      window.outputTest.client.setClientOption("colorSet", theme);
      window.outputTest.client.setClientOption("secondaryColorSet", theme);
    }, theme);
    const colors = await page.locator("#lineBuffer").evaluate((element) => {
      const style = window.getComputedStyle(element);
      return { background: style.backgroundColor, foreground: style.color };
    });
    await expect(secondary).toHaveCSS("background-color", colors.background);
    await expect(help).toHaveCSS("color", colors.foreground);
    await expect(page.locator("#output-secondary-panel")).toHaveCSS("background-color", colors.background);
    await page.reload();
    await page.waitForFunction(() => window.outputTest);
    await expect(secondary).toBeVisible();
    await expect(secondary).toHaveCSS("background-color", colors.background);
    await expect(help).toHaveCSS("color", colors.foreground);
  }
  await page.getByRole("button", { name: "Pause secondary scrolling", exact: true }).click();
  await expect(secondary).toHaveCSS("border-top-style", "dashed");
  await expect(secondary).toHaveCSS("border-top-color", "rgb(255, 0, 0)");
  await page.evaluate(() => window.outputTest.feed("[-][OOC-Chat] first matching message\n"));
  await expect(help).not.toBeVisible();
  await expect(secondary).toHaveCSS("border-top-style", "dashed");
  await expect(secondary).toContainText("first matching message");
  const first = await secondary.locator("[data-output-id]").first().boundingBox();
  const header = await page.locator("#output-secondary-panel header").boundingBox();
  expect(first.y).toBeGreaterThanOrEqual(header.y + header.height);
});

test("compact toolbar keeps Log and Pause visible without horizontal scrolling and unread count precedes Split", async ({ page }, testInfo) => {
  if (testInfo.project.name !== "narrow-touch") await page.setViewportSize({ width: 600, height: 700 });
  await page.evaluate(() => window.outputTest.manager.updateSettings({ open: true, secondarySize: 70 }));
  const help = page.locator("#output-secondary-help");
  await expect(help).toContainText("selecting output filters");
  await page.evaluate(() => window.outputTest.manager.updateSettings({ selected: ["team-chat"] }));
  await expect(help).toContainText("Waiting for matching output.");

  const bar = page.locator(".compact-controls");
  await expect(bar).toBeVisible();
  await expect(page.locator("#button-save-mini .hidden-xs")).toBeVisible();
  await expect(page.locator("#button-auto-scroll .hidden-xs")).toBeVisible();
  const buttons = await bar.locator(":scope > button").evaluateAll((elements) => elements.map((element) => {
    const box = element.getBoundingClientRect();
    const parent = element.parentElement.getBoundingClientRect();
    return { id: element.id, inside: box.left >= parent.left && box.right <= parent.right + 1 && box.top >= parent.top && box.bottom <= parent.bottom + 1 };
  }));
  expect(buttons.every((button) => button.inside)).toBe(true);
  expect(await bar.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await page.getByRole("button", { name: "Pause main scrolling", exact: true }).click();
  await page.evaluate(() => window.outputTest.feed("unread one\nunread two\n"));
  const unread = page.locator(".mini-controls [data-output-unread=main]");
  await expect(unread).toHaveText("2 unread");
  const location = await unread.evaluate((element) => {
    const split = document.querySelector("#button-output-split");
    return { next: element.nextElementSibling.id, left: element.getBoundingClientRect().right <= split.getBoundingClientRect().left };
  });
  expect(location).toEqual({ next: "button-output-split", left: true });

  await page.getByRole("button", { name: "Pause secondary scrolling", exact: true }).click();
  await page.evaluate(() => window.outputTest.feed("[-][Team-Chat] unread secondary\n"));
  await expect(page.locator("[data-output-unread=secondary]")).toHaveText("1 unread");
  await expect(page.locator("[data-output-unread][aria-live=polite]")).toHaveCount(2);
  const repeatedAnnouncements = await page.evaluate(() => {
    const observer = new window.MutationObserver(() => {});
    for (const label of document.querySelectorAll("[data-output-unread][aria-live=polite]")) {
      observer.observe(label, { childList: true, characterData: true, subtree: true });
    }
    try {
      window.outputTest.manager.refreshPresentation();
      return observer.takeRecords().map(({ target }) => target.textContent);
    } finally {
      observer.disconnect();
    }
  });
  expect(repeatedAnnouncements).toEqual([]);

  await page.evaluate(() => window.outputTest.manager.updateSettings({ secondarySize: 25 }));
  const secondaryPause = page.getByRole("button", { name: "Resume secondary scrolling", exact: true });
  await expect(secondaryPause).toBeVisible();
  const pauseText = secondaryPause.getByText("RESUME SCROLL", { exact: true });
  await expect(pauseText).toHaveCount(1);
  await expect(pauseText).toBeHidden();
});

test("filter checkboxes use three responsive columns without overflowing their pane", async ({ page }) => {
  await page.locator("#button-client-options").click();
  await page.getByRole("tab", { name: "Output Windows", exact: true }).click();
  await page.getByRole("tab", { name: /^GM Filters/ }).click();
  for (const [width, expectedColumns] of [[1200, 3], [650, 2], [360, 1]]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(() => page.locator("#output-presets").evaluate((element) => window.getComputedStyle(element).gridTemplateColumns.split(" ").length)).toBe(expectedColumns);
    const layout = await page.locator("#output-presets").evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const boxes = [...element.children].map((row) => row.getBoundingClientRect());
      return {
        topRow: boxes.filter((box) => Math.abs(box.y - boxes[0].y) < 1).length,
        inside: boxes.every((box) => box.left >= bounds.left && box.right <= bounds.right + 1)
      };
    });
    expect(layout).toEqual({ topRow: expectedColumns, inside: true });
  }
});
