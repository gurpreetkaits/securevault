import { STORAGE_KEYS } from '../utils/constants.js';

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function generateKey() {
  const key = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  const jwk = await crypto.subtle.exportKey('jwk', key);
  await chrome.storage.local.set({ [STORAGE_KEYS.ENCRYPTION_KEY]: jwk });
  return key;
}

export async function loadKey() {
  const result = await chrome.storage.local.get(STORAGE_KEYS.ENCRYPTION_KEY);
  const jwk = result[STORAGE_KEYS.ENCRYPTION_KEY];
  if (!jwk) return null;
  return crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encrypt(key, plaintext) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );
  return {
    iv: toBase64(iv),
    ciphertext: toBase64(ciphertext),
  };
}

export async function decrypt(key, { iv, ciphertext }) {
  const ivBuf = new Uint8Array(fromBase64(iv));
  const ctBuf = fromBase64(ciphertext);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: ivBuf },
    key,
    ctBuf
  );
  return new TextDecoder().decode(decrypted);
}
