import { vi } from "vitest";

export function installWebLocksMock() {
  const queues = new Map();
  const request = vi.fn((name, options, callback) => {
    const previous = queues.get(name) || Promise.resolve();
    const result = previous.catch(() => {}).then(() => callback({ name, mode: options.mode }));
    const tail = result.catch(() => {});
    queues.set(name, tail);
    return result.finally(() => { if (queues.get(name) === tail) queues.delete(name); });
  });
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
  return request;
}
