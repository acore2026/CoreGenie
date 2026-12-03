// Runs inside the tool's opaque-origin iframe.
(() => {
  const pending = new Map();
  const files = new Map();
  const id = () =>
    Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) =>
      n.toString(16).padStart(8, "0")
    ).join("");
  const error = (message, code) => Object.assign(new Error(message), { code });
  window.addEventListener("message", ({ source, data }) => {
    if (source !== parent || data?.kind !== "tool-result") return;
    const call = pending.get(data.id);
    if (!call) return;
    pending.delete(data.id);
    if (data.error)
      return call.reject(
        Object.assign(new Error(data.error), {
          code: data.code || "FAILED",
          field: data.field,
        })
      );
    try {
      for (const [key, base64] of Object.entries(data.files || {}))
        files.set(
          key,
          new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))])
        );
      call.resolve(data.result);
    } catch (err) {
      call.reject(err);
    }
  });
  function collect(value, ids) {
    if (!value || typeof value !== "object") return;
    if (files.has(value.id)) ids.add(value.id);
    for (const item of Object.values(value)) collect(item, ids);
  }
  window.toolSDK = {
    locale: document.documentElement.lang,
    start(operation, input) {
      const run = id();
      const listeners = new Set();
      const result = new Promise((resolve, reject) => {
        pending.set(run, { resolve, reject });
      });
      (async () => {
        const ids = new Set();
        collect(input, ids);
        const uploads = {};
        let size = 0;
        for (const key of ids) {
          const blob = files.get(key);
          size += blob.size;
          if (size > 12 * 1024 * 1024)
            throw error("Input files exceed 12 MiB", "INVALID_INPUT");
          uploads[key] = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(reader.error);
            reader.onload = () => resolve(reader.result.split(",")[1]);
            reader.readAsDataURL(blob);
          });
        }
        if (!pending.has(run)) return;
        for (const listener of listeners)
          listener({
            message:
              document.documentElement.lang === "en" ? "Running" : "运行中",
          });
        parent.postMessage(
          { kind: "tool-invoke", id: run, operation, input, files: uploads },
          "*"
        );
      })().catch((err) => {
        pending.get(run)?.reject(err);
        pending.delete(run);
      });
      return {
        id: run,
        result,
        onProgress(fn) {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
        cancel() {
          pending.get(run)?.reject(error("Cancelled", "CANCELLED"));
          pending.delete(run);
          parent.postMessage({ kind: "tool-cancel", id: run }, "*");
        },
      };
    },
    pickFiles({ accept = [], multiple = false } = {}) {
      return new Promise((resolve) => {
        const picker = document.createElement("input");
        picker.type = "file";
        picker.accept = accept.join(",");
        picker.multiple = multiple;
        picker.oncancel = () => resolve([]);
        picker.onchange = () =>
          resolve(
            Array.from(picker.files, (file) => {
              const key = id();
              files.set(key, file);
              return {
                id: key,
                name: file.name,
                mediaType: file.type || "application/octet-stream",
                size: file.size,
              };
            })
          );
        picker.click();
      });
    },
    async saveFile(ref) {
      const blob = files.get(ref.id);
      if (!blob) throw error("Unknown file", "INVALID_INPUT");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = ref.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    },
  };
})();
