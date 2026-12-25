/**
 * A random name for a new job, shift or place.
 *
 * Not crypto.randomUUID: browsers have that only on https and localhost, so on any other address
 * adding something used to fail without a word. getRandomValues works everywhere.
 */
export const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
