import { afterEach, expect, it, vi } from "vitest";
import { authEndpoint, getApiOrigin, getGraphqlBaseUrl } from "./apiLocation";

afterEach(() => vi.unstubAllEnvs());
it("uses the browser origin for same-origin production routes", () => {
  vi.stubEnv("VITE_API_URL", "/graphql");
  expect(getGraphqlBaseUrl()).toBe("/graphql");
  expect(getApiOrigin()).toBe(window.location.origin);
  expect(authEndpoint("/auth/session", "portal")).toBe(`${window.location.origin}/auth/session?kind=portal`);
});
it("uses the backend origin for absolute development routes", () => {
  vi.stubEnv("VITE_API_URL", "http://localhost:4000/graphql");
  expect(getApiOrigin()).toBe("http://localhost:4000");
  expect(authEndpoint("/auth/csrf", "admin")).toBe("http://localhost:4000/auth/csrf?kind=admin");
});
