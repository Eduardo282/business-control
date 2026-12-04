import { gql } from "../utils/graphqlClient";
import { adminAxiosClient } from "./adminAxiosClient";
import { beginSessionChange, finishSessionChange, hydrateSession } from "../services/session";
import { staleSessionError } from "../services/authTransport";
import { withSessionCookieLock } from "../services/sessionCookieLock";

// Kept only for this page load; never used as a login/session token.
let masterGrant = null;
let grantRequestVersion = 0;
let expiryTimer;
const grantListeners = new Set();

function notifyMasterGrant() {
  clearTimeout(expiryTimer);
  if (getMasterGrant()) {
    expiryTimer = setTimeout(clearMasterGrant, masterGrant.expiresAt - Date.now());
  }
  grantListeners.forEach((listener) => listener());
}

export function subscribeMasterGrant(listener) {
  grantListeners.add(listener);
  return () => grantListeners.delete(listener);
}

export function clearMasterGrant() {
  grantRequestVersion += 1;
  masterGrant = null;
  notifyMasterGrant();
}

export function getMasterGrant() {
  if (!masterGrant || typeof masterGrant.token !== "string" || !masterGrant.token ||
      !Number.isFinite(masterGrant.expiresAt) || masterGrant.expiresAt <= Date.now()) {
    return null;
  }
  return masterGrant.token;
}

export async function createMasterGrantApi(password) {
  const requestVersion = ++grantRequestVersion;
  try {
    const data = await gql(`
      mutation CreateMasterGrant($password: String!) {
        createMasterGrant(password: $password) { token expiresAt }
      }
    `, { password }, adminAxiosClient);
    if (requestVersion !== grantRequestVersion) return false;
    masterGrant = data?.createMasterGrant;
    notifyMasterGrant();
    return Boolean(getMasterGrant());
  } catch (error) {
    if (requestVersion === grantRequestVersion) clearMasterGrant();
    throw error;
  }
}

export async function loginApi(email, password) {
  const query = `
    mutation Login($input: LoginInput!) {
      login(input: $input) {
        csrf_token
        expires_at
        session_id
        user { id full_name email role { id name } }
      }
    }
  `;

  return withSessionCookieLock("admin", async (cookieOperation) => {
    const snapshot = beginSessionChange("admin");
    try {
      const data = await gql(query, { input: { email, password } }, adminAxiosClient, { cookieOperation });
      if (!hydrateSession("admin", { user: data.login.user, csrfToken: data.login.csrf_token,
        expiresAt: data.login.expires_at, sessionId: data.login.session_id }, snapshot)) throw staleSessionError();
      return data.login;
    } finally { finishSessionChange(snapshot); }
  });
}

export async function meApi() {
  const query = `
  query { me { id full_name email role { id name } } }
  `;
  const data = await gql(query, {}, adminAxiosClient);
  return data.me;
}

export async function verifyMasterPasswordApi(password) {
  const query = `
    mutation VerifyMasterPassword($password: String!) {
      verifyMasterPassword(password: $password)
    }
  `;
  const data = await gql(query, { password }, adminAxiosClient);
  return data.verifyMasterPassword;
}

export async function registerUserApi(
  full_name,
  email,
  telefono,
  password,
  role_name,
) {
  const query = `
    mutation RegisterUser($input: RegisterUserInput!, $masterGrant: String) {
      registerUser(input: $input, masterGrant: $masterGrant) {
        id full_name email role { id name }
      }
    }
  `;

  const data = await gql(query, {
    input: { full_name, email, telefono, password, role_name },
    masterGrant: getMasterGrant(),
  }, adminAxiosClient);
  return data.registerUser;
}
