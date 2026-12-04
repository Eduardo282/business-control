import { sessions } from "./sessions.js";

export function matchesRevocation(session, scope) {
  return Object.entries(scope).every(([key, value]) => String(value) === String({
    sessionId: session.id, kind: session.kind,
    subjectId: session.user.userId || session.user.contactId,
    roleId: session.user.roleId, clientId: session.user.clientId,
  }[key]));
}

export function createSessionObserver(service = sessions, intervalMs = 2000, pollTimeoutMs = 3000) {
  const watchers = new Map();
  let timer, unsubscribe, running = false;
  const invalidate = (id) => {
    for (const watcher of [...(watchers.get(id) || [])]) {
      try { watcher.revoke(); } catch { /* One socket must not prevent other revocations. */ }
    }
  };
  const poll = async () => {
    if (running || !watchers.size) return;
    running = true;
    const ids = [...watchers.keys()];
    let deadline;
    try {
      const invalid = await Promise.race([service.store.invalidIds(ids), new Promise((_resolve, reject) => {
        deadline = setTimeout(() => reject(new Error("Session poll timeout")), pollTimeoutMs);
      })]);
      for (const id of invalid) invalidate(id);
    } catch {
      // Fail closed if durable access can no longer be checked.
      for (const id of ids) invalidate(id);
    } finally { clearTimeout(deadline); running = false; }
  };
  return {
    poll,
    watch(session, revoke) {
      if (!timer) {
        unsubscribe = service.store.subscribe((scope) => {
          for (const [id, entries] of [...watchers]) {
            if ([...entries].some((entry) => matchesRevocation(entry.session, scope))) invalidate(id);
          }
        });
        timer = setInterval(poll, intervalMs);
        timer.unref?.();
      }
      if (!watchers.has(session.id)) watchers.set(session.id, new Set());
      const watcher = { session, revoke };
      watchers.get(session.id).add(watcher);
      return () => {
        const entries = watchers.get(session.id);
        entries?.delete(watcher);
        if (!entries?.size) watchers.delete(session.id);
        if (!watchers.size) { clearInterval(timer); timer = null; unsubscribe?.(); }
      };
    },
  };
}
export const sessionObserver = createSessionObserver();
