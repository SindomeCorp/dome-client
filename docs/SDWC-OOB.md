# Dome Client MOO Protocols

## MCP Packages

Each package uses MCP 2.1 and offers version 1.0. Games can implement these
packages independently of each other and of Simple Edit. Send messages after
negotiation finishes and use the current connection's authentication key.

| Package | Message suffix | Arguments |
| --- | --- | --- |
| `dns-org-dome-client-context-profile` | `select` | `id`, a configured profile identifier matching `[A-Za-z][A-Za-z0-9_-]{0,63}` |
| `dns-org-dome-client-context-profile` | `reset` | None |
| `dns-org-dome-client-nowrap` | `start` | None |
| `dns-org-dome-client-nowrap` | `end` | None |

Context reset returns to the client's default profile. For nowrap, send
`start` immediately before the lines and `end` immediately after them, on
the same connection as the text. Use a single pair per block. Each message
above uses ordinary, single-line MCP framing.

### MCP Verb and Property Browser

`dns-org-dome-client-verb-prop-browser` 1.0 negotiates independently. Requests
`verbs`, `props`, `verb-overlay`, and `prop-overlay` take a `request` ID
and `object` reference. Overlay requests also take `member`. `reply` echoes
the request ID and carries a multiline `json` field using the legacy response
shape. Concatenate its chunks without adding newlines before parsing JSON.

## Connection Metadata Marker (`dome-client-user`)

This marker asks the client to send the MOO a host/IP metadata command. This will include the actual IP/host that the client is connected from, not the web client's IP (which is what would be sent to the MOO on connection).

This is IMPORTANT because you don't want people using your webclient that are newted/toaded/banned/etc. So you may want to integrate the result of these values into various checks to make sure that a webclient user isn't a banned user.

Marker flow:

1. MOO emits:

```text
#$# dome-client-user
```

2. Client responds:

```text
@dome-client-user <hostname-or-ip>
```

`<hostname-or-ip>` is:
- reverse-DNS hostname when available, or
- client IP fallback

MOO verb setup:

```moo
@verb <player parent>:@dome-client-user any any any rxd
@program <player parent>:@dome-client-user
```

Example verb body:

```moo
"Record dome-client supplied host/ip metadata for this session.";
set_task_perms(player);
host_or_ip = argstr;
if (!host_or_ip || host_or_ip == "")
  return player:notify("[dome-client] missing host/ip payload.");
endif

player.all_connect_places = {@player.all_connect_places, host_or_ip};
player:notify(tostr("[dome-client] connect host/ip registered: ", host_or_ip));
```

Trigger from connect/login flow:

```moo
notify(player, "#$# dome-client-user");
```

## Selecting a logged-in user's context-menu profile

After negotiation and connection identification, send `select` with the configured profile ID. Send `reset` to clear the current selection on a same-connection logout. The browser resets it on disconnect.
