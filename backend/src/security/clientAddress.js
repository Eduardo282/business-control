import { isIP } from "node:net";

export function normalizeClientAddress(address) {
  if (typeof address !== "string") return "unknown";
  const raw = address.split("%", 1)[0];
  const version = isIP(raw);
  if (version === 4) return raw;
  if (version !== 6) return "unknown";

  // WHATWG URL validates/canonicalizes IPv6; expand its canonical form to group /64s.
  const canonical = new URL(`http://[${raw}]/`).hostname.slice(1, -1);
  const [head, tail] = canonical.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const parts = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  const words = parts.map((part) => Number.parseInt(part, 16));
  if (words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff) {
    return [words[6] >> 8, words[6] & 255, words[7] >> 8, words[7] & 255].join(".");
  }
  return `${words.slice(0, 4).map((word) => word.toString(16)).join(":")}::/64`;
}

export function parseTrustedProxyCidrs(value = "") {
  if (typeof value !== "string") throw new Error("TRUSTED_PROXY_CIDRS must contain explicit IP addresses or CIDRs.");
  const entries = value.split(",").map((entry) => entry.trim()).filter(Boolean);
  for (const entry of entries) {
    const [address, mask, extra] = entry.split("/");
    const version = isIP(address);
    const mapped = version === 6 && isIP(normalizeClientAddress(address)) === 4;
    if (!version || extra !== undefined || (mask !== undefined &&
      (!/^\d+$/.test(mask) || Number(mask) < (mapped ? 97 : 1) || Number(mask) > (version === 4 ? 32 : 128)))) {
      throw new Error("TRUSTED_PROXY_CIDRS must contain explicit, non-global IP addresses or CIDRs; booleans and hop counts are not allowed.");
    }
  }
  return entries;
}
