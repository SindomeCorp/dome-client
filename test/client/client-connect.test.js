import { test } from "node:test";
import assert from "node:assert/strict";
import setupDom from "../../test-support/setup-dom.js";
import {
  bindConnectPageActions,
  bindConnectPanelNavigation,
  bindSavedUserPicker,
  createConnectAction,
  getParameterByName,
  initializeAddressFields,
  initializeTransportModeField,
  parsePlayerClientTransportMode,
  setupConnectPageChrome
} from "../../src/client/features/connection/client-connect-workflows.js";

function createStore(t) {
  return {
    put: t.mock.fn(),
    remove: t.mock.fn()
  };
}

test("guest connect stores initial command", async (t) => {
  const { window } = setupDom(t, "<!doctype html><html><body><a class=\"btn-connect-guest\" href=\"/player-client/\"></a></body></html>", { suppressNavigationErrors: true });
  const { store } = await import("../../src/client/core/store.js");
  Object.assign(store, {
    get: () => null,
    put: t.mock.fn(),
    remove: () => {},
    getUsernames: () => [],
    getUser: () => null,
    addUser: () => {},
    purge: () => {}
  });

  // Wait for the synthetic document to finish its own ready event before
  // reproducing the deferred script lifecycle.
  if (window.document.readyState === "loading") {
    await new Promise((resolve) => window.document.addEventListener("DOMContentLoaded", resolve, { once: true }));
  }
  await import("../../src/client/entrypoints/client-connect.js?guest");
  window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  const button = window.document.querySelector(".btn-connect-guest");
  const evt = new window.Event("click", { cancelable: true });
  try {
    button.dispatchEvent(evt);
  } catch (err) {
    void err;
  }
  assert.equal(store.put.mock.calls.length, 1);
  assert.equal(store.put.mock.calls[0].arguments[0], "dc-initial-command");
  assert.equal(store.put.mock.calls[0].arguments[1], "connect guest");
});

test("stored usernames without fields is handled", async (t) => {
  t.mock.timers.enable();
  const { window } = setupDom(t);
  const { store } = await import("../../src/client/core/store.js");
  Object.assign(store, {
    get: () => null,
    put: () => {},
    remove: () => {},
    getUsernames: () => ["foo"],
    getUser: () => null,
    addUser: () => {},
    purge: () => {}
  });

  await import("../../src/client/entrypoints/client-connect.js?guest");
  window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  t.mock.timers.tick(10);
});

test("manual connect clears guest command", async (t) => {
  t.mock.timers.enable();
  const { window } = setupDom(t, "<!doctype html><html><body><a class=\"btn-connect-other\" href=\"/player-client/\"></a></body></html>", { suppressNavigationErrors: true });
  const { store } = await import("../../src/client/core/store.js");
  const origFns = {
    get: store.get,
    put: store.put,
    remove: store.remove,
    getUsernames: store.getUsernames,
    getUser: store.getUser,
    addUser: store.addUser,
    purge: store.purge
  };
  store.get = () => null;
  store.put = () => {};
  store.remove = t.mock.fn();
  store.getUsernames = () => [];
  store.getUser = () => null;
  store.addUser = () => {};
  store.purge = () => {};
  t.after(() => {
    Object.assign(store, origFns);
  });

  await import("../../src/client/entrypoints/client-connect.js?manual");
  window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  t.mock.timers.tick(10);
  const button = window.document.querySelector(".btn-connect-other");
  const evt = new window.Event("click", { cancelable: true });
  try {
    button.dispatchEvent(evt);
  } catch (err) {
    void err; // ignore navigation errors
  }
  assert.ok(evt.defaultPrevented);
  const removed = store.remove.mock.calls.map((c) => c.arguments[0]);
  assert.ok(removed.includes("dc-initial-command"));
  assert.ok(removed.includes("dc-user-login"));
});

test("connect_now stores selected host and port before navigation", async (t) => {
  t.mock.timers.enable();
  const html = "<!doctype html><html><body>"
    + "<input id=\"moo-username\" value=\"char\" />"
    + "<input id=\"moo-password\" value=\"pass\" />"
    + "<input id=\"moo-hostname\" value=\"example.org\" />"
    + "<input id=\"moo-port\" value=\"7777\" />"
    + "<input id=\"mud-use-tls\" type=\"checkbox\" checked />"
    + "<button id=\"connect_now\"></button>"
    + "</body></html>";
  const { window } = setupDom(t, html, { suppressNavigationErrors: true });
  const { store } = await import("../../src/client/core/store.js");
  const putMock = t.mock.fn();
  Object.assign(store, {
    get: () => null,
    put: putMock,
    remove: () => {},
    getUsernames: () => [],
    getUser: () => null,
    addUser: () => {},
    purge: () => {}
  });

  await import(`../../src/client/entrypoints/client-connect.js?connect-now=${Math.random()}`);
  window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  t.mock.timers.tick(10);
  const button = window.document.getElementById("connect_now");
  try {
    button.dispatchEvent(new window.Event("click", { cancelable: true }));
  } catch (err) {
    void err;
  }
  const writes = putMock.mock.calls.map((c) => [c.arguments[0], c.arguments[1]]);
  assert.ok(writes.some(([key, val]) => key === "game-hostname" && val === "example.org"));
  assert.ok(writes.some(([key, val]) => key === "game-port" && val === "7777"));
});

test("connect workflow helpers parse query strings and initialize address fields", () => {
  const { window } = setupDom(null, `<!doctype html><html><body>
    <input id="moo-hostname" value="">
    <input id="moo-port" value="7777">
  </body></html>`);

  assert.equal(getParameterByName("auto", "?auto=first+last&x=1"), "first last");
  assert.equal(getParameterByName("missing", "?auto=hero"), null);
  assert.equal(getParameterByName("auto", "?notauto=hero"), null);

  initializeAddressFields({
    doc: window.document,
    host: "moo.example",
    port: "5555"
  });

  assert.equal(window.document.getElementById("moo-hostname").value, "moo.example");
  const port = window.document.getElementById("moo-port");
  assert.equal(port.value, "7777");
  port.value = "";
  initializeAddressFields({ doc: window.document, host: "unused.example", port: "5555" });
  assert.equal(port.value, "5555");
  assert.equal(window.document.getElementById("moo-hostname").value, "moo.example");
});

test("connect workflow initializes and parses TLS transport mode", () => {
  const { window } = setupDom(null, `<!doctype html><html><body>
    <input id="moo-hostname" value="secure.example">
    <input id="moo-port" value="4444">
    <input id="mud-use-tls" type="checkbox">
  </body></html>`);
  const store = {
    get: (key) => key === "game-transport-tls:secure.example:4444"
  };

  initializeTransportModeField({
    doc: window.document,
    store,
    host: "secure.example",
    port: "4444"
  });

  assert.equal(window.document.getElementById("mud-use-tls").checked, true);
  window.document.getElementById("moo-hostname").value = "new.example";
  window.document.getElementById("moo-hostname").dispatchEvent(new window.Event("input"));
  assert.equal(window.document.getElementById("mud-use-tls").checked, false);
  assert.equal(parsePlayerClientTransportMode("?transport_mode=tls"), "tls");
  assert.equal(parsePlayerClientTransportMode("?transport_mode=ssl"), "tcp");
});

test("connect TLS falls back to storage and accepts only a stored boolean true", (t) => {
  const { window } = setupDom(t, `<!doctype html><html><body>
    <input id="moo-hostname" value="secure.example">
    <input id="moo-port" value="4444">
    <input id="mud-use-tls" type="checkbox">
  </body></html>`);
  const doc = window.document;
  const host = doc.getElementById("moo-hostname");
  const tls = doc.getElementById("mud-use-tls");
  const stored = new Map([
    ["game-transport-tls:secure.example:4444", "true"],
    ["game-transport-tls:insecure.example:4444", "false"],
    ["game-transport-tls:quoted.example:4444", JSON.stringify("true")],
    ["game-transport-tls:broken.example:4444", "unparseable"],
    ["game-transport-tls:empty.example:4444", ""]
  ]);
  const storage = { getItem: (key) => stored.get(key) ?? null };
  initializeTransportModeField({
    doc,
    storage,
    store: {},
    host: "secure.example",
    port: "4444"
  });
  for (const [address, enabled] of [
    ["secure.example", true], ["unknown.example", false],
    ["insecure.example", false], ["quoted.example", false], ["broken.example", false], ["empty.example", false]
  ]) {
    host.value = address;
    host.dispatchEvent(new window.Event("change"));
    assert.equal(tls.checked, enabled, address);
  }

  tls.checked = true;
  initializeTransportModeField({ doc, storage: null, host: "secure.example", port: "4444" });
  assert.equal(tls.checked, false);
  tls.checked = true;
  initializeTransportModeField({ doc, storage: {}, host: "secure.example", port: "4444" });
  assert.equal(tls.checked, false);

  host.remove();
  doc.getElementById("moo-port").remove();
  initializeTransportModeField({ doc, storage, host: "secure.example", port: "4444" });
  assert.equal(tls.checked, true, "the supplied address works when the edit fields are absent");
});

test("connect page chrome temporarily clears existing background images", (t) => {
  t.mock.timers.enable();
  const { window } = setupDom(t, "<!doctype html><html><head></head><body></body></html>");
  window.document.body.style.backgroundImage = "url(hero.png)";

  setupConnectPageChrome({ doc: window.document, win: window });

  assert.equal(window.document.body.style.overflowY, "auto");
  assert.equal(window.document.body.style.scrollbarWidth, "none");
  assert.equal(window.document.body.style.msOverflowStyle, "none");
  assert.match(window.document.head.textContent, /scrollbar/);
  assert.equal(window.document.body.style.backgroundImage, "none");

  t.mock.timers.tick(10);

  assert.equal(window.document.body.style.backgroundImage, "url(\"http://example.com/hero.png\")");

  const schedule = t.mock.fn();
  for (const backgroundImage of ["", "none"]) {
    setupConnectPageChrome({
      doc: window.document,
      win: { getComputedStyle: () => ({ backgroundImage }), setTimeout: schedule }
    });
  }
  assert.equal(schedule.mock.callCount(), 0, "an absent image does not schedule restoration");
});

test("connect action stores login only when credentials are present", (t) => {
  const { window } = setupDom(t, `<!doctype html><html><body>
    <input id="moo-username" value="">
    <input id="moo-password" value="">
    <input id="moo-hostname" value="">
    <input id="moo-port" value="">
    <input id="mud-use-tls" type="checkbox" checked>
  </body></html>`, { suppressNavigationErrors: true });
  const store = createStore(t);
  const savedUsersStore = { addUser: t.mock.fn() };
  const navigation = { location: "" };
  const connect = createConnectAction({
    doc: window.document,
    win: navigation,
    store,
    savedUsersStore
  });

  connect();

  const writes = store.put.mock.calls.map((call) => call.arguments);
  assert.equal(savedUsersStore.addUser.mock.callCount(), 0);
  assert.ok(!writes.some(([key]) => key === "dc-user-login"));
  assert.ok(writes.some(([key, value]) => key === "game-hostname" && value === "moo.sindome.org"));
  assert.ok(writes.some(([key, value]) => key === "game-port" && value === "5555"));
  const transportKey = "game-transport-tls:moo.sindome.org:5555";
  assert.ok(writes.some(([key, value]) => key === transportKey && value === true));
  assert.equal(navigation.location, "/player-client/?gh=moo.sindome.org&gp=5555&transport_mode=tls");

  const tls = window.document.getElementById("mud-use-tls");
  tls.checked = false;
  connect();
  assert.deepEqual(store.put.mock.calls.at(-1).arguments, [transportKey, false]);
  assert.equal(navigation.location, "/player-client/?gh=moo.sindome.org&gp=5555");

  const writesBeforeRemoval = store.put.mock.callCount();
  for (const field of [tls, window.document.getElementById("moo-hostname"), window.document.getElementById("moo-port")]) field.remove();
  connect();
  assert.deepEqual(store.put.mock.calls.slice(writesBeforeRemoval).map(({ arguments: args }) => args), [
    ["game-hostname", "moo.sindome.org"], ["game-port", "5555"]
  ]);
  assert.equal(navigation.location, "/player-client/?gh=moo.sindome.org&gp=5555");
});

test("unavailable saved-character controls leave the manual Connect fields alone", async (t) => {
  for (const missing of ["#moo-username", "#moo-password", "#user-picker", ".user-picker-label", "saved names"]) {
    await t.test(missing, (t) => {
      const { window } = setupDom(t, `<!doctype html><html><body>
        <div id="user-picker" class="hide"><span class="user-picker-label">Choose</span></div>
        <input id="moo-username" value="manual">
        <input id="moo-password" value="fixture">
      </body></html>`);
      const doc = window.document;
      if (missing !== "saved names") doc.querySelector(missing).remove();
      const getUser = t.mock.fn(() => ({ username: "saved", password: "saved-fixture" }));
      bindSavedUserPicker({
        doc,
        win: window,
        logger: { info: t.mock.fn() },
        savedUsersStore: { getUser },
        usernames: missing === "saved names" ? [] : ["saved"]
      });
      assert.equal(getUser.mock.callCount(), 0);
      const picker = doc.getElementById("user-picker");
      if (picker) assert.equal(picker.classList.contains("hide"), true);
      const name = doc.getElementById("moo-username");
      if (name) assert.equal(name.value, "manual");
      const password = doc.getElementById("moo-password");
      if (password) assert.equal(password.value, "fixture");
    });
  }
});

test("saved-character picker tolerates missing optional menu controls", async (t) => {
  for (const missing of [".dropdown-menu", ".divider", ".dropdown-toggle"]) {
    await t.test(missing, (t) => {
      const { window } = setupDom(t, `<!doctype html><html><body>
        <div id="user-picker" class="hide">
          <button class="dropdown-toggle"></button>
          <span class="user-picker-label">Choose</span>
          <ul class="dropdown-menu"><li class="divider"></li></ul>
        </div>
        <input id="moo-username" value="manual">
        <input id="moo-password" value="">
      </body></html>`);
      const doc = window.document;
      doc.querySelector(missing).remove();
      const log = t.mock.fn();
      const errors = [];
      window.addEventListener("error", (event) => { errors.push(event.error); event.preventDefault(); });
      bindSavedUserPicker({
        doc,
        win: window,
        logger: { info: log },
        savedUsersStore: { getUser: () => ({ username: "saved", password: "fixture" }) },
        usernames: ["saved"]
      });
      const picker = doc.getElementById("user-picker");
      assert.equal(picker.querySelector(".user-picker-label").textContent, "saved");
      assert.equal(doc.getElementById("moo-password").value, "fixture");
      assert.equal(log.mock.callCount(), 0, "no preset characters should be logged");
      const toggle = picker.querySelector(".dropdown-toggle");
      if (toggle) {
        const opening = new window.MouseEvent("click", { bubbles: true, cancelable: true });
        toggle.dispatchEvent(opening);
        assert.equal(opening.defaultPrevented, true);
        assert.equal(toggle.getAttribute("aria-expanded"), "true");
        toggle.click();
        assert.equal(toggle.getAttribute("aria-expanded"), "false");
      }
      assert.deepEqual(errors, []);
    });
  }
});

test("saved user picker handles preset characters, commands, and menu dismissal", (t) => {
  const html = `<!doctype html><html><body>
    <div id="user-picker" class="hide">
      <button class="dropdown-toggle"></button>
      <span class="user-picker-label"></span>
      <ul class="dropdown-menu">
        <li class="character" data-username="Preset">Preset</li>
        <li class="character" data-username="Second">Second</li>
        <li class="divider"></li>
        <li class="command" data-command="newChar">New</li>
        <li class="command" data-command="purgeAll">Purge</li>
      </ul>
    </div>
    <input id="moo-username" value="">
    <input id="moo-password" value="">
  </body></html>`;
  const { window } = setupDom(t, html);
  const users = new Map([
    ["hero", { username: "hero", password: "pw" }],
    ["Preset", { username: "Preset", password: "presetpw" }]
  ]);
  const savedUsersStore = {
    getUser: (name) => users.get(name) || null,
    purge: t.mock.fn()
  };
  const logger = { info: t.mock.fn() };
  const reload = t.mock.fn();
  const confirm = t.mock.fn(() => true);
  confirm.mock.mockImplementationOnce(() => false);
  const prompt = t.mock.fn(() => "newbie");
  const pickerWindow = {
    confirm,
    prompt,
    location: { reload }
  };

  bindSavedUserPicker({
    doc: window.document,
    win: pickerWindow,
    logger,
    savedUsersStore,
    usernames: ["Preset", "hero"],
    autoUser: "hero"
  });

  const picker = window.document.getElementById("user-picker");
  const toggle = picker.querySelector(".dropdown-toggle");
  assert.ok(!picker.classList.contains("hide"));
  assert.equal(window.document.getElementById("moo-username").value, "hero");
  assert.equal(picker.querySelectorAll("li.username").length, 1);
  assert.equal(window.document.getElementById("moo-username").style.display, "none");
  assert.deepEqual([...picker.querySelectorAll(".dropdown-menu li")].map((item) => item.getAttribute("tabindex")), [
    "-1", "-1", "-1", null, "-1", "-1"
  ]);
  assert.deepEqual(logger.info.mock.calls[0].arguments, ["Preset characters: preset, second"]);
  const priorLogs = logger.info.mock.callCount();
  picker.querySelector(".divider").click();
  assert.equal(logger.info.mock.callCount(), priorLogs);
  assert.equal(prompt.mock.callCount(), 0);

  toggle.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
  assert.ok(picker.classList.contains("open"));
  window.document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.ok(!picker.classList.contains("open"));

  picker.querySelector("li.character").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  assert.equal(window.document.getElementById("moo-password").value, "presetpw");

  picker.querySelector("[data-command='newChar']").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  assert.equal(window.document.getElementById("moo-username").value, "newbie");
  assert.equal(window.document.activeElement, window.document.getElementById("moo-password"));
  assert.deepEqual(prompt.mock.calls[0].arguments, ["What is your character name?"]);
  assert.deepEqual(logger.info.mock.calls.at(-1).arguments, ["Command selected: newChar"]);

  const forget = picker.querySelector("[data-command='purgeAll']");
  forget.click();
  assert.equal(savedUsersStore.purge.mock.callCount(), 0);
  assert.equal(reload.mock.callCount(), 0);
  assert.equal(prompt.mock.callCount(), 1, "canceling deletion must not open the Add Character prompt");
  forget.click();
  assert.equal(savedUsersStore.purge.mock.callCount(), 1);
  assert.equal(reload.mock.callCount(), 1);
});

test("incomplete Connect forms do not attach a credential shortcut", async (t) => {
  for (const field of ["moo-username", "moo-password", null]) {
    await t.test(field ?? "no credential fields", (t) => {
      const html = field ? `<input id="${field}" value="fixture">` : "";
      const { window } = setupDom(t, html);
      const doc = window.document;
      const connect = t.mock.fn();
      const errors = [];
      window.addEventListener("error", (event) => { errors.push(event.error); event.preventDefault(); });
      bindConnectPageActions({ doc, win: window, store: createStore(t), connect });
      doc.dispatchEvent(new window.KeyboardEvent("keypress", { key: "Enter", bubbles: true }));
      assert.equal(connect.mock.callCount(), 0);
      assert.deepEqual(errors, []);
    });
  }
});

test("incomplete optional Connect panels keep their navigation controls inactive", async (t) => {
  for (const missing of ["next_btn", "back_btn", "address_panel", "contact_panel"]) {
    await t.test(missing, (t) => {
      const { window } = setupDom(t, `<section id="address_panel"></section>
        <section id="contact_panel" class="hidden-panel"></section>
        <button id="next_btn"></button><button id="back_btn"></button>`);
      const doc = window.document;
      doc.getElementById(missing).remove();
      const errors = [];
      window.addEventListener("error", (event) => { errors.push(event.error); event.preventDefault(); });
      bindConnectPanelNavigation({ doc });
      for (const id of ["next_btn", "back_btn"]) {
        const button = doc.getElementById(id);
        if (!button) continue;
        const event = new window.MouseEvent("click", { bubbles: true, cancelable: true });
        button.dispatchEvent(event);
        const hasBothPanels = missing !== "address_panel" && missing !== "contact_panel";
        assert.equal(event.defaultPrevented, hasBothPanels);
      }
      assert.deepEqual(errors, []);
    });
  }
});

test("connect page actions support enter, connect_as, guests, and panel navigation", (t) => {
  const { window } = setupDom(t, `<!doctype html><html><body>
    <input id="moo-username" value="hero">
    <input id="moo-password" value="pw">
    <button id="connect_as"></button>
    <button id="connect_now"></button>
    <a class="btn-connect-guest"></a>
    <a class="btn-connect-other"></a>
    <section id="contact_panel" class="hidden-panel"></section>
    <section id="address_panel"></section>
    <button id="next_btn"></button>
    <button id="back_btn"></button>
  </body></html>`, { suppressNavigationErrors: true });
  const store = createStore(t);
  const connect = t.mock.fn();
  const navigation = { location: "" };

  bindConnectPageActions({
    doc: window.document,
    win: navigation,
    store,
    connect,
    guestConnectCommand: "connect visitor"
  });
  bindConnectPanelNavigation({ doc: window.document });

  const username = window.document.getElementById("moo-username");
  const password = window.document.getElementById("moo-password");
  const press = (key, shiftKey = false) => password.dispatchEvent(new window.KeyboardEvent("keypress", { key, shiftKey, bubbles: true }));
  press("x");
  press("Enter", true);
  password.value = "";
  press("Enter");
  password.value = "pw";
  username.value = "";
  press("Enter");
  assert.equal(connect.mock.callCount(), 0, "unrelated keys and incomplete credentials must leave Connect idle");
  username.value = "hero";
  press("Enter");
  assert.equal(connect.mock.callCount(), 1);
  window.document.getElementById("connect_as").click();
  window.document.getElementById("connect_now").dispatchEvent(new window.Event("click", { cancelable: true }));
  const guest = new window.Event("click", { cancelable: true });
  window.document.querySelector(".btn-connect-guest").dispatchEvent(guest);
  assert.equal(guest.defaultPrevented, true);
  assert.equal(navigation.location, "/player-client/");
  navigation.location = "";
  const manual = new window.Event("click", { cancelable: true });
  window.document.querySelector(".btn-connect-other").dispatchEvent(manual);
  assert.equal(manual.defaultPrevented, true);
  assert.equal(navigation.location, "/player-client/");
  const next = new window.Event("click", { cancelable: true });
  window.document.getElementById("next_btn").dispatchEvent(next);
  assert.equal(next.defaultPrevented, true);

  assert.equal(connect.mock.callCount(), 3);
  assert.deepEqual(store.put.mock.calls[0].arguments, ["dc-initial-command", "connect visitor"]);
  assert.deepEqual(store.remove.mock.calls.map((call) => call.arguments[0]), ["dc-user-login", "dc-initial-command"]);
  assert.ok(!window.document.getElementById("contact_panel").classList.contains("hidden-panel"));
  assert.ok(window.document.getElementById("address_panel").classList.contains("hidden-panel"));

  const back = new window.Event("click", { cancelable: true });
  window.document.getElementById("back_btn").dispatchEvent(back);
  assert.equal(back.defaultPrevented, true);

  assert.ok(window.document.getElementById("contact_panel").classList.contains("hidden-panel"));
  assert.ok(!window.document.getElementById("address_panel").classList.contains("hidden-panel"));
});
