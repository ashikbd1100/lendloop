// Both directions sign `${timestamp}.${body}` with HMAC-SHA256.
// The timestamp is inside the signature, so an old request cannot be replayed later.
const MAX_AGE_SECONDS = 300;
const encoder = new TextEncoder();

const importKey = (secret: string, use: "sign" | "verify") =>
  crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [use]);

export async function signedHeaders(secret: string, body: string, now = Date.now()) {
  const timestamp = String(Math.floor(now / 1000));
  const mac = await crypto.subtle.sign("HMAC", await importKey(secret, "sign"), encoder.encode(`${timestamp}.${body}`));
  const signature = Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
  return {
    "content-type": "application/json",
    "x-lendloop-timestamp": timestamp,
    "x-lendloop-signature": signature,
  };
}

export async function isSigned(secret: string, headers: Headers, body: string, now = Date.now()) {
  const timestamp = headers.get("x-lendloop-timestamp") ?? "";
  const signature = headers.get("x-lendloop-signature") ?? "";
  if (!/^\d+$/.test(timestamp) || !/^[0-9a-f]{64}$/.test(signature)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > MAX_AGE_SECONDS) return false;
  const bytes = Uint8Array.from(signature.match(/../g)!, (h) => parseInt(h, 16));
  // subtle.verify compares in constant time.
  return crypto.subtle.verify("HMAC", await importKey(secret, "verify"), bytes, encoder.encode(`${timestamp}.${body}`));
}
