import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { gql } from "../../utils/graphqlClient";
import { adminAxiosClient } from "../../actionsAPI/adminAxiosClient";
import { clearMasterGrant, createMasterGrantApi, getMasterGrant } from "../../actionsAPI/auth.api";
import { notificationService } from "../../services/notificationService";
import MasterPasswordGate from "./MasterPasswordGate";
import RolesAccessGate from "./RolesAccessGate";

vi.mock("../../utils/graphqlClient", () => ({ gql: vi.fn() }));
vi.mock("../../services/notificationService", () => ({
  notificationService: { passwordPrompt: vi.fn(), success: vi.fn(), error: vi.fn(), close: vi.fn() },
}));
vi.mock("../../pages/auth/Login", () => ({ default: () => <div>Login background</div> }));
vi.mock("../../pages/portal/PortalLogin", () => ({ default: () => <div>Portal background</div> }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  clearMasterGrant();
  sessionStorage.clear();
  notificationService.passwordPrompt.mockImplementation(() => new Promise(() => {}));
});
afterEach(() => {
  cleanup();
  clearMasterGrant();
  vi.useRealTimers();
});

async function authorize() {
  gql.mockResolvedValueOnce({ createMasterGrant: { token: "grant", expiresAt: Date.now() + 900000 } });
  await createMasterGrantApi("master-password");
}

async function mountGate(path = "/register", state) {
  let view;
  await act(async () => {
    view = render(
      <MemoryRouter initialEntries={[{ pathname: path, state }]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/register" element={<MasterPasswordGate><div>Registration form</div></MasterPasswordGate>} />
          <Route path="/roles" element={<RolesAccessGate><div>Role management</div></RolesAccessGate>} />
          <Route path="/login" element={<div>Login destination</div>} />
        </Routes>
      </MemoryRouter>,
    );
  });
  return view;
}

it("shows registration only after backend grant verification and relocks on expiry", async () => {
  await mountGate();
  expect(screen.queryByText("Registration form")).not.toBeInTheDocument();
  expect(notificationService.passwordPrompt).toHaveBeenCalledTimes(1);
  await act(authorize);
  expect(screen.getByText("Registration form")).toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(900000); });
  expect(screen.queryByText("Registration form")).not.toBeInTheDocument();
  expect(notificationService.passwordPrompt).toHaveBeenCalledTimes(2);
});

it("the master prompt acquires the grant without using the old boolean verification", async () => {
  notificationService.passwordPrompt.mockResolvedValueOnce({ value: "master-password", isConfirmed: true });
  gql.mockResolvedValueOnce({ createMasterGrant: { token: "grant", expiresAt: Date.now() + 900000 } });
  await mountGate();
  expect(screen.getByText("Registration form")).toBeInTheDocument();
  expect(gql).toHaveBeenCalledWith(expect.stringContaining("mutation CreateMasterGrant"), { password: "master-password" }, adminAxiosClient);
});

it("denies wrong passwords and cancels to a safe local route", async () => {
  sessionStorage.setItem("last_route", "//untrusted.example");
  notificationService.passwordPrompt.mockResolvedValueOnce({ value: "wrong", isConfirmed: true });
  gql.mockResolvedValueOnce({ createMasterGrant: null });
  await mountGate();
  expect(notificationService.error).toHaveBeenCalled();
  expect(screen.getByText("Login destination")).toBeInTheDocument();
  expect(getMasterGrant()).toBeNull();
});

it("denies role access from a navigation key alone", async () => {
  sessionStorage.setItem("roles_access_key", "navigation-key");
  await mountGate("/roles", { roles_access_key: "navigation-key" });
  expect(screen.queryByText("Role management")).not.toBeInTheDocument();
  expect(notificationService.passwordPrompt).toHaveBeenCalled();
});

it("consumes the role navigation key once, retains access during grant refresh, and relocks at expiry", async () => {
  await authorize();
  sessionStorage.setItem("roles_access_key", "navigation-key");
  await mountGate("/roles", { roles_access_key: "navigation-key" });
  expect(screen.getByText("Role management")).toBeInTheDocument();
  expect(sessionStorage.getItem("roles_access_key")).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  await act(authorize);
  expect(screen.getByText("Role management")).toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(900000); });
  expect(screen.queryByText("Role management")).not.toBeInTheDocument();
  expect(notificationService.passwordPrompt).toHaveBeenCalled();
});

it("does not reuse an in-flight grant response after access is reset", async () => {
  let resolveRequest;
  notificationService.passwordPrompt.mockResolvedValueOnce({ value: "master-password", isConfirmed: true });
  gql.mockReturnValueOnce(new Promise((resolve) => { resolveRequest = resolve; }));
  const view = await mountGate();
  view.unmount();
  clearMasterGrant();
  await act(async () => {
    resolveRequest({ createMasterGrant: { token: "stale", expiresAt: Date.now() + 900000 } });
  });
  expect(getMasterGrant()).toBeNull();
  expect(notificationService.success).not.toHaveBeenCalled();
});
