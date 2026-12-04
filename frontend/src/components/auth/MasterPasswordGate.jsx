import { lazy, Suspense, useEffect, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { clearMasterGrant, createMasterGrantApi, getMasterGrant, subscribeMasterGrant } from "../../actionsAPI/auth.api";
import { notificationService } from "../../services/notificationService";

const Login = lazy(() => import("../../pages/auth/Login"));
const PortalLogin = lazy(() => import("../../pages/portal/PortalLogin"));

// Sanitizar la ruta local para prevenir vulnerabilidades de Open Redirect
function safelyGetLastRoute() {
  const route = sessionStorage.getItem("last_route");
  if (typeof route !== "string") return "/login";
  // Evitar rutas absolutas o protocol-relative (//malicious.com) que causan Open Redirect
  if (!route.startsWith("/") || route.startsWith("//") || route.startsWith("/\\")) {
    return "/login";
  }
  return route;
}

// Devuelve el componente de fondo según la última ruta que visitó el usuario
function BackgroundPage() {
  const lastRoute = safelyGetLastRoute();
  const BackgroundComponent =
    lastRoute === "/portal/login" ? PortalLogin : Login;

  return (
    <Suspense
      fallback={<div className="min-h-screen bg-surface-app dark:bg-dark-900" />}
    >
      <BackgroundComponent />
    </Suspense>
  );
}

export function resetMasterGranted() {
  clearMasterGrant();
}

export default function MasterPasswordGate({ children }) {
  const granted = Boolean(useSyncExternalStore(subscribeMasterGrant, getMasterGrant));
  const navigate = useNavigate();

  // ── Pedir contraseña si no se ha concedido acceso ─────────────────────
  useEffect(() => {
    if (granted) return;

    // isMounted evita efectos secundarios del doble-montaje de React.StrictMode
    let isMounted = true;

    const askPassword = async () => {
      const result = await notificationService.passwordPrompt({
        title: "🔒 Acceso Restringido",
        html: `
          <p class="swal-theme-copy swal-theme-copy--tight">
            Sección exclusiva para el administrador del sistema.
          </p>
          <p class="swal-theme-copy">
            Ingresar contraseña para continuar.
          </p>
        `,
        input: "password",
        inputPlaceholder: "Escribe tu contraseña...",
        inputAttributes: {
          autocomplete: "current-password",
        },
        confirmButtonText: "Ingresar",
        cancelButtonText: "Cancelar",
        showCancelButton: true,
        allowOutsideClick: false,
        allowEscapeKey: false,
        confirmButtonColor: "#162A42",
        cancelButtonColor: "#9ca3af",
        customClass: {
          popup: "swal-register-popup",
          input: "swal-register-input",
          htmlContainer: "swal-theme-copy",
        },
        inputValidator: (val) => {
          if (!val) return "Por favor ingresa la contraseña maestra.";
        },
      });

      // Si el componente ya se desmontó (p.ej. StrictMode cleanup), ignorar
      if (!isMounted) return;

      const { value, isDismissed } = result;

      if (isDismissed) {
        const back = safelyGetLastRoute();
        navigate(back, { replace: true });
        return;
      }

      try {
        const isCorrect = await createMasterGrantApi(value);
        if (!isMounted) return;
        if (isCorrect) {
          await notificationService.success(
            "Accesso garantizado",
            "Bienvenido, Tecno360.",
          );
          notificationService.close();
        } else {
          await notificationService.error(
            "Incorrect password",
            "You do not have permission to access this section.",
          );
          if (isMounted) {
            const back = safelyGetLastRoute();
            navigate(back, { replace: true });
          }
        }
      } catch (error) {
        if (!isMounted) return;
        await notificationService.error(
          "Connection error",
          error.message || "The password could not be verified.",
        );
        if (isMounted) {
          const back = safelyGetLastRoute();
          navigate(back, { replace: true });
        }
      }
    };

    askPassword();

    return () => {
      isMounted = false;
      notificationService.close();
    };
  }, [navigate, granted]);

  if (!granted) return <BackgroundPage />;

  return children;
}
