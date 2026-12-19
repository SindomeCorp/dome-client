# MOO Setup

Start with MCP for supported IDE and output features. The [protocol reference](SDWC-OOB.md) lists the packages, their dependencies, and example messages. This guide also covers the MOO commands used by the legacy local editor and by IDE tools such as Scratchpad.

## MCP 2.1 setup

1. **Enable MCP on the game connection.** Stock [ToastCore](https://github.com/lisdude/toastcore) already provides MCP 2.1 and Simple Edit 1.0. Its `$mcp` manages sessions and negotiation, and `$mcp.registry` contains the stock packages. If your core uses a custom listener, connect its out-of-band input and connection lifecycle to the MCP implementation. On a core without MCP, implement the [connection and negotiation exchange](SDWC-OOB.md#connection-and-package-negotiation) before adding package handlers. [ToastCore MCP and package registry](https://github.com/lisdude/toastcore/blob/4b6a94d45e7bc5e207682204cd8047992c0af8e3/toastcore.db#L50393-L50569)
2. **Connect the game's edit command to Simple Edit.** In ToastCore, authorized users can enable local editing with `@edit-options +local` and open an editable verb or property with `@edit`. The core's `$generic_editor:invoke_local_editor` chooses Simple Edit when the client has negotiated it. The Simple Edit package's `send_content` and `handle_set` verbs are references for opening a document and handing a save to the game's existing verb or property editor. Keep your game's permission checks in both paths. [ToastCore editor dispatch](https://github.com/lisdude/toastcore/blob/4b6a94d45e7bc5e207682204cd8047992c0af8e3/toastcore.db#L73643-L73668) · [ToastCore Simple Edit handlers](https://github.com/lisdude/toastcore/blob/4b6a94d45e7bc5e207682204cd8047992c0af8e3/toastcore.db#L90174-L90204)
3. **Register only the optional packages your game implements.** See the examples below for browser replies, context profiles, and formatted output. If using ToastCore, model your package object on a child of `$mcp.package`. Set the package's name, version range, and message declarations, then register it in `$mcp.registry`. ToastCore uses the registry for package advertisements and dispatch. Its `@add-package` verb is one registration entry point. [ToastCore package registration](https://github.com/lisdude/toastcore/blob/4b6a94d45e7bc5e207682204cd8047992c0af8e3/toastcore.db#L89993-L90005) · [Stock Simple Edit package declarations](https://github.com/lisdude/toastcore/blob/4b6a94d45e7bc5e207682204cd8047992c0af8e3/toastcore.db#L50817-L50933)
4. **Verify from a fresh connection.** Open **Client Options → Protocols → MCP** and confirm the game advertises MCP 2.1 and the expected packages. Verify an edit and save using an authorized account. For optional packages, test a browser list, hover preview, role-based profile change, or formatted block as appropriate. Also test a player who lacks the relevant read or edit permission. The [IDE guide](ide-editor.md#mud-client-protocol-mcp-simple-edit) explains what the player sees.

### Try Simple Edit on stock ToastCore

On a local test instance, use an authorized programmer with an editable player object. Create a verb and a text-list property that you can safely change.

```moo
@edit-options +local
@verb me:mcp-doc-probe this none this rxd
@prop me.mcp_doc_probe {"Before"}
```

Open `@edit me:mcp-doc-probe`, enter `return 2;`, and save. Verify the source with `@list me:mcp-doc-probe`. Open `@edit me.mcp_doc_probe`, replace `Before` with `After`, and save. Verify the stored text with `@show me.mcp_doc_probe`. The game reports the result in normal output for both saves. This workflow was checked against the [stock ToastCore database](https://github.com/lisdude/toastcore/blob/4b6a94d45e7bc5e207682204cd8047992c0af8e3/toastcore.db).

### Optional package hooks

- **IDE browsers and hover previews.** Register `dns-org-dome-client-verb-prop-browser` and implement `verbs`, `props`, `verb-overlay`, and `prop-overlay`. Resolve targets under the connected player's permissions. In ToastCore, the ordinary object matching and inspection verbs are the starting point for gathering metadata, including `$code_utils:parse_verbref` and `$code_utils:parse_propref` when handling verb or property references. Check the requested member's read permissions before returning source or values. The [browser contract](SDWC-OOB.md#mcp-verb-and-property-browser) gives request fields, reply shapes, and failure examples.
- **Context menu profiles.** Register `dns-org-dome-client-context-profile`. In your login or role-change hook, check the active session for the package, use the player's actual role to choose a profile, and send `select`. When logout leaves the connection open, send `reset`. [Context profile contract](SDWC-OOB.md#selecting-a-logged-in-users-context-menu-profile)
- **Preformatted output.** Register `dns-org-dome-client-nowrap`. In the verb that displays a table or map, send `start`, the usual text lines, and `end` on the same connection. Continue emitting the ordinary text to clients without the package. [Text wrap contract](SDWC-OOB.md#mobile-friendly-text-wrap)
- **VMS integrations.** The optional `dns-org-sindome-verbedit` companion pairs game-side verb identity and VMS notes with Simple Edit saves. Use it only if your MOO implements the companion exchange. [VMS contract](SDWC-OOB.md#sindome-verb-editing-companion)

### ToastCore browser package example

On a child of `$mcp.package` named `dns-org-dome-client-verb-prop-browser`, set the version range to 1.0 and declare the message suffixes and argument order in the package properties.

```moo
package.version_range = {"1.0", "1.0"};
package.messages_in = {{"verbs", {"request", "object"}},
                       {"props", {"request", "object"}},
                       {"verb-overlay", {"request", "object", "member"}},
                       {"prop-overlay", {"request", "object", "member"}}};
package.messages_out = {{"reply", {"request", "json"}}};
```

Implement `handle_verbs`, `handle_props`, `handle_verb-overlay`, and `handle_prop-overlay` on the package. ToastCore passes the session first, followed by the declared fields. In each handler, resolve and inspect the target as `session.connection`, encode the result according to the [browser contract](SDWC-OOB.md#mcp-verb-and-property-browser), and send it from the package with `this:send_reply(session, request, json_chunks)`. Pass the JSON chunks as a list of strings so ToastCore emits the multiline `json` field. Register the package after implementing the handlers. [ToastCore package dispatch and send helpers](https://github.com/lisdude/toastcore/blob/4b6a94d45e7bc5e207682204cd8047992c0af8e3/toastcore.db#L89385-L89451)

## Enabling Local Editing

On ToastCore or compatible cores, run this as the player who will use the editor. With stock ToastCore, the same setting lets `@edit` select the Simple Edit path when the connection supports it.

```moo
@edit-options +local
```

## Optional IDE Feature Flags

These Dome deployment flags default to `true`. They control which IDE tools the deployment exposes. Browsing and hover lookups also require the current game to negotiate the browser package.

```env
IDE_OBJECT_BROWSER_ENABLED=true
IDE_PROPERTY_BROWSER_ENABLED=true
IDE_HOVER_OVERLAYS_ENABLED=true
IDE_REFERENCE_NAVIGATION_ENABLED=true
IDE_SCRATCH_ENABLED=true
```

- `IDE_OBJECT_BROWSER_ENABLED` controls Object Browser tabs and MCP verb-list requests.
- `IDE_PROPERTY_BROWSER_ENABLED` controls Property Browser tabs and MCP property-list requests.
- `IDE_HOVER_OVERLAYS_ENABLED` controls MCP verb and property hover requests.
- `IDE_REFERENCE_NAVIGATION_ENABLED` controls ctrl/cmd-click `@edit <target>` navigation from code references.
- `IDE_SCRATCH_ENABLED` controls IDE scratch toolbar actions using `@scratch` and `@edit me.scratch`.

### Scratch Pad Property Requirement

To support saving scratch pad content for users who can invoke the IDE editor, define a `scratch` property on an appropriate descendant object:

```moo
@prop <obj>.scratch {}
```

### Optional `@scratch` Wrapper Verb

This is not required, but is a useful wrapper for scratch saving from the IDE.

Create the verb:

```moo
@verb <programmer obj>:@scratch any any any rxd
```

Then program it with:

```moo
@program <programmer obj>:@scratch
```

Verb body:

```moo
"For use by clients' local editors, to save new text for a scratch pad.  See $note_editor:local_editing_info() for details.";
set_task_perms(player);
text = $command_utils:read_lines();
if (value_bytes(text) > 10000)
  return player:notify("Scratch not saved! Too large to store. If you think this limit should be increased, talk to a wizard.");
endif
this.scratch = text;
this:notify("Your .scratch property has been updated with the contents of your scratch pad. Any time you save your scratch it overwrites what was there previously. You can view/edit it with @edit me.scratch");
```

## Optional UX Message Hook

### `@@editor-message <message>`
- Why: The IDE sends this message when a user declines to replace an open tab's contents.
- Needed on MOO:
  - Optional support for displaying/echoing editor status messages.

## Legacy Verb Management System (VMS) Notes

This flag controls the legacy `@program` upload path. The [MCP VMS companion](SDWC-OOB.md#sindome-verb-editing-companion) is negotiated separately by the game.

```env
IDE_VMS_NOTE_ENABLED=false
```

When `IDE_VMS_NOTE_ENABLED=true`:
- Program editor saves can prompt for a VMS note if one is not already present.
- The IDE may show a VMS note input associated with `@program` tabs.
- After sending the normal save payload (`@program ...` followed by buffer and `.`), the client sends an additional line containing the VMS note.

That extra line is effectively a commit-style message for the program save. If you enable this feature, your MOO-side `@program` flow should be modified to expect a possible extra post-program line and process/store it appropriately.

When `IDE_VMS_NOTE_ENABLED=false`:
- No VMS prompt is shown.
- No VMS text input is shown.
- No extra VMS line is sent.

## `@edit <obj>:verb --open-parent`

When IDE ctrl/cmd-click navigation is used on an `obj:verb` reference, the client can send:

```moo
@edit <obj>:<verb> --open-parent
```

This behavior is controlled by:

```env
IDE_EDIT_OPEN_PARENT=false
```

When `IDE_REFERENCE_NAVIGATION_ENABLED=true`, `IDE_EDIT_OPEN_PARENT=true`, and your `@edit` implementation supports `--open-parent`, you can pass the argument into `#49:parse_invoke` (Verb Editor) so resolution checks not only the object itself but also its parent chain (similar to `@list` behavior).

Result:
- Ctrl/cmd-click navigation from the IDE becomes much cleaner for inherited verbs.
- Developers can jump to verb definitions without manually hunting through parent objects.

## `@edit <objectId>.<propertyName>`

The IDE uses property targets in this form when opening properties for editing:

```moo
@edit <objectId>.<propertyName>
```

For ToastCore-based setups, this should generally work by default with existing `@edit` behavior.

Needed on MOO:
- `@edit` must accept object/property targets using dot notation.
- Property edit responses should return content in the normal editor-open flow expected by the web client.

## EDITOR ALREADY OPEN VERB

This verb is run when a player uses `@edit` on a verb that is already open in the IDE editor window.

Create the verb:

```moo
@verb <programmer obj>:@@editor-message any any any rxd
```

Then program it with:

```moo
@program <programmer obj>:@@editor-message
```

Verb body:

```moo
"this verb is intended to be called automatically by the IDE editor in order to provide a message to the MOO that is shown to the player";
player:notify(tostr("[IDE Editor] ", argstr));
```

## Saving Verbs with Legacy Local Editing

The legacy local editor can save verbs with a stock `@program` verb. For an MCP document, the IDE sends a [Simple Edit `set` message](SDWC-OOB.md#simple-edit).

The IDE save flow sends:
1. `@program <obj>:<verb>`
2. The verb body as multiline input, terminated by a single `.` line

## Saving Properties with Legacy Local Editing

ToastCore and LambdaCore provide these commands for legacy property uploads. The MOO specifies the upload command when it opens a legacy editor. MCP property edits use the Simple Edit handler instead.

- `@set-note-string <obj>.<prop>` for string-style property editing
- `@set-note-text <obj>.<prop>` for note/text-style property editing

As with other editor saves, the client sends the upload command first, then the multiline content terminated by a single `.` line.

## `@dome-client-user <hostname-or-ip>`

If your game uses this optional hook, implement the command on the player class to receive the hostname or IP reported by Dome. [Connection metadata exchange](SDWC-OOB.md#connection-metadata-marker-dome-client-user)

## Legacy Integration Checklist

- [ ] Verify the game's editor-open response and dot-terminated upload commands for each supported edit type.
- [ ] Verify Ctrl/Cmd-click passes an `@edit` target the game can resolve.
- [ ] Support `@edit <obj>:<verb> --open-parent` if you enable inherited-verb navigation.
- [ ] Implement `@dome-client-user` if your game uses the optional connection metadata hook.

## Optional Sindome Save Commands

These commands are Sindome-specific save paths used by some editor flows:

- `@local-save-node ...`
- `@local-save-node-admin ...`
- `@local-save-note ...`

If your codebase does not use these, you can ignore them. If you need equivalent behavior, implement your own command handlers and return/editor flows that match your local workflow.
