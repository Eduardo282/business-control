export function getGraphqlBaseUrl() {
  return import.meta.env.VITE_API_URL || "http://localhost:4000/graphql";
}

export function getApiOrigin() {
  return new URL(getGraphqlBaseUrl(), window.location.origin).origin;
}

export function authEndpoint(path, kind) {
  const url = new URL(path, getApiOrigin());
  url.searchParams.set("kind", kind);
  return url.href;
}
