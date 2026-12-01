import { referenceContextMenus } from "../../test-support/context-menu-reference-fixture.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
import ejs from "ejs";
import { contextProfileRegistry, loadContextProfiles } from "../../src/shared/context-menu-profiles.js";
import { CONTEXT_MENUS_KEY, validateContextMenus, compileContextRules, matchContextRules, interpolateCommand, validCaptures } from "../../src/shared/context-menus.js";
import { setupContextMenus } from "../../src/client/features/context-menus/controller.js";

async function files() {
  return Promise.all(Object.keys(contextProfileRegistry).map(async (id) => ({ id, config: JSON.parse(await readFile(new URL("../../data/profiles/" + id + ".json", import.meta.url), "utf8")) })));
}

function matcher() {
  let snapshot;
  return {
    async request(type, payload) {
      if (type === "configure") {
        snapshot = validateContextMenus(payload.config);
        snapshot.rules = new Map(compileContextRules([...snapshot.rules.values()]).map((rule) => [rule.id, rule]));
        matchContextRules("", [...snapshot.rules.values()]);
        return true;
      }
      return matchContextRules(payload.text, snapshot.profiles.get(payload.profile).rules.map((id) => snapshot.rules.get(id)));
    },
    destroy() {}
  };
}

async function app(t, profileLoader, matcherFactory = matcher, savedRules = null) {
  const html = await ejs.renderFile("views/partials/context-menus-options.ejs", {});
  const { window } = new JSDOM("<div id='context-menu-notice'></div>" + html, { url: "https://example.com" });
  if (savedRules !== null) window.localStorage.setItem(CONTEXT_MENUS_KEY, savedRules);
  const controller = setupContextMenus({ client: {}, win: window, doc: window.document, matcherFactory, profileLoader });
  t.after(() => { controller.destroy(); window.close(); });
  return { controller, window };
}

test("named captures distinguish escaped literals, character classes, and lookbehind", () => {
  for (const [pattern, text] of [
    ["\\[(?<object>#[0-9]+)\\]", "[#17]"],
    ["[(?<ghost>)](?<object>#[0-9]+)", "(#17"],
    ["[\\]x(?<ghost>)](?<object>#[0-9]+)", "]#17"],
    ["\\(\\?<ghost>(?<object>#[0-9]+)", "(?<ghost>#17"],
    ["(?<=tag:)(?<object>#[0-9]+)", "tag:#17"],
    ["(?<=tag:)[(?<ghost>)](?<object>#[0-9]+)", "tag:(#17"]
  ]) {
    const document = {
      version: 1,
      rules: [{
        id: "tag", priority: 1, pattern, captures: { object: "object-id" },
        actions: [{ id: "show", label: "Show fixture", type: "game-command", template: "@show ${object}" }]
      }],
      profiles: [{ id: "local", label: "Local fixture", rules: ["tag"] }]
    };
    const validated = validateContextMenus(document);
    const rule = validated.rules.get("tag");
    const matches = matchContextRules(text, compileContextRules([rule]));
    assert.equal(matches.length, 1, pattern);
    assert.equal(interpolateCommand(rule.actions[0], rule, matches[0].values), "@show #17", pattern);

    document.rules[0].captures.ghost = "object-id";
    assert.throws(() => validateContextMenus(document), /rules\[0\]\.captures\.ghost: expected a declared named group/, pattern);
  }
});

test("selection actions must be an array when the profile declares them", () => {
  const profile = { id: "local", label: "Local fixture", rules: [] };
  const read = (candidate) => validateContextMenus({ version: 1, rules: [], profiles: [candidate] }).profiles.get("local");
  assert.deepEqual(read(profile).selectionActions, []);
  assert.deepEqual(read({ ...profile, selectionActions: [] }).selectionActions, []);
  for (const selectionActions of [false, null, 0, "", {}]) {
    assert.throws(() => read({ ...profile, selectionActions }), /profiles\[0\]\.selectionActions: expected an array of at most 24 actions/);
  }
});

test("capture types must be supported strings before they are used as registry keys", () => {
  const rule = { id: "object", priority: 1, pattern: "(?<object>#[0-9]+)", actions: [] };
  const read = (type) => validateContextMenus({
    version: 1, rules: [{ ...rule, captures: { object: type } }], profiles: []
  }).rules.get("object");

  assert.equal(read("object-id").captures.object, "object-id");
  for (const invalid of [["object-id"], [["object-id"]], { toString: "object-id" }, "unknown", false, null]) {
    assert.throws(() => read(invalid), /rules\[0\]\.captures\.object: expected a declared named group with a supported type/);
  }
});

test("separate role files have exact action ordering, delimiters and safe typed interpolation", async () => {
  const expected = {
    player: { object: [], verb: [], property: [] },
    gm: { object: ["@parents #123", "@kids #123", "@notes #123", "look #123"], verb: [], property: [] },
    programmer: {
      object: ["@show #123", ";$string_utils:nn(#123)", "@verbs #123", "@props #123", "@parents #123", "@kids #123 -lcd", "@siblings #123", "@tree #123", "look #123"],
      verb: ["@edit #123:look", "@list #123:look", "@show #123:look", "@args #123:look", "help #123:look"],
      property: ["@edit #123.name", "@show #123.name"]
    }
  };
  for (const { id, config } of await files()) {
    const snapshot = validateContextMenus(config);
    const profile = snapshot.profiles.get(id);
    const rules = compileContextRules(profile.rules.map((id) => snapshot.rules.get(id)));
    if (id === "player") {
      assert.deepEqual(profile.rules, ["player-channel"]);
      assert.equal(config.rules.length, 1);
      assert.deepEqual(config.rules[0].captures, { channel: "channel-name" });
      assert.deepEqual(matchContextRules("#123 #123:look #123.name $object $object:look $object.name", rules), []);
      assert.deepEqual(profile.selectionActions.map((action) => action.action), ["clipboard.copy"]);
      continue;
    }
    for (const [kind, reference] of Object.entries({ object: "#123", verb: "#123:look", property: "#123.name" })) {
      const match = matchContextRules(reference, rules)[0];
      assert.equal(match.text, reference);
      const rule = snapshot.rules.get(match.rule);
      const commands = rule.actions.filter((action) => action.type === "game-command");
      assert.deepEqual(commands.map((action) => interpolateCommand(action, rule, match.values)), expected[id][kind]);
      const labels = expected[id][kind].map((command) => command.startsWith(";") ? "Name and Number" : command.startsWith("look ") ? "Look" : command.split(" ")[0]);
      if (id === "programmer" && kind === "verb") labels.splice(2, 0, "@rename", "@copy");
      assert.deepEqual(rule.actions.map((action) => action.label), ["Copy to Clipboard", ...labels]);
      assert.deepEqual(rule.actions[0], { id: "copy", label: "Copy to Clipboard", type: "client-action", action: "clipboard.copy", input: "target" });
      for (const action of commands) {
        for (const object of ["#123\n@quit", "#123);evil()", "#123.property"]) assert.throws(() => interpolateCommand(action, rule, { ...match.values, object }), /capture/);
        if (kind === "verb") assert.throws(() => interpolateCommand(action, rule, { ...match.values, verb: "look);evil()" }), /capture/);
        if (kind === "property") assert.throws(() => interpolateCommand(action, rule, { ...match.values, property: "name;evil" }), /capture/);
      }
    }
    assert.deepEqual(profile.selectionActions.map((action) => action.action), ["clipboard.copy", "ide.open-scratch"]);
  }
});

test("Programmer symbolic references have numeric-equivalent menus and narrow nonrecursive capture substitution", async () => {
  const { config } = (await files()).find((document) => document.id === "programmer");
  const snapshot = validateContextMenus(config);
  const rules = compileContextRules([...snapshot.rules.values()]);
  for (const suffix of ["", ":inspect", ".name"]) {
    const numeric = matchContextRules("#123" + suffix, rules)[0];
    const symbolic = matchContextRules("$object" + suffix, rules)[0];
    const rule = snapshot.rules.get(symbolic.rule);
    assert.equal(symbolic.rule, numeric.rule);
    assert.equal(symbolic.text, "$object" + suffix);
    for (const action of rule.actions.filter((action) => action.type === "game-command")) {
      assert.equal(interpolateCommand(action, rule, symbolic.values), interpolateCommand(action, rule, numeric.values).replace("#123", "$object"));
      for (const object of ["$object()", "$object.name", "$object:evil()", "$object);evil()", "$object\n@quit", "$object\n", "#123\n", "${object}", "$1bad", "$$object", "#123\u0000"]) {
        assert.equal(validCaptures(rule, { ...symbolic.values, object }), false);
        assert.throws(() => interpolateCommand(action, rule, { ...symbolic.values, object }), /capture/);
      }
    }
    for (let row = 0; row < 3; row++) {
      assert.deepEqual(matchContextRules("$object" + suffix, rules)[0], symbolic);
      assert.ok(rules.every((rule) => rule.regex.lastIndex === 0));
    }
  }
  for (const text of ["x$object", "$$object", "$123", "#$object"]) assert.deepEqual(matchContextRules(text, rules), []);
  for (const { id, config } of await files()) {
    if (id === "programmer") continue;
    const snapshot = validateContextMenus(config);
    assert.deepEqual(matchContextRules("$object $object:inspect $object.name", compileContextRules([...snapshot.rules.values()])), []);
  }
});

test("source-shaped traceback frames win over embedded verbs and copy the complete frame without executable captures", async () => {
  const fixture = JSON.parse(await readFile(new URL("../../test-support/fixtures/context-menu-frames.json", import.meta.url), "utf8"));
  const { config } = (await files()).find((document) => document.id === "programmer");
  const snapshot = validateContextMenus(config);
  const rules = compileContextRules([...snapshot.rules.values()]);
  for (const frame of fixture.frames) {
    const matches = matchContextRules(frame, rules);
    const first = matches[0];
    assert.equal(first.rule, "programmer-frame");
    assert.equal(first.text, frame);
    assert.ok(matches.some((match) => match.rule === "programmer-verb"));
    assert.deepEqual(snapshot.rules.get(first.rule).actions, [{ id: "copy-frame", label: "Copy Frame", type: "client-action", action: "clipboard.copy", input: "target" }]);
    assert.deepEqual(Object.keys(first.values), ["object", "verb", "line"]);
  }
  for (const text of fixture.unsupported) assert.ok(!matchContextRules(text, rules).some((match) => match.rule === "programmer-frame"));
  const frameRule = snapshot.rules.get("programmer-frame");
  const action = { segments: [{ capture: "line" }] };
  for (const line of ["0", "-1", "1;evil()", "1\n@quit", "1000000000"]) assert.throws(() => interpolateCommand(action, frameRule, { object: "#123", verb: "inspect", line }), /capture/);
});

test("file loader fetches only exact registry paths and rejects missing, malformed or misidentified files", async () => {
  const documents = await files();
  const requests = [];
  const fetchFn = async (path) => {
    requests.push(path);
    const document = documents.find((document) => contextProfileRegistry[document.id] === path);
    return { ok: true, text: async () => JSON.stringify(document.config) };
  };
  const loaded = await loadContextProfiles({ fetchFn });
  assert.deepEqual(requests, Object.values(contextProfileRegistry));
  assert.equal(loaded.errors.length, 0);
  assert.equal(loaded.documents.length, 3);
  requests.length = 0;
  assert.deepEqual(await loadContextProfiles({ fetchFn, ids: ["../programmer", "https://evil.test/body", "programmer_body", "gm-staff"] }), { documents: [], errors: [] });
  assert.deepEqual(requests, []);
  for (const response of [
    { ok: false, status: 404 },
    { ok: true, text: async () => "{" },
    { ok: true, text: async () => JSON.stringify(documents[0].config) },
    { ok: true, text: async () => "x".repeat(262145) }
  ]) {
    const invalid = await loadContextProfiles({ fetchFn: async () => response, ids: ["gm"] });
    assert.equal(invalid.documents.length, 0);
    assert.match(invalid.errors[0], /^gm:/);
  }
});

test("only a server selection that changes the Options profile shows a notice", async (t) => {
  const documents = await files();
  const load = async (ids) => ({ documents: documents.filter(({ id }) => !ids || ids.includes(id)), errors: [] });
  const { controller, window } = await app(t, load);
  const notice = window.document.querySelector("#context-menu-notice");
  await controller.ready;
  assert.equal(controller.active().source, "Fallback");
  assert.equal(notice.textContent, "");

  await controller.setServerProfile("player");
  assert.equal(controller.active().source, "selected by server");
  assert.equal(notice.textContent, "");

  controller.update({ override: true, profile: "programmer" });
  await controller.setServerProfile("gm");
  assert.equal(controller.active().profile.id, "programmer");
  assert.equal(notice.textContent, "");
  controller.update({ override: false });
  assert.equal(controller.active().profile.id, "gm");
  assert.equal(notice.textContent, "");

  controller.resetSession();
  await controller.setServerProfile("gm");
  assert.equal(notice.textContent, "Switched to GM context menus.");
  controller.resetSession();
  assert.equal(notice.textContent, "");
});

test("a server selection received during startup is compared with the loaded fallback", async (t) => {
  const documents = await files();
  for (const requested of ["player", "gm"]) {
    const startup = Promise.withResolvers();
    const { controller, window } = await app(t, async (ids) => ids
      ? { documents: documents.filter(({ id }) => ids.includes(id)), errors: [] }
      : startup.promise);
    const selection = controller.setServerProfile(requested);
    startup.resolve({ documents, errors: [] });
    await selection;
    assert.equal(controller.active().profile.id, requested);
    const notice = window.document.querySelector("#context-menu-notice");
    assert.equal(notice.textContent, requested === "gm" ? "Switched to GM context menus." : "");
  }
});

test("file selection reuses compiled revisions, falls back on failure, preserves override and reloads atomically", async (t) => {
  let documents = await files();
  let fail = false;
  const { controller, window } = await app(t, async (ids) => fail ? { documents: [], errors: ["gm: HTTP 404"] } : { documents: documents.filter((document) => !ids || ids.includes(document.id)), errors: [] });
  await controller.ready;
  assert.deepEqual([...controller.snapshot.profiles.keys()], ["player", "gm", "programmer"]);
  const revision = controller.revision;
  await controller.setServerProfile("programmer");
  assert.equal(controller.active().profile.id, "programmer");
  await controller.setServerProfile("gm");
  assert.equal(controller.active().profile.id, "gm");
  window.document.querySelector("#context-menu-notice").textContent = "sentinel";
  await controller.setServerProfile("gm");
  assert.equal(window.document.querySelector("#context-menu-notice").textContent, "sentinel");
  assert.equal(controller.revision, revision, "unchanged file contents and profile switches must reuse the compiled snapshot");
  controller.update({ override: true, profile: "programmer" });
  fail = true;
  await controller.setServerProfile("gm");
  assert.equal(controller.active().source, "Override");
  controller.update({ override: false });
  assert.equal(controller.active().source, "Fallback");
  assert.equal(controller.active().profile.id, "player");
  assert.equal(await controller.reload(JSON.stringify(referenceContextMenus())), false);
  assert.equal(controller.revision, revision);
  fail = false;
  await controller.setServerProfile("gm");
  assert.equal(controller.active().source, "selected by server");
  documents = structuredClone(documents);
  documents[1].config.rules[2].actions.find((action) => action.id === "command-0").label = "Updated parents";
  assert.equal(await controller.reload(JSON.stringify(referenceContextMenus())), true);
  assert.equal(controller.revision, revision + 1);
  assert.equal(controller.snapshot.rules.get("gm-object").actions.find((action) => action.id === "command-0").label, "Updated parents");
  controller.resetSession();
  assert.equal(controller.active().source, "Fallback");
});

test("a changed server profile keeps the other documents and reuses its unchanged revision", async (t) => {
  let documents = await files();
  const { controller, window } = await app(t, async (ids) => ({
    documents: documents.filter(({ id }) => !ids || ids.includes(id)), errors: []
  }));
  await controller.ready;
  const config = referenceContextMenus();
  config.profiles.push({ id: "local-fixture", label: "Local fixture", rules: ["object"] });
  assert.equal(await controller.reload(JSON.stringify(config)), true);
  const error = window.document.querySelector("#context-menu-error");
  const revision = controller.revision;
  await controller.setServerProfile("unknown");
  assert.match(error.textContent, /unknown or invalid/i);
  await controller.setServerProfile("gm");
  assert.equal(error.textContent, "");
  assert.equal(controller.revision, revision);
  assert.equal(controller.active().profile.label, "GM");

  documents = structuredClone(documents);
  documents.find(({ id }) => id === "gm").config.profiles[0].label = "Updated GM";
  await controller.setServerProfile("gm");
  assert.equal(controller.revision, revision + 1);
  assert.equal(controller.active().profile.label, "Updated GM");
  assert.deepEqual([...controller.snapshot.profiles.keys()].sort(), ["gm", "local-fixture", "player", "programmer"]);
  await controller.setServerProfile("gm");
  assert.equal(controller.revision, revision + 1);
  await controller.setServerProfile("programmer");
  assert.equal(controller.active().profile.id, "programmer");
  assert.equal(controller.revision, revision + 1);
});

test("a profile reset retires requests waiting for startup", async (t) => {
  const documents = await files();
  const startup = Promise.withResolvers();
  const roleReads = [];
  const { controller, window } = await app(t, async (ids) => {
    if (!ids) return startup.promise;
    roleReads.push(...ids);
    return { documents: documents.filter(({ id }) => ids.includes(id)), errors: [] };
  });
  const obsolete = controller.setServerProfile("gm");
  controller.resetSession();
  const latest = controller.setServerProfile("programmer");
  await Promise.resolve();
  assert.deepEqual(roleReads, []);

  startup.resolve({ documents, errors: [] });
  await Promise.all([controller.ready, obsolete, latest]);
  assert.deepEqual(roleReads, ["programmer"]);
  assert.equal(controller.active().profile.id, "programmer");
  assert.equal(controller.active().source, "selected by server");
  assert.equal(window.document.querySelector("#context-menu-error").textContent, "");
});

test("late file results cannot restore a session or overwrite newer JSON; hyphens and underscores stay distinct", async (t) => {
  const documents = await files();
  const requests = [];
  let pendingRead;
  const { controller } = await app(t, async (ids) => {
    requests.push(ids);
    return pendingRead?.promise ?? { documents, errors: [] };
  });
  await controller.ready;

  const sessionRead = pendingRead = Promise.withResolvers();
  const selection = controller.setServerProfile("programmer");
  await Promise.resolve();
  assert.deepEqual(requests.at(-1), ["programmer"]);
  controller.resetSession();
  pendingRead = undefined;
  sessionRead.resolve({ documents, errors: [] });
  await selection;
  assert.equal(controller.active().source, "Fallback");

  const oldRead = pendingRead = Promise.withResolvers();
  const slow = controller.reload(JSON.stringify(referenceContextMenus()));
  assert.equal(requests.at(-1), undefined);
  pendingRead = undefined;
  const local = referenceContextMenus();
  local.profiles.push({ ...local.profiles[0], id: "support-gm", label: "Hyphen" }, { ...local.profiles[0], id: "support_gm", label: "Underscore" });
  await controller.reload(JSON.stringify(local));
  oldRead.resolve({ documents, errors: [] });
  assert.equal(await slow, false);
  await controller.setServerProfile("support-gm");
  assert.equal(controller.active().profile.label, "Hyphen");
  await controller.setServerProfile("support_gm");
  assert.equal(controller.active().profile.label, "Underscore");
  await controller.setServerProfile("support/gm");
  assert.equal(controller.active().source, "Fallback");
  const latestRead = pendingRead = Promise.withResolvers();
  local.profiles[0].label = "Latest local draft";
  const editing = controller.reload(JSON.stringify(local));
  pendingRead = undefined;
  const readsDuringReload = requests.length;
  await controller.setServerProfile("gm");
  assert.equal(requests.length, readsDuringReload);
  latestRead.resolve({ documents, errors: [] });
  assert.equal(await editing, true);
  assert.equal(controller.config.profiles[0].label, "Latest local draft");
  assert.equal(controller.active().profile.id, "gm");
});


test("registered Player JSON is the baseline, including edits and reloads, unless locally overridden", async (t) => {
  const documents = await files();
  const player = documents.find((document) => document.id === "player").config;
  player.profiles[0].label = "Custom Player";
  player.rules[0].actions[0].label = "Custom rewind";
  const { controller } = await app(t, async () => ({ documents, errors: [] }));
  await controller.ready;
  assert.deepEqual(controller.config, { version: 1, rules: [], profiles: [] });
  assert.equal(controller.active().profile.label, "Custom Player");
  assert.equal(controller.snapshot.rules.get("player-channel").actions[0].label, "Custom rewind");
  await controller.setServerProfile("player");
  assert.equal(controller.active().profile.label, "Custom Player");
  player.profiles[0].label = "Reloaded Player";
  player.rules[0].actions[0].label = "Reloaded rewind";
  assert.equal(await controller.reload(JSON.stringify(controller.config)), true);
  assert.equal(controller.active().profile.label, "Reloaded Player");
  assert.equal(controller.snapshot.rules.get("player-channel").actions[0].label, "Reloaded rewind");
  const local = { version: 1, rules: [], profiles: [{ ...player.profiles[0], label: "Personal override" }] };
  assert.equal(await controller.reload(JSON.stringify(local)), false, "local profiles still need self-contained rule declarations");
  local.rules = player.rules;
  assert.equal(await controller.reload(JSON.stringify(local)), true);
  assert.equal(controller.active().profile.label, "Personal override");
});

test("a late profile file cannot replace a newer role or a reloaded document", { timeout: 5000 }, async (t) => {
  const documents = await files();
  let current = documents;
  let delayed;
  const { controller, window } = await app(t, async (ids) => {
    if (delayed && ids?.[0] === "gm") {
      delayed.entered.resolve();
      return delayed.reply.promise;
    }
    return { documents: current.filter(({ id }) => !ids || ids.includes(id)), errors: [] };
  });
  const startGM = async () => {
    const entered = Promise.withResolvers();
    const reply = Promise.withResolvers();
    delayed = { entered, reply };
    const selection = controller.setServerProfile("gm");
    await entered.promise;
    delayed = null;
    return { selection, reply };
  };
  const error = window.document.querySelector("#context-menu-error");
  await controller.ready;

  const obsoleteFailure = await startGM();
  await controller.setServerProfile("programmer");
  assert.equal(controller.active().profile.id, "programmer");
  obsoleteFailure.reply.reject(new Error("Obsolete GM fetch failure"));
  await obsoleteFailure.selection;
  assert.equal(controller.active().profile.id, "programmer");
  assert.equal(controller.active().source, "selected by server");
  assert.equal(error.textContent, "");

  const obsoleteSuccess = await startGM();
  current = structuredClone(documents);
  current.find(({ id }) => id === "gm").config.profiles[0].label = "Latest GM";
  assert.equal(await controller.reload(JSON.stringify(controller.config)), true);
  assert.equal(controller.active().profile.label, "Latest GM");
  const revision = controller.revision;
  obsoleteSuccess.reply.resolve({ documents: documents.filter(({ id }) => id === "gm"), errors: [] });
  await obsoleteSuccess.selection;
  assert.equal(controller.active().profile.label, "Latest GM");
  assert.equal(controller.active().source, "selected by server");
  assert.equal(controller.revision, revision);
  assert.equal(error.textContent, "");
});

test("failed reload applies the latest recognized OOB choice while preserving override, reset and snapshot", async (t) => {
  const documents = await files();
  const requests = [];
  let pendingReload;
  const { controller } = await app(t, async (ids) => {
    requests.push(ids);
    return !ids && pendingReload ? pendingReload.promise : { documents, errors: [] };
  });
  await controller.ready;
  const revision = controller.revision;
  const snapshot = controller.snapshot;
  async function failDuring(action) {
    const read = pendingReload = Promise.withResolvers();
    const reload = controller.reload(JSON.stringify(controller.config));
    const readsDuringReload = requests.length;
    await action();
    assert.equal(requests.length, readsDuringReload, "a pending reload owns the profile lookup");
    read.resolve({ documents: [], errors: ["gm: HTTP 500"] });
    assert.equal(await reload, false);
    assert.equal(controller.revision, revision);
    assert.equal(controller.snapshot, snapshot);
    pendingReload = undefined;
  }
  await failDuring(async () => {
    await controller.setServerProfile("gm");
    await controller.setServerProfile("programmer");
  });
  assert.equal(controller.active().profile.id, "programmer");
  assert.equal(controller.active().source, "selected by server");
  controller.update({ override: true, profile: "gm" });
  await failDuring(() => controller.setServerProfile("player"));
  assert.equal(controller.active().profile.id, "gm");
  assert.equal(controller.active().source, "Override");
  controller.update({ override: false });
  assert.equal(controller.active().profile.id, "player");
  assert.equal(controller.active().source, "selected by server");
  await failDuring(async () => {
    await controller.setServerProfile("programmer");
    controller.resetSession();
  });
  assert.equal(controller.active().profile.id, "player");
  assert.equal(controller.active().source, "Fallback");
  await failDuring(() => controller.setServerProfile("unknown"));
  assert.equal(controller.active().source, "Fallback");
});

test("startup worker validation isolates broken files and never invents a bundled profile when all fail", async (t) => {
  const documents = await files();
  const bad = structuredClone(documents.find((document) => document.id === "gm"));
  bad.config.rules.push({ id: "empty", priority: 0, pattern: "^", captures: {}, actions: [] });
  const mixed = await app(t, async () => ({ documents: documents.map((document) => document.id === "gm" ? bad : document), errors: [] }));
  await mixed.controller.ready;
  assert.deepEqual([...mixed.controller.snapshot.profiles.keys()], ["player", "programmer"]);
  assert.match(mixed.window.document.querySelector("#context-menu-error").textContent, /gm:.*zero-length/);
  const broken = await app(t, async () => ({ documents: [bad], errors: [] }));
  await broken.controller.ready;
  assert.equal(broken.controller.active().profile, null);
  assert.equal(broken.controller.snapshot.profiles.size, 0);
  assert.match(broken.window.document.querySelector("#context-menu-error").textContent, /zero-length/);
});

test("profile startup installs a successful snapshot just once without warnings", async (t) => {
  const { controller, window } = await app(t, null);
  await controller.ready;
  assert.equal(controller.revision, 1);
  assert.equal(controller.active().profile.id, "player");
  assert.equal(controller.active().source, "Fallback");
  assert.equal(window.document.querySelector("#context-menu-error").textContent, "");
});

test("profile startup recovers invalid saved rules with the registered files and reports the failure", async (t) => {
  const documents = await files();
  let loads = 0;
  const { controller, window } = await app(t, async () => {
    loads++;
    return { documents, errors: [] };
  }, matcher, "{");
  await controller.ready;
  assert.equal(loads, 1);
  assert.equal(controller.revision, 1);
  assert.equal(controller.active().profile.id, "player");
  assert.match(window.document.querySelector("#context-menu-error").textContent, /Previous valid context menus remain active/);
});

test("profile startup cannot recover over a newer successful reload", async (t) => {
  const documents = await files();
  const initial = Promise.withResolvers();
  let loads = 0;
  const { controller, window } = await app(t, () => {
    if (++loads === 1) return initial.promise;
    return Promise.resolve({ documents, errors: [] });
  });
  assert.equal(loads, 1);
  const loaded = await controller.reload(JSON.stringify(controller.config));
  assert.equal(loaded, true);
  controller.update({ override: true, profile: "gm" });
  const revision = controller.revision;

  initial.reject(new Error("Obsolete startup load failed"));
  await controller.ready;
  assert.equal(loads, 2);
  assert.equal(controller.revision, revision);
  assert.equal(controller.active().profile.id, "gm");
  assert.equal(controller.active().source, "Override");
  assert.equal(window.document.querySelector("#context-menu-error").textContent, "");
});

test("Options reload stops superseded startup probes before another profile is compiled", { timeout: 5000 }, async (t) => {
  const documents = await files();
  const firstStarted = Promise.withResolvers();
  const finishFirst = Promise.withResolvers();
  const configured = [];
  let firstDestroyed = false;
  const { controller, window } = await app(t, async () => ({ documents, errors: [] }), () => {
    const first = configured.length === 0;
    const worker = matcher();
    return {
      async request(type, payload) {
        configured.push(payload.config.profiles.map(({ id }) => id));
        if (first) {
          firstStarted.resolve();
          await finishFirst.promise;
        }
        return worker.request(type, payload);
      },
      destroy() {
        if (first) firstDestroyed = true;
        worker.destroy();
      }
    };
  });
  await firstStarted.promise;
  const doc = window.document;
  const local = { version: 1, rules: [], profiles: [{
    id: "player", label: "New Player", rules: [], selectionActions: []
  }] };
  const installed = Promise.withResolvers();
  const unsubscribe = controller.subscribe(() => {
    if (controller.active().profile?.label === "New Player") installed.resolve();
  });
  t.after(unsubscribe);
  doc.querySelector("#context-menu-json").value = JSON.stringify(local);
  doc.querySelector("#context-menu-reload").click();
  await installed.promise;
  finishFirst.resolve();
  await controller.ready;
  assert.deepEqual(configured, [["player"], ["player", "gm", "programmer"]]);
  assert.equal(firstDestroyed, true);
  assert.equal(controller.revision, 1);
  assert.equal(doc.querySelector("#context-menu-active").textContent, "Active Profile: New Player (Fallback)");
  assert.equal(doc.querySelector("#context-menu-error").textContent, "");
});

test("an obsolete server profile compilation cannot undo a newer Options reload", { timeout: 5000 }, async (t) => {
  const documents = await files();
  const gm = structuredClone(documents.find(({ id }) => id === "gm"));
  gm.config.profiles[0].label = "Older GM";
  const latest = structuredClone(documents);
  latest.find(({ id }) => id === "gm").config.profiles[0].label = "New GM";
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let initialized = false;
  const { controller } = await app(t, async (ids) => ({
    errors: [],
    documents: !initialized ? documents : ids ? [gm] : latest
  }), () => {
    const worker = matcher();
    return {
      ...worker,
      async request(type, payload) {
        if (type === "configure" && payload.config.profiles.some(({ label }) => label === "Older GM")) {
          entered.resolve();
          await release.promise;
        }
        return worker.request(type, payload);
      }
    };
  });
  t.after(() => release.resolve());
  await controller.ready;
  initialized = true;
  const older = controller.setServerProfile("gm");
  await entered.promise;
  assert.equal(await controller.reload(JSON.stringify(controller.config)), true);
  assert.equal(controller.active().profile.label, "New GM");
  assert.equal(controller.active().source, "selected by server");
  const revision = controller.revision;

  release.resolve();
  await older;
  assert.equal(controller.revision, revision);
  assert.equal(controller.active().profile.label, "New GM");
  assert.equal(controller.active().source, "selected by server");
});
