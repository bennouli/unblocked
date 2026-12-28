/**
 * What the database keeps of a value that it has to recognise and must not tell: its HMAC-SHA-256 under the server's
 * secret, in hex. Without a key, anyone could find a six-digit code or a network address by hashing all there are.
 * `use` keeps the uses apart: a hash made for one is not valid for another.
 */
export async function keyedHash(
  secret: string,
  use: "sign-in-code" | "network-address",
  value: string
) {
  const bytes = new TextEncoder()
  const key = await crypto.subtle.importKey(
    "raw",
    bytes.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  )
  const hash = await crypto.subtle.sign(
    "HMAC",
    key,
    bytes.encode(`${use}:${value}`)
  )
  return hex(hash)
}

export const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("")
