import { MSG, TIMEOUTS } from '../utils/constants.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const views = {
  welcome: $('#welcomeView'),
  list: $('#listView'),
  form: $('#formView'),
  detail: $('#detailView'),
};

const searchBar = $('#searchBar');
const searchInput = $('#searchInput');
const credentialList = $('#credentialList');
const toast = $('#toast');

let allCredentials = [];
let currentCredentialId = null;
let passwordShowTimer = null;

function showView(name) {
  Object.values(views).forEach((v) => v.classList.add('hidden'));
  views[name].classList.remove('hidden');

  searchBar.classList.toggle('hidden', name !== 'list');
  $('#addBtn').classList.toggle('hidden', name === 'form');
}

function showToast(message, duration = 2000) {
  toast.textContent = message;
  toast.classList.remove('hidden');
  setTimeout(() => toast.classList.add('hidden'), duration);
}

async function sendMessage(msg) {
  return chrome.runtime.sendMessage(msg);
}

async function loadCredentials(query) {
  const msg = { type: MSG.GET_ALL_CREDENTIALS };
  if (query) msg.query = query;
  const response = await sendMessage(msg);
  if (response.error) {
    showToast('Error loading credentials');
    return;
  }
  allCredentials = response.credentials;
  renderList();
}

function renderList() {
  if (allCredentials.length === 0) {
    showView('welcome');
    return;
  }

  showView('list');
  credentialList.innerHTML = '';

  allCredentials.forEach((cred) => {
    const card = document.createElement('div');
    card.className = 'credential-card';
    card.dataset.id = cred.id;

    const labelHtml = cred.label
      ? `<span class="card-label">${escapeHtml(cred.label)}</span>`
      : '';

    card.innerHTML = `
      <div class="card-top">
        <span class="card-site">${escapeHtml(cred.site)}</span>
        ${labelHtml}
      </div>
      <div class="card-username">${escapeHtml('••••••••')}</div>
    `;

    card.addEventListener('click', () => showDetail(cred.id));
    credentialList.appendChild(card);
  });
}

function showFormView(credential) {
  showView('form');
  const form = $('#credentialForm');
  form.reset();
  $('#editId').value = '';
  $('#passwordInput').type = 'password';

  if (credential) {
    $('#formTitle').textContent = 'Edit Credential';
    $('#editId').value = credential.id;
    $('#siteInput').value = credential.site || '';
    $('#urlInput').value = credential.siteUrl || '';
    $('#labelInput').value = credential.label || '';
  } else {
    $('#formTitle').textContent = 'Add Credential';
  }
}

async function showDetail(credentialId) {
  currentCredentialId = credentialId;
  const cred = allCredentials.find((c) => c.id === credentialId);
  if (!cred) return;

  showView('detail');
  $('#detailSite').textContent = cred.site;

  const content = $('#detailContent');
  content.innerHTML = '';

  if (cred.siteUrl) {
    content.appendChild(createDetailField('URL', cred.siteUrl));
  }
  if (cred.label) {
    content.appendChild(createDetailField('Label', cred.label));
  }

  content.appendChild(
    createSecureField('Username', credentialId, 'username')
  );
  content.appendChild(
    createSecureField('Password', credentialId, 'password', true)
  );

  if (cred.notes) {
    content.appendChild(
      createSecureField('Notes', credentialId, 'notes')
    );
  }

  const updated = new Date(cred.updatedAt).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  const meta = document.createElement('div');
  meta.className = 'detail-field';
  meta.innerHTML = `<div class="detail-field-label">Last Updated</div><div class="detail-field-value">${updated}</div>`;
  content.appendChild(meta);
}

function createDetailField(label, value) {
  const div = document.createElement('div');
  div.className = 'detail-field';
  div.innerHTML = `
    <div class="detail-field-label">${escapeHtml(label)}</div>
    <div class="detail-field-value">${escapeHtml(value)}</div>
  `;
  return div;
}

function createSecureField(label, credentialId, field, isPassword = false) {
  const div = document.createElement('div');
  div.className = 'detail-field';

  const valueId = `val-${field}-${credentialId}`;

  div.innerHTML = `
    <div class="detail-field-label">${escapeHtml(label)}</div>
    <div class="detail-field-value">
      <span id="${valueId}" class="masked">••••••••</span>
      <div class="detail-field-actions">
        <button class="icon-btn-sm show-btn" data-cred="${credentialId}" data-field="${field}" data-target="${valueId}" title="Show">
          <svg class="eye-icon" width="16" height="16" viewBox="0 0 18 18" fill="none">
            <path d="M1.5 9s3-5.5 7.5-5.5S16.5 9 16.5 9s-3 5.5-7.5 5.5S1.5 9 1.5 9z" stroke="currentColor" stroke-width="1.5"/>
            <circle cx="9" cy="9" r="2.5" stroke="currentColor" stroke-width="1.5"/>
          </svg>
        </button>
        <button class="icon-btn-sm copy-btn" data-cred="${credentialId}" data-field="${field}" title="Copy">
          <svg width="16" height="16" viewBox="0 0 18 18" fill="none">
            <rect x="5" y="5" width="10" height="10" rx="2" stroke="currentColor" stroke-width="1.5"/>
            <path d="M3 13V4a1 1 0 011-1h9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
          </svg>
        </button>
      </div>
    </div>
  `;

  return div;
}

async function decryptAndShow(credentialId, field, targetId) {
  const response = await sendMessage({
    type: MSG.DECRYPT_FIELD,
    credentialId,
    field,
  });
  if (response.error) {
    showToast('Decryption failed');
    return;
  }

  const target = document.getElementById(targetId);
  if (!target) return;

  target.textContent = response.value;
  target.classList.remove('masked');

  if (passwordShowTimer) clearTimeout(passwordShowTimer);
  passwordShowTimer = setTimeout(() => {
    target.textContent = '••••••••';
    target.classList.add('masked');
  }, TIMEOUTS.PASSWORD_SHOW_MS);
}

async function copyField(credentialId, field) {
  const response = await sendMessage({
    type: MSG.DECRYPT_FIELD,
    credentialId,
    field,
  });
  if (response.error) {
    showToast('Failed to copy');
    return;
  }

  await navigator.clipboard.writeText(response.value);
  showToast(`${field.charAt(0).toUpperCase() + field.slice(1)} copied`);

  await sendMessage({ type: MSG.CLIPBOARD_CLEAR });
}

// Event listeners
$('#addBtn').addEventListener('click', () => showFormView(null));
$('#welcomeAddBtn').addEventListener('click', () => showFormView(null));
$('#formBackBtn').addEventListener('click', () => loadCredentials());
$('#detailBackBtn').addEventListener('click', () => loadCredentials());

$('#toggleFormPassword').addEventListener('click', () => {
  const input = $('#passwordInput');
  input.type = input.type === 'password' ? 'text' : 'password';
});

$('#credentialForm').addEventListener('submit', async (e) => {
  e.preventDefault();

  const data = {
    site: $('#siteInput').value.trim(),
    siteUrl: $('#urlInput').value.trim(),
    label: $('#labelInput').value.trim(),
    username: $('#usernameInput').value.trim(),
    password: $('#passwordInput').value,
    notes: $('#notesInput').value.trim() || null,
  };

  const editId = $('#editId').value;

  if (editId) {
    const response = await sendMessage({
      type: MSG.UPDATE_CREDENTIAL,
      id: editId,
      data,
    });
    if (response.error) {
      showToast('Error updating credential');
      return;
    }
    showToast('Credential updated');
  } else {
    const response = await sendMessage({
      type: MSG.ADD_CREDENTIAL,
      data,
    });
    if (response.error) {
      showToast('Error saving credential');
      return;
    }
    showToast('Credential saved');
  }

  await loadCredentials();
});

$('#editBtn').addEventListener('click', async () => {
  if (!currentCredentialId) return;
  const cred = allCredentials.find((c) => c.id === currentCredentialId);
  if (!cred) return;

  const usernameRes = await sendMessage({
    type: MSG.DECRYPT_FIELD,
    credentialId: currentCredentialId,
    field: 'username',
  });
  const passwordRes = await sendMessage({
    type: MSG.DECRYPT_FIELD,
    credentialId: currentCredentialId,
    field: 'password',
  });

  showFormView(cred);
  $('#usernameInput').value = usernameRes.value || '';
  $('#passwordInput').value = passwordRes.value || '';

  if (cred.notes) {
    const notesRes = await sendMessage({
      type: MSG.DECRYPT_FIELD,
      credentialId: currentCredentialId,
      field: 'notes',
    });
    $('#notesInput').value = notesRes.value || '';
  }
});

$('#deleteBtn').addEventListener('click', () => {
  if (!currentCredentialId) return;

  const existing = $('#detailContent').querySelector('.delete-confirm');
  if (existing) {
    existing.remove();
    return;
  }

  const confirm = document.createElement('div');
  confirm.className = 'delete-confirm';
  confirm.innerHTML = `
    <p>Delete this credential permanently?</p>
    <div class="delete-confirm-actions">
      <button class="btn-danger" id="confirmDelete">Delete</button>
      <button class="btn-cancel" id="cancelDelete">Cancel</button>
    </div>
  `;
  $('#detailContent').appendChild(confirm);

  $('#confirmDelete').addEventListener('click', async () => {
    const response = await sendMessage({
      type: MSG.DELETE_CREDENTIAL,
      id: currentCredentialId,
    });
    if (response.error) {
      showToast('Error deleting');
      return;
    }
    showToast('Credential deleted');
    currentCredentialId = null;
    await loadCredentials();
  });

  $('#cancelDelete').addEventListener('click', () => confirm.remove());
});

searchInput.addEventListener('input', () => {
  const query = searchInput.value.trim();
  loadCredentials(query || undefined);
});

document.addEventListener('click', (e) => {
  const showBtn = e.target.closest('.show-btn');
  if (showBtn) {
    const { cred, field, target } = showBtn.dataset;
    decryptAndShow(cred, field, target);
    return;
  }

  const copyBtn = e.target.closest('.copy-btn');
  if (copyBtn) {
    const { cred, field } = copyBtn.dataset;
    copyField(cred, field);
  }
});

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// Init
loadCredentials();
