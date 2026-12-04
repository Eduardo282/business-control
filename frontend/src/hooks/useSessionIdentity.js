import { useEffect, useState } from "react";
import { getSessionSnapshot, SESSION_CHANGED, SESSION_ENDED } from "../services/session";

export function useSessionIdentity(kind) {
  const [session, setSession] = useState(() => getSessionSnapshot(kind));
  useEffect(() => {
    const update = (event) => {
      if (event.detail.kind === kind) setSession(getSessionSnapshot(kind));
    };
    window.addEventListener(SESSION_CHANGED, update);
    window.addEventListener(SESSION_ENDED, update);
    setSession(getSessionSnapshot(kind));
    return () => {
      window.removeEventListener(SESSION_CHANGED, update);
      window.removeEventListener(SESSION_ENDED, update);
    };
  }, [kind]);
  return session;
}
