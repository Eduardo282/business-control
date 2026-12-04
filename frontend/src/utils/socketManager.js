import { io } from "socket.io-client";
import { getApiOrigin } from "../services/apiLocation";
import { isCurrentSession } from "../services/session";

const instances = new Map();

export function getSocket(kind, snapshot) {
  if (!["admin", "portal"].includes(kind) || snapshot?.kind !== kind || !snapshot.sessionId || !isCurrentSession(snapshot)) return null;
  const key = `${kind}:${snapshot.generation}:${snapshot.sessionId}`;
  if (!instances.has(key)) {
    const socket = io(getApiOrigin(), {
      auth: { kind },
      withCredentials: true,
      autoConnect: false,
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
    });
    instances.set(key, { kind, socket, snapshot });
    const revoked = () => {
      disconnectSocket(kind, snapshot);
      window.dispatchEvent(new CustomEvent("business-control:session-revoked", { detail: { kind, snapshot } }));
    };
    socket.on("session:revoked", revoked);
    socket.on("connect_error", (error) => {
      if (["UNAUTHENTICATED", "SESSION_REVOKED"].includes(error.data?.code)) revoked();
    });
    socket.connect();
  }
  return instances.get(key)?.socket || null;
}

export function disconnectSocket(kind, snapshot) {
  for (const [key, entry] of instances) {
    if (entry.kind !== kind || (snapshot && (snapshot.sessionId !== entry.snapshot.sessionId ||
      snapshot.generation !== entry.snapshot.generation))) continue;
    entry.socket.sessionRevoked = true;
    entry.socket.io?.reconnection(false);
    entry.socket.disconnect();
    entry.socket.removeAllListeners();
    instances.delete(key);
  }
}

export function createSocketSubscriptions(socket) {
  const subscriptions = [];
  return {
    on(event, handler) {
      socket.on(event, handler);
      subscriptions.push([event, handler]);
    },
    cleanup() {
      for (const [event, handler] of subscriptions) socket.off(event, handler);
      subscriptions.length = 0;
    },
  };
}
