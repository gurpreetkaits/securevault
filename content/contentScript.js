(() => {
  const MSG = {
    GET_CREDENTIALS_FOR_DOMAIN: 'GET_CREDENTIALS_FOR_DOMAIN',
    AUTOFILL_CREDENTIAL: 'AUTOFILL_CREDENTIAL',
    SMART_SAVE: 'SMART_SAVE',
    DECRYPT_FIELD: 'DECRYPT_FIELD',
  };

  let injectedFields = new WeakSet();
  let autofilledFields = new WeakSet();
  let interceptedContainers = new WeakSet();
  let pendingCaptures = new Map(); // track fields being watched for submit

  function getDomain() {
    return location.hostname.replace(/^www\./, '');
  }

  // ─── Form Detection ───

  function findLoginForms() {
    const passwordFields = document.querySelectorAll(
      'input[type="password"]:not([aria-hidden="true"])'
    );
    const results = [];

    for (const pwField of passwordFields) {
      if (!isVisible(pwField)) continue;
      if (injectedFields.has(pwField)) continue;

      const container =
        pwField.closest('form') || findFormContainer(pwField);
      if (!container) continue;

      const usernameField = findUsernameField(container, pwField);
      results.push({ container, usernameField, passwordField: pwField });
    }
    return results;
  }

  function findFormContainer(passwordField) {
    let el = passwordField.parentElement;
    for (let i = 0; i < 10 && el && el !== document.body; i++) {
      const inputs = el.querySelectorAll('input');
      if (inputs.length >= 2) return el;
      el = el.parentElement;
    }
    return passwordField.parentElement;
  }

  function findUsernameField(container, passwordField) {
    const selectors = [
      'input[type="email"]',
      'input[autocomplete="username"]',
      'input[autocomplete="email"]',
      'input[type="text"][name*="user" i]',
      'input[type="text"][name*="email" i]',
      'input[type="text"][name*="login" i]',
      'input[type="text"][name*="account" i]',
      'input[type="text"][id*="user" i]',
      'input[type="text"][id*="email" i]',
      'input[type="text"][id*="login" i]',
      'input[type="text"][placeholder*="email" i]',
      'input[type="text"][placeholder*="user" i]',
      'input[type="text"]',
      'input:not([type])', // inputs without type default to text
    ];

    for (const sel of selectors) {
      const fields = container.querySelectorAll(sel);
      for (const f of fields) {
        if (f !== passwordField && f.type !== 'password' && isVisible(f)) return f;
      }
    }
    return null;
  }

  function isVisible(el) {
    if (!el) return false;
    const style = getComputedStyle(el);
    return (
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      style.opacity !== '0' &&
      el.offsetWidth > 0
    );
  }

  // ─── Field Value Setting (React/Angular/Vue compatible) ───

  function setFieldValue(field, value) {
    const nativeSet = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    ).set;
    nativeSet.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    // Also dispatch for React 16+ synthetic events
    field.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  // ─── Auto-Fill on Page Load ───

  async function tryAutoFill(usernameField, passwordField) {
    // Don't re-fill fields we already filled
    if (autofilledFields.has(passwordField)) return;
    // Don't fill if user already typed something
    if (passwordField.value) return;

    const domain = getDomain();
    let response;
    try {
      response = await chrome.runtime.sendMessage({
        type: MSG.GET_CREDENTIALS_FOR_DOMAIN,
        domain,
      });
    } catch {
      return;
    }

    const credentials = response?.credentials || [];
    if (credentials.length === 0) return;

    // Use the most recently updated credential
    const sorted = [...credentials].sort((a, b) => b.updatedAt - a.updatedAt);
    const bestMatch = sorted[0];

    let decrypted;
    try {
      decrypted = await chrome.runtime.sendMessage({
        type: MSG.AUTOFILL_CREDENTIAL,
        credentialId: bestMatch.id,
      });
    } catch {
      return;
    }

    if (!decrypted?.password) return;

    // Fill username if we have a field for it and a value
    if (usernameField && decrypted.username && !usernameField.value) {
      setFieldValue(usernameField, decrypted.username);
      autofilledFields.add(usernameField);
    }

    // Fill password
    setFieldValue(passwordField, decrypted.password);
    autofilledFields.add(passwordField);

    showToast('Filled by SecureVault');
  }

  // ─── Auto-Save on Form Submit ───

  function watchForSubmit(container, usernameField, passwordField) {
    if (interceptedContainers.has(container)) return;
    interceptedContainers.add(container);

    const captureAndSave = () => {
      const username = usernameField?.value || '';
      const password = passwordField?.value || '';
      if (!password || password.length < 1) return;

      // Don't save if we just auto-filled this exact session and user didn't change anything
      if (autofilledFields.has(passwordField) && autofilledFields.has(usernameField)) {
        return;
      }

      autoSave(username, password);
    };

    // 1. Intercept <form> submit event
    const form = passwordField.closest('form');
    if (form) {
      form.addEventListener('submit', () => captureAndSave(), true);
    }

    // 2. Intercept Enter key on password field
    passwordField.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        // Small delay to let form validation happen first
        setTimeout(captureAndSave, 50);
      }
    });

    // 3. Intercept click on any button that looks like a submit/login button
    const buttons = container.querySelectorAll(
      'button, input[type="submit"], [role="button"]'
    );
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        setTimeout(captureAndSave, 150);
      });
    });

    // 4. Also watch for navigation (covers cases where JS submits without events)
    let lastPassword = '';
    passwordField.addEventListener('input', () => {
      lastPassword = passwordField.value;
    });

    // Store reference so we can capture on beforeunload
    pendingCaptures.set(container, { usernameField, passwordField });
  }

  async function autoSave(username, password) {
    if (!password) return;

    const domain = getDomain();

    try {
      const result = await chrome.runtime.sendMessage({
        type: MSG.SMART_SAVE,
        data: {
          site: domain,
          siteUrl: location.href,
          label: '',
          username,
          password,
          notes: null,
        },
      });

      if (result?.action === 'added') {
        showToast('Password saved by SecureVault');
      } else if (result?.action === 'updated') {
        showToast('Password updated by SecureVault');
      }
      // 'skipped' = already saved, show nothing
    } catch {}
  }

  // ─── Capture on page unload (for forms that navigate away) ───

  window.addEventListener('beforeunload', () => {
    for (const [, { usernameField, passwordField }] of pendingCaptures) {
      const username = usernameField?.value || '';
      const password = passwordField?.value || '';
      if (password && !autofilledFields.has(passwordField)) {
        // Fire and forget - can't await in beforeunload
        chrome.runtime.sendMessage({
          type: MSG.SMART_SAVE,
          data: {
            site: getDomain(),
            siteUrl: location.href,
            label: '',
            username,
            password,
            notes: null,
          },
        }).catch(() => {});
      }
    }
  });

  // ─── Toast Notification ───

  function showToast(message) {
    // Remove existing toast
    document.querySelectorAll('.sv-toast-host').forEach((el) => el.remove());

    const host = document.createElement('div');
    host.className = 'sv-toast-host';
    const shadow = host.attachShadow({ mode: 'closed' });

    shadow.innerHTML = `
      <style>
        .sv-toast {
          position: fixed;
          bottom: 20px;
          right: 20px;
          background: #1a1a2e;
          color: #e0e0e0;
          padding: 10px 18px;
          border-radius: 8px;
          font-size: 13px;
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
          box-shadow: 0 4px 16px rgba(0,0,0,0.4);
          border-left: 3px solid #4361ee;
          z-index: 2147483647;
          animation: svSlideIn 0.3s ease, svFadeOut 0.3s ease 2.7s forwards;
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .sv-toast svg { flex-shrink: 0; }
        @keyframes svSlideIn {
          from { opacity: 0; transform: translateY(10px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes svFadeOut {
          to { opacity: 0; transform: translateY(10px); }
        }
      </style>
      <div class="sv-toast">
        <svg width="16" height="16" viewBox="0 0 64 64" fill="none">
          <rect x="16" y="28" width="32" height="24" rx="3" stroke="#4361ee" stroke-width="3"/>
          <path d="M24 28V20a8 8 0 1 1 16 0v8" stroke="#4361ee" stroke-width="3" stroke-linecap="round"/>
          <circle cx="32" cy="40" r="3" fill="#4361ee"/>
        </svg>
        ${escapeHtml(message)}
      </div>
    `;

    document.body.appendChild(host);
    setTimeout(() => host.remove(), 3200);
  }

  // ─── Autofill Icon (for manual trigger / multi-account picker) ───

  function createAutofillIcon(field) {
    const icon = document.createElement('div');
    icon.className = 'sv-autofill-icon';
    icon.innerHTML = `<svg width="18" height="18" viewBox="0 0 64 64" fill="none">
      <rect x="16" y="28" width="32" height="24" rx="3" stroke="#4361ee" stroke-width="3"/>
      <path d="M24 28V20a8 8 0 1 1 16 0v8" stroke="#4361ee" stroke-width="3" stroke-linecap="round"/>
      <circle cx="32" cy="40" r="3" fill="#4361ee"/>
    </svg>`;
    icon.title = 'SecureVault - Click to pick account';

    icon.style.position = 'absolute';
    icon.style.zIndex = '2147483647';
    positionIcon(icon, field);

    icon.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      showAccountPicker(field);
    });

    document.body.appendChild(icon);
    return icon;
  }

  function positionIcon(icon, field) {
    const rect = field.getBoundingClientRect();
    icon.style.top = `${window.scrollY + rect.top + (rect.height - 22) / 2}px`;
    icon.style.left = `${window.scrollX + rect.right - 26}px`;
  }

  async function showAccountPicker(field) {
    removeExistingPicker();

    const domain = getDomain();
    let response;
    try {
      response = await chrome.runtime.sendMessage({
        type: MSG.GET_CREDENTIALS_FOR_DOMAIN,
        domain,
      });
    } catch {
      return;
    }

    const credentials = response?.credentials || [];
    if (credentials.length === 0) {
      showToast('No saved passwords for this site');
      return;
    }

    const shadow = createPickerShadow();
    const picker = shadow.querySelector('.sv-picker');

    for (const cred of credentials) {
      let username = '••••••••';
      try {
        const res = await chrome.runtime.sendMessage({
          type: MSG.DECRYPT_FIELD,
          credentialId: cred.id,
          field: 'username',
        });
        if (res.value) username = res.value;
      } catch {}

      const item = document.createElement('div');
      item.className = 'sv-picker-item';
      item.innerHTML = `
        <div class="sv-picker-site">${escapeHtml(cred.site)}${cred.label ? ` <span class="sv-picker-label">${escapeHtml(cred.label)}</span>` : ''}</div>
        <div class="sv-picker-user">${escapeHtml(username)}</div>
      `;
      item.addEventListener('click', () => manualFill(cred.id, field));
      picker.appendChild(item);
    }

    const rect = field.getBoundingClientRect();
    const host = shadow.host;
    host.style.position = 'absolute';
    host.style.zIndex = '2147483647';
    host.style.top = `${window.scrollY + rect.bottom + 4}px`;
    host.style.left = `${window.scrollX + rect.left}px`;

    document.body.appendChild(host);
    setTimeout(() => {
      document.addEventListener('click', removeExistingPicker, { once: true });
    }, 0);
  }

  function createPickerShadow() {
    const host = document.createElement('div');
    host.className = 'sv-picker-host';
    const shadow = host.attachShadow({ mode: 'closed' });

    shadow.innerHTML = `
      <style>
        .sv-picker {
          background: #1e1e2e;
          border: 1px solid #3a3a5a;
          border-radius: 8px;
          box-shadow: 0 8px 24px rgba(0,0,0,0.4);
          min-width: 240px;
          max-width: 320px;
          overflow: hidden;
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        }
        .sv-picker-item {
          padding: 10px 14px;
          cursor: pointer;
          border-bottom: 1px solid #2a2a4a;
        }
        .sv-picker-item:last-child { border-bottom: none; }
        .sv-picker-item:hover { background: #252540; }
        .sv-picker-site {
          font-size: 13px;
          color: #fff;
          font-weight: 500;
        }
        .sv-picker-label {
          font-size: 11px;
          color: #4361ee;
          background: rgba(67,97,238,0.15);
          padding: 1px 6px;
          border-radius: 8px;
          margin-left: 4px;
        }
        .sv-picker-user {
          font-size: 12px;
          color: #888;
          margin-top: 2px;
        }
      </style>
      <div class="sv-picker"></div>
    `;
    return shadow;
  }

  function removeExistingPicker() {
    document.querySelectorAll('.sv-picker-host').forEach((el) => el.remove());
  }

  async function manualFill(credentialId, triggerField) {
    removeExistingPicker();

    let response;
    try {
      response = await chrome.runtime.sendMessage({
        type: MSG.AUTOFILL_CREDENTIAL,
        credentialId,
      });
    } catch {
      return;
    }

    if (!response?.password) return;

    const container =
      triggerField.closest('form') || findFormContainer(triggerField);
    if (!container) return;

    const pwField = container.querySelector('input[type="password"]');
    const userField = findUsernameField(container, pwField);

    if (userField && response.username) {
      setFieldValue(userField, response.username);
      autofilledFields.add(userField);
    }
    if (pwField) {
      setFieldValue(pwField, response.password);
      autofilledFields.add(pwField);
    }
  }

  // ─── Main Scan & Inject Loop ───

  function scanAndInject() {
    const forms = findLoginForms();
    for (const { container, usernameField, passwordField } of forms) {
      injectedFields.add(passwordField);

      // Attach autofill icon (manual picker for multi-account)
      createAutofillIcon(passwordField);

      // Watch for form submission to auto-save
      watchForSubmit(container, usernameField, passwordField);

      // Auto-fill immediately if we have saved credentials
      tryAutoFill(usernameField, passwordField);
    }
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  // ─── Clipboard clear handler ───
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'CLEAR_CLIPBOARD') {
      navigator.clipboard.writeText('').catch(() => {});
    }
  });

  // ─── Initialize ───

  // Initial scan
  if (document.body) {
    scanAndInject();
  } else {
    document.addEventListener('DOMContentLoaded', scanAndInject);
  }

  // MutationObserver for SPAs and dynamically loaded forms
  const observer = new MutationObserver((mutations) => {
    // Only re-scan if new nodes were actually added (not just attribute changes)
    let hasNewNodes = false;
    for (const m of mutations) {
      if (m.addedNodes.length > 0) {
        hasNewNodes = true;
        break;
      }
    }
    if (hasNewNodes) {
      scanAndInject();
    }
  });

  const startObserver = () => {
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }
  };

  if (document.body) {
    startObserver();
  } else {
    document.addEventListener('DOMContentLoaded', startObserver);
  }
})();
