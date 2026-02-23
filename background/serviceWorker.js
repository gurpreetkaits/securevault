import { generateKey, loadKey } from '../crypto/crypto.js';
import {
  getAllCredentials,
  getCredentialsByDomain,
  addCredential,
  updateCredential,
  deleteCredential,
  decryptField,
  searchCredentials,
  smartSave,
} from '../storage/storageManager.js';
import { MSG, STORAGE_KEYS, TIMEOUTS } from '../utils/constants.js';

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    const result = await chrome.storage.local.get(STORAGE_KEYS.ENCRYPTION_KEY);
    if (!result[STORAGE_KEYS.ENCRYPTION_KEY]) {
      await generateKey();
      await chrome.storage.local.set({ [STORAGE_KEYS.INITIALIZED]: true });
    }
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender).then(sendResponse).catch((err) => {
    sendResponse({ error: err.message });
  });
  return true;
});

async function handleMessage(message) {
  switch (message.type) {
    case MSG.GET_ALL_CREDENTIALS: {
      const credentials = message.query
        ? await searchCredentials(message.query)
        : await getAllCredentials();
      return { credentials };
    }

    case MSG.ADD_CREDENTIAL: {
      const credential = await addCredential(message.data);
      return { credential };
    }

    case MSG.UPDATE_CREDENTIAL: {
      const updated = await updateCredential(message.id, message.data);
      return { credential: updated };
    }

    case MSG.DELETE_CREDENTIAL: {
      await deleteCredential(message.id);
      return { success: true };
    }

    case MSG.DECRYPT_FIELD: {
      const value = await decryptField(message.credentialId, message.field);
      return { value };
    }

    case MSG.GET_CREDENTIALS_FOR_DOMAIN: {
      const credentials = await getCredentialsByDomain(message.domain);
      return { credentials };
    }

    case MSG.AUTOFILL_CREDENTIAL: {
      const username = await decryptField(message.credentialId, 'username');
      const password = await decryptField(message.credentialId, 'password');
      return { username, password };
    }

    case MSG.SAVE_CREDENTIAL_FROM_PAGE: {
      const credential = await addCredential(message.data);
      return { credential };
    }

    case MSG.SMART_SAVE: {
      const result = await smartSave(message.data);
      return result;
    }

    case MSG.CLIPBOARD_CLEAR: {
      chrome.alarms.create('clipboard_clear', {
        delayInMinutes: TIMEOUTS.CLIPBOARD_CLEAR_SEC / 60,
      });
      return { success: true };
    }

    default:
      return { error: 'Unknown message type' };
  }
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'clipboard_clear') {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) {
      chrome.tabs.sendMessage(tab.id, { type: 'CLEAR_CLIPBOARD' }).catch(() => {});
    }
  }
});
