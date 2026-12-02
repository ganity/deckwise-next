// Keep replies tied to the editor connection that initiated each request.
export function nativeTeachingBridge(handler, send, current) {
  const pending = new Map();
  let active = false;
  return {
    ready() { active = true; },
    isReady() { return active; },
    async receive(id, payload, owner) {
      if (!active || typeof id !== 'string' || !id || id.length > 200 || pending.has(id) || pending.size >= 32) return;
      const request = {}; pending.set(id, request);
      try {
        let response;
        try {
          let result = await handler(payload);
          if (result?.bytes instanceof Uint8Array) {
            const {bytes,...rest}=result;
            result={...rest,bytesBase64:Buffer.from(bytes).toString('base64')};
          }
          response = { result };
        }
        catch (error) { response = { error: error instanceof Error ? error.message : String(error) }; }
        if (active && current() === owner) send(id, response);
      } finally { if (pending.get(id) === request) pending.delete(id); }
    },
    close() { active = false; pending.clear(); },
  };
}
