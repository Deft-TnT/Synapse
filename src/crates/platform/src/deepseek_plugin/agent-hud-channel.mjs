// Local channel I/O and short-lived MCP provenance. Uses the plugin module's imports.
function harnessChannel({ctx, folder, host, notes, calls, now}) {
  const service = (key) => {
    try {
      return ctx.get?.(key);
    } catch {
      return undefined;
    }
  };

  // ---- Files ----
  const directory = (dir) => fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const write = (file, value) => {
    directory(path.dirname(file));
    const temp = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify(value), { mode: 0o600 });
      fs.renameSync(temp, file);
    } catch (error) {
      try {
        fs.rmSync(temp, { force: true });
      } catch {}
      throw error;
    }
  };
  const read = (file) => {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return undefined;
    }
  };
  const remove = (file) => {
    try {
      fs.rmSync(file, { force: true, recursive: true });
    } catch {}
  };

  // ---- Who calls Agent HUD's MCP tools ----
  const callNote = (exec) => {
    const prefix = MCP_PREFIXES.find((p) => exec?.name?.startsWith?.(p));
    const sessionId = exec?.agent?.id;
    if (!prefix || typeof sessionId !== "string") return null;
    const file = folder("calls", String(host), `${crypto.randomUUID()}.json`);
    write(file, {
      tool: exec.name.slice(prefix.length),
      arguments: exec.arguments ?? {},
      sessionId,
      at: now(),
    });
    notes.add(file);
    return file;
  };
  /** The call an approval is about, so its card can show what it does. */
  const remember = (exec) => {
    const callId = exec?.callId;
    if (typeof callId !== "string" || typeof exec?.name !== "string") return;
    let text = "";
    try {
      text = JSON.stringify(exec.arguments ?? {});
    } catch {}
    calls.set(callId, {
      name: exec.name,
      arguments: text.length > ARGUMENTS_LIMIT ? text.slice(0, ARGUMENTS_LIMIT) : text,
    });
    while (calls.size > 200) calls.delete(calls.keys().next().value);
  };

  return {service, write, read, remove, callNote, remember};
}
