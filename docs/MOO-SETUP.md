# MOO Setup

This document tracks what must exist on the MOO side for the web client to function fully. In many cases, a stock ToastCore or LambdaCore db will have these verbs. If changes are required, they will be called out.

## Enabling Local Editing

Run:

```moo
@edit-options +local
```

## Optional IDE Feature Flags

These flags default to `true` and can be disabled when the connected MOO does not support the related IDE command flow:

```env
IDE_OBJECT_BROWSER_ENABLED=true
IDE_PROPERTY_BROWSER_ENABLED=true
IDE_HOVER_OVERLAYS_ENABLED=true
IDE_REFERENCE_NAVIGATION_ENABLED=true
IDE_SCRATCH_ENABLED=true
```

- `IDE_OBJECT_BROWSER_ENABLED` controls Object Browser tabs and `SDWC%%VERBS%%` requests.
- `IDE_PROPERTY_BROWSER_ENABLED` controls Property Browser tabs and `SDWC%%PROPS%%` requests.
- `IDE_HOVER_OVERLAYS_ENABLED` controls hover metadata requests using `SDWC%%VERB-OVERLAY%%` and `SDWC%%PROP-OVERLAY%%`.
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
- Why: Client uses it for duplicate-tab feedback routed through MOO output.
- Needed on MOO:
  - Optional support for displaying/echoing editor status messages.

## Verb Management System (VMS) Notes

VMS notes are controlled by:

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

## Optional Dome MCP Packages

Dome uses three independently negotiated MCP 2.1 packages for context profiles,
nowrap output, and the IDE verb and property browser. See the [wire formats](SDWC-OOB.md).
Games can enable standard Simple Edit independently.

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

## SAVING VERBS

With a stock `@program` verb, saving verbs from the IDE window should work automatically.

The IDE save flow sends:
1. `@program <obj>:<verb>`
2. The verb body as multiline input, terminated by a single `.` line

## SAVING PROPERTIES (`@set-note-string` / `@set-note-text`)

These commands already exist in ToastCore/LambdaCore and do not need to be updated. The editor invokes these commands when saving a property edit:

- `@set-note-string <obj>.<prop>` for string-style property editing
- `@set-note-text <obj>.<prop>` for note/text-style property editing

As with other editor saves, the client sends the upload command first, then the multiline content terminated by a single `.` line.

## `@dome-client-user <hostname-or-ip>`

The web client sends this command as part of connection metadata flow (in response to the server marker `#$# dome-client-user`).

If you want to register the actual IP/hostname connecting to your server, you can implement this command and hook it into `$player.all_connect_places` however you want.
See the [Dome connection metadata handshake](SDWC-OOB.md#connection-metadata-marker-dome-client-user).

## Implementation Checklist

- [ ] Implement `@dome-client-user`
- [ ] Implement/verify `@edit <obj>:<verb> --open-parent` if you want inherited-verb navigation
- [ ] Implement `#0:do_out_of_band_command` + `$code_utils` verbs
- [ ] Implement/verify upload commands and dot-terminated multiline save
- [ ] Verify obj:verb hover behavior
- [ ] Verify obj:verb command/control+click behavior

## Sindome Specific - You can ignore or write your own implementations

These commands are Sindome-specific save paths used by some editor flows:

- `@local-save-node ...`
- `@local-save-node-admin ...`
- `@local-save-note ...`

If your codebase does not use these, you can ignore them. If you need equivalent behavior, implement your own command handlers and return/editor flows that match your local workflow.
