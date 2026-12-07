import { getMudDataFlow } from "./socket-data-flow.js";

export function bindSocketSession({
  socket,
  moo,
  logger,
  poweredBy,
  shortenEnabled,
  logUser,
  logError
}) {
  const { mcp } = getMudDataFlow({ moo, socket });
  const writeAsync = data => new Promise(resolve => moo.write(data, "utf8", resolve));

  const onUpstreamEnd = () => {
    mcp.reset();
    logger.debug("moo connection sent end");
    if (socket.isActive) {
      logger.debug("socket is active, sending disconnect and marking inactive");
      socket.isActive = false;
      socket.emit("disconnected");
    } else {
      logger.debug("socket is no longer active");
    }
  };
  moo.on("end", onUpstreamEnd);
  moo.on("close", onUpstreamEnd);

  moo.on("error", function(err) {
    logger.error("moo error event occurred");
    logError(socket, err);
    if (socket.isActive) {
      socket.emit("error", err);
    }
  });

  socket.on("error", function(err) {
    logger.error("socket error event occurred");
    logError(socket, err);
  });

  socket.on("shorten-on", function() {
    if (!shortenEnabled) return;
    socket.shortenUrls = true;
  });

  socket.on("shorten-off", function() {
    socket.shortenUrls = false;
  });

  socket.on("disconnect", function(data) {
    mcp.reset();
    logUser(socket, "BYE");
    if (!socket.isActive) return;
    socket.isActive = false;
    if (data) {
      logger.debug("disconnected from client: " + data);
    }
    try {
      if (!moo.socketQuit) {
        moo.socketQuit = true;
        moo.write("@quit\r\n", "utf8", function() {});
      }
    } catch (error) {
      logError(socket, error);
    } finally {
      if (moo.destroySoon) moo.destroySoon();
      else moo.end?.();
    }
  });

  socket.on("mcp-save", (id, content, note, acknowledge) => {
    if (typeof note === "function") [note, acknowledge] = [null, note];
    if (typeof acknowledge !== "function") return;
    if (!socket.isActive) return acknowledge("unavailable");
    try {
      mcp.save(id, content, note, (result, nextTicket) =>
        acknowledge(socket.isActive ? result : "unconfirmed", nextTicket));
    } catch (error) {
      logError(socket, error);
      acknowledge("unavailable");
    }
  });

  socket.on("mcp-renew", (id, ticket, acknowledge) => {
    if (typeof acknowledge !== "function") return;
    if (!socket.isActive) return acknowledge("unavailable");
    mcp.renewEdit(id, ticket, result => acknowledge(socket.isActive ? result : "unavailable"));
  });

  socket.on("input", async function(command, reply) {
    if (!socket.isActive) return;
    if (command == null) {
      socket.emit("error", new Error("no input"));
      return;
    }
    logConnectCommand(socket, command, logUser);
    try {
      const quitting = /^@quit(\r\n)?$/.test(command);
      if (quitting) moo.socketQuit = true;
      const wireCommand = mcp.quoteInput(command, typeof reply === "function" ? reply : undefined);
      if (wireCommand === null) {
        if (typeof reply === "function") reply("Browser request unavailable.");
        return;
      }
      await writeAsync(wireCommand + "\r\n");
      if (!socket.isActive) return;
      if (quitting) {
        socket.isActive = false;
        moo.end();
        socket.emit("disconnected");
      } else {
        socket.emit("status", "sent " + command.length + " characters");
      }
      socket.emit("status", "command sent from " + poweredBy + " to moo at " + new Date().toString());
    } catch (exception) {
      logger.error("exception while writing to moo");
      logger.error(exception.stack);
      if (socket.isActive) {
        socket.emit("error", exception);
      }
    }
  });
}

function logConnectCommand(socket, command, logUser) {
  if (command.indexOf("connect ") === -1 && command.indexOf("co ") === -1) {
    return;
  }
  const charmatch = command.match(/(connect|co) (\w+) \w/);
  if (charmatch) {
    const charname = charmatch[charmatch.length - 1];
    logUser(socket, "USR", [charname]);
  }
}
