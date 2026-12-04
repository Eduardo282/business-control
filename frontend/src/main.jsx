import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import App from "./App.jsx";
import "./styles/index.css";
import { AuthProvider } from "./context/AuthContext.jsx";
import { initializeTheme } from "./context/theme.js";
import { removeLegacySessionTokens } from "./services/session";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { bindSessionQueryClient } from "./services/sessionQueryCache";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => failureCount < 1 && ![
        "UNAUTHENTICATED", "SESSION_CHANGED", "CSRF_FAILURE", "CSRF_INVALID", "RATE_LIMITED", "COOKIE_COORDINATION_UNAVAILABLE",
        "QUERY_COST_LIMIT", "QUERY_INPUT_LIMIT", "QUERY_RESULT_LIMIT",
      ].includes(error?.code),
      staleTime: 5 * 60 * 1000, //5 minutes
    },
  },
});
bindSessionQueryClient(queryClient);

// Apply the validated route-specific preference before React mounts to avoid
// a light/dark first-paint flash.
initializeTheme();
 
removeLegacySessionTokens();

import { HelmetProvider } from "react-helmet-async";
import { NotificationProvider } from "./context/NotificationContext.jsx";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <NotificationProvider>
            <App />
          </NotificationProvider>
        </AuthProvider>
      </QueryClientProvider>
    </HelmetProvider>
  </React.StrictMode>,
);
