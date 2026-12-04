import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from "react";
import { getUnreadQuoteRequestsApi } from "../actionsAPI/quotes.api";
import { useAuth } from "../hooks/useAuth";
import { logger } from "../services/logger";

const NotificationContext = createContext(null);

export const NotificationProvider = ({ children }) => {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState([]);
  const refreshRef = useRef(async () => {});
  const refreshNotifications = useCallback(() => refreshRef.current(), []);

  useEffect(() => {
    let active = true;
    let pending = null;
    setNotifications([]);
    if (user?.role?.name === "ADMIN" || user?.role?.name === "VENTAS") {
      const fetchNotifs = () => {
        if (pending) return pending;
        pending = getUnreadQuoteRequestsApi()
          .then((res) => { if (active) setNotifications(res || []); })
          .catch((e) => { if (active) logger.error("Error fetching notifications", e); })
          .finally(() => { pending = null; });
        return pending;
      };
      refreshRef.current = fetchNotifs;
      
      fetchNotifs();
      const interval = setInterval(() => {
        if (document.visibilityState === "visible") fetchNotifs();
      }, 30000);

      const handleFocus = () => {
        if (document.visibilityState === "visible") {
          fetchNotifs();
        }
      };

      document.addEventListener("visibilitychange", handleFocus);
      window.addEventListener("focus", handleFocus);

      return () => {
        active = false;
        refreshRef.current = async () => {};
        clearInterval(interval);
        document.removeEventListener("visibilitychange", handleFocus);
        window.removeEventListener("focus", handleFocus);
      };
    }
  }, [user?.id, user?.role?.name]);

  return (
    <NotificationContext.Provider value={{ notifications, setNotifications, refreshNotifications }}>
      {children}
    </NotificationContext.Provider>
  );
};

export const useNotifications = () => {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error("useNotifications must be used within a NotificationProvider");
  }
  return context;
};
