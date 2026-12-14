# IDE Editor

The IDE editor is the multi-tab developer editor used by the web client for verb/property editing and code navigation.

It runs in a dedicated popup window at:

- `/editor/ide/`

Core implementation files:

- `src/client/features/editor/ide.js` (window lifecycle and reuse)
- `src/client/features/editor/react/EditorIDE.jsx` (IDE UI and behavior)
- `views/editors/ide.ejs` (server-rendered bootstrapping data attrs)

## Window Lifecycle

The client opens the IDE through `dome.openIDE(editor)`.

Behavior:

- Reuses a named popup window (`dome-ide`) when possible.
- If the existing window is already on `/editor/ide/`, sends a `postMessage` tab-open event immediately.
- If not ready yet, stores pending editor/socket state and sends once IDE reports ready.

Handshake messages:

- IDE window sends: `ide-ready`
- Parent sends: `ide-open-tab` with an editor payload

## Tab Model

Each tab includes:

- `editorName` / `title`
- `uploadCommand`
- parsed `command` and `commandTarget`
- `content`, `savedContent`, `dirty`

Tab types include:

- Normal editor tabs
- `Object Browser` tab
- `Property Browser` tab

The IDE tracks recently active tabs and uses that history for fallback focus when closing the active tab.

## Legacy Save Flow

Save action (`Ctrl/Cmd+S`) behavior:

1. Send `uploadCommand`
2. Send tab buffer as `content + "\n."`
3. Mark tab clean (`dirty=false`, update `savedContent`)

On connections that negotiate `dns-org-sindome-verbedit`, the IDE waits
for Sindome's property response to legacy `@@set`, `@set-note-string` and
`@set-note-text` uploads targeting a numbered object property. It checks
the input prompt and the property name and object number in the success
line. Keep terminal reply formats stable. Only one property save can be
pending because errors carry no target. After 20 seconds without confirmation,
check the game output before retrying. No extra protocol messages are sent.

Only tabs with a real `commandTarget` are saveable.

When `EDITOR_IDE_PARSER=moo`, the IDE can show local MOO parser diagnostics in
`@program` tabs. If `EDITOR_IDE_PARSER_BLOCK_SAVE=true`, visible parser errors
block `@program` saves and move the editor to the first error. When the block
flag is false, diagnostics remain local-only and saves continue to send.

## MUD Client Protocol (MCP) Simple Edit

On a game that offers MCP 2.1 and advertises `dns-org-mud-moo-simpleedit`
1.0, use the game's edit command to open the document in the IDE. Allow
pop-ups for the client. The IDE uses MOO syntax highlighting and diagnostics
for `moo-code`, and plain text for `string` and `string-list`.

**Save** sends the document back over the same game connection using the
original reference and type supplied by the game. Simple Edit has no save
acknowledgment. The editor reports when the text was sent and keeps changed
text marked unsaved. Check game output for compile or permission errors,
or reopen from the game to verify the stored version. A disconnect leaves
the tab and draft open. Reopen the document in the new session and copy any
changes you want to send again.

The client uses MCP 2.1, package negotiation 1.0–2.0, and Simple Edit 1.0.
It accepts up to 8 concurrent incoming documents, 8,192 lines and 256 KiB
per document including line separators, and 16 KiB per wire line. It keeps
save handles for the 64 most recent edits on the connection. [MOO Setup](MOO-SETUP.md#mcp-21-setup) · [Simple Edit contract](SDWC-OOB.md#simple-edit)

[MCP 2.1 specification](https://www.moo.mud.org/mcp2/mcp2.html) ·
[Simple Edit specification](https://www.moo.mud.org/mcp/simpleedit.html)

### Sindome VMS saves

On a MOO that negotiates the Sindome VMS companion
(`dns-org-sindome-verbedit` 1.0), use the game's normal edit command, such as
`@edit #123:look`. The IDE prompts for the required VMS note when you save.
The MOO can keep its in-game VMS prompt for standard Simple Edit clients
and offer legacy local editing to clients without Simple Edit.

The companion sends the exact verb target and VMS requirement ahead of
Simple Edit content. On Save the client sends the VMS note and a request
identifier on the companion package, followed by the standard Simple Edit
document. The companion returns a result for that request. A successful
compile marks the submitted revision saved, including when the game reports
an export warning. Later typing stays unsaved. If the save is rejected or
the connection drops, the draft stays open. After reconnecting, run `@edit`
for the same verb again. The IDE refreshes the existing tab's save reference
and keeps its text and undo history. If the game's copy changed, the IDE
asks you to confirm before saving the draft over it. When Sindome supplies
a renewal ticket, Save can also recover a definite expired reference after you
log back in. Dome sends at most one renewal request and retries the save only
after the game approves it. An unconfirmed save stays unconfirmed.

## Supported Edit Commands

The IDE is command-aware and currently handles:

- `@program` (MOO mode enabled)
- `@set-note-text`
- `@set-note-string`
- `@local-save-node`
- `@local-save-node-admin`
- `@local-save-note`
- `@scratch`

Line limits are enforced for local-save commands (configurable via env; passed through `views/editors/ide.ejs` data attrs).

## Scratch Support

Header actions:

- `Add Scratch` opens a temporary scratch tab (`@scratch ...` command)
- `View Saved Scratch` sends `@edit me.scratch`

Controlled by `IDE_SCRATCH_ENABLED` (default: true).

MOO-side setup for scratch is documented in `docs/MOO-SETUP.md`.

## Object / Property Browsers

The IDE can open browser tabs for existing objects, verbs, and properties.
**Load Verbs** and **Load Props** fetch data when the active game has completed
negotiation of `dns-org-dome-client-verb-prop-browser` 1.0. Without that
package, the load controls are disabled. Check **Client Options → Protocols
→ MCP** for the package's status.

Deployments can control the tabs with `IDE_OBJECT_BROWSER_ENABLED` and
`IDE_PROPERTY_BROWSER_ENABLED`, both enabled by default. Selecting an entry
runs the game's `@edit <obj>:<verb>` or `@edit <obj>.<property>` command.
The game decides how to open the editor. [Browser package contract](SDWC-OOB.md#mcp-verb-and-property-browser)

## Ctrl/Cmd-Click Navigation

Inside `@program` tabs, Ctrl/Cmd-clicking a detected `obj:verb` or `obj.prop` reference sends:

- `@edit <target>`

Controlled by `IDE_REFERENCE_NAVIGATION_ENABLED` (default: true).

If `IDE_EDIT_OPEN_PARENT=true` and target is a verb (`:` form), IDE appends:

- ` --open-parent`

So emitted command becomes:

- `@edit <obj>:<verb> --open-parent`

## Hover Previews

In verb editor tabs, hover over a detected verb or property reference for a
preview. The IDE uses the negotiated browser package's `verb-overlay` and
`prop-overlay` requests. The MOO decides what the player can inspect.
Deployments can disable previews with `IDE_HOVER_OVERLAYS_ENABLED`. [Browser package contract](SDWC-OOB.md#mcp-verb-and-property-browser)

## Legacy VMS Note Flow (Optional)

Controlled by env:

- `IDE_VMS_NOTE_ENABLED` (default: false)

When enabled for `@program` tabs:

- IDE can prompt for/save a VMS note.
- On save, if note text is non-empty, an extra line is sent after the normal `@program` upload payload.

When disabled:

- No VMS UI, no prompt, no extra line emitted.

## User Controls / Preferences

IDE supports:

- Light/dark toggle
- Tab orientation (`top` or `left`), persisted in `localStorage` (`ide-orientation`)
- VIM keybinding toggle
- Word-wrap toggle across all tabs
- Editor font updates via message (`ide-set-font` / `set-editor-font`)
- Shortcuts overlay

## Keyboard Shortcuts

- Save tab: `Ctrl/Cmd+S`
- Close active tab: `Ctrl/Cmd+E`
- VIM on: `Ctrl/Cmd+1`
- VIM off: `Ctrl/Cmd+0`
- Prev tab: `Ctrl/Cmd+[`
- Next tab: `Ctrl/Cmd+]`
- Toggle wrap: `Ctrl+Shift+L`
- Toggle tab orientation: `Ctrl/Cmd+Shift+X`
- Toggle shortcuts overlay: `Ctrl/Cmd+/`
- Reference jump: `Ctrl/Cmd+Click`

## Environment Controls

Relevant env toggles:

- `IDE_EDIT_OPEN_PARENT`
- `IDE_VMS_NOTE_ENABLED`
- `IDE_OBJECT_BROWSER_ENABLED`
- `IDE_PROPERTY_BROWSER_ENABLED`
- `IDE_HOVER_OVERLAYS_ENABLED`
- `IDE_REFERENCE_NAVIGATION_ENABLED`
- `IDE_SCRATCH_ENABLED`
- `EDITOR_IDE_PARSER`
- `EDITOR_IDE_PARSER_BLOCK_SAVE`
- `LOCAL_SAVE_NODE_MAX_LINES`
- `LOCAL_SAVE_NODE_ADMIN_MAX_LINES`
- `LOCAL_SAVE_NOTE_MAX_LINES`

## MOO Requirements

See [MOO Setup](MOO-SETUP.md#mcp-21-setup) for MCP, browser and hover support, ToastCore's built-in editor hooks, and legacy local-edit commands.

See:

- `docs/MOO-SETUP.md`
