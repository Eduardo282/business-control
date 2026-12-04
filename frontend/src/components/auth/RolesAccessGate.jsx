import { useEffect, useState, useSyncExternalStore } from "react";
import { useLocation, Navigate } from "react-router-dom";
import { getMasterGrant, subscribeMasterGrant } from "../../actionsAPI/auth.api";

export default function RolesAccessGate({ children }) {
  const location = useLocation();
  const stateKey = location.state?.roles_access_key;
  const [sessionKey] = useState(() => sessionStorage.getItem("roles_access_key"));
  const grant = useSyncExternalStore(subscribeMasterGrant, getMasterGrant);

  useEffect(() => {
    // Consumir el token asegurando que es un acceso único válido
    if (stateKey && sessionKey && stateKey === sessionKey) {
      sessionStorage.removeItem("roles_access_key");
    }
  }, [stateKey, sessionKey]);

  // Si no existe la llave o no coinciden, es acceso no autorizado (ej. directo por URL)
  if (!grant || !stateKey || !sessionKey || stateKey !== sessionKey) {
    return <Navigate to="/register" replace />;
  }

  return children;
}
