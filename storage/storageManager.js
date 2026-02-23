import { STORAGE_KEYS } from '../utils/constants.js';
import { loadKey, encrypt, decrypt } from '../crypto/crypto.js';

async function readAll() {
  const result = await chrome.storage.local.get(STORAGE_KEYS.CREDENTIALS);
  return result[STORAGE_KEYS.CREDENTIALS] || [];
}

async function writeAll(credentials) {
  await chrome.storage.local.set({ [STORAGE_KEYS.CREDENTIALS]: credentials });
}

export async function getAllCredentials() {
  return readAll();
}

export async function getCredentialsByDomain(domain) {
  const all = await readAll();
  const normalized = domain.replace(/^www\./, '').toLowerCase();
  return all.filter((c) => {
    const credDomain = c.site.replace(/^www\./, '').toLowerCase();
    return credDomain === normalized || normalized.endsWith('.' + credDomain) || credDomain.endsWith('.' + normalized);
  });
}

export async function addCredential({ site, siteUrl, label, username, password, notes }) {
  const key = await loadKey();
  if (!key) throw new Error('Encryption key not found');

  const encUsername = await encrypt(key, username);
  const encPassword = await encrypt(key, password);
  const encNotes = notes ? await encrypt(key, notes) : null;

  const credential = {
    id: crypto.randomUUID(),
    site,
    siteUrl: siteUrl || '',
    label: label || '',
    username: encUsername,
    password: encPassword,
    notes: encNotes,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  const all = await readAll();
  all.push(credential);
  await writeAll(all);
  return credential;
}

export async function updateCredential(id, updates) {
  const key = await loadKey();
  if (!key) throw new Error('Encryption key not found');

  const all = await readAll();
  const index = all.findIndex((c) => c.id === id);
  if (index === -1) throw new Error('Credential not found');

  const existing = all[index];

  if (updates.username !== undefined) {
    existing.username = await encrypt(key, updates.username);
  }
  if (updates.password !== undefined) {
    existing.password = await encrypt(key, updates.password);
  }
  if (updates.notes !== undefined) {
    existing.notes = updates.notes ? await encrypt(key, updates.notes) : null;
  }
  if (updates.site !== undefined) existing.site = updates.site;
  if (updates.siteUrl !== undefined) existing.siteUrl = updates.siteUrl;
  if (updates.label !== undefined) existing.label = updates.label;
  existing.updatedAt = Date.now();

  all[index] = existing;
  await writeAll(all);
  return existing;
}

export async function deleteCredential(id) {
  const all = await readAll();
  const filtered = all.filter((c) => c.id !== id);
  if (filtered.length === all.length) throw new Error('Credential not found');
  await writeAll(filtered);
}

export async function decryptField(credentialId, field) {
  const key = await loadKey();
  if (!key) throw new Error('Encryption key not found');

  const all = await readAll();
  const cred = all.find((c) => c.id === credentialId);
  if (!cred) throw new Error('Credential not found');

  const encrypted = cred[field];
  if (!encrypted) return null;

  return decrypt(key, encrypted);
}

export async function searchCredentials(query) {
  const all = await readAll();
  const q = query.toLowerCase();
  return all.filter(
    (c) =>
      c.site.toLowerCase().includes(q) ||
      c.label.toLowerCase().includes(q) ||
      (c.siteUrl && c.siteUrl.toLowerCase().includes(q))
  );
}

// Smart save: skip if identical, update if password changed, add if new
export async function smartSave({ site, siteUrl, label, username, password, notes }) {
  const key = await loadKey();
  if (!key) throw new Error('Encryption key not found');

  const domain = site.replace(/^www\./, '').toLowerCase();
  const all = await readAll();

  // Find existing credentials for this domain
  const domainCreds = all.filter((c) => {
    const d = c.site.replace(/^www\./, '').toLowerCase();
    return d === domain || domain.endsWith('.' + d) || d.endsWith('.' + domain);
  });

  // Check each one for matching username
  for (const cred of domainCreds) {
    let existingUsername;
    try {
      existingUsername = await decrypt(key, cred.username);
    } catch {
      continue;
    }

    if (existingUsername === username) {
      // Same username found - check if password is different
      let existingPassword;
      try {
        existingPassword = await decrypt(key, cred.password);
      } catch {
        continue;
      }

      if (existingPassword === password) {
        // Exact duplicate - skip
        return { action: 'skipped', credential: cred };
      }

      // Same username, different password - update
      const index = all.findIndex((c) => c.id === cred.id);
      all[index].password = await encrypt(key, password);
      all[index].siteUrl = siteUrl || all[index].siteUrl;
      all[index].updatedAt = Date.now();
      await writeAll(all);
      return { action: 'updated', credential: all[index] };
    }
  }

  // No match - add new credential
  const credential = await addCredential({ site, siteUrl, label, username, password, notes });
  return { action: 'added', credential };
}
