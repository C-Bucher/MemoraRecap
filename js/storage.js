/**
 * Server API client for authentication and recap persistence in data/db.json.
 */

async function apiRequest(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'Erro na comunicação com o servidor.');
    err.status = res.status;
    err.code = data.code || null;
    throw err;
  }
  return data;
}

export async function registerUser({ name, email, password }) {
  const data = await apiRequest('/api/register', {
    method: 'POST',
    body: JSON.stringify({ name, email, password }),
  });
  return data.user;
}

export async function loginUser({ email, password }) {
  const data = await apiRequest('/api/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  return data.user;
}

export async function logoutUser() {
  await apiRequest('/api/logout', { method: 'POST' });
}

export async function fetchCurrentUser() {
  try {
    const data = await apiRequest('/api/me');
    return data.user || null;
  } catch {
    return null;
  }
}

export async function uploadPhotosToStorage(photos) {
  if (!Array.isArray(photos) || photos.length === 0) return photos;

  const result = photos.map((p) => ({ ...p }));
  let storageUnavailable = false;
  const batchSize = 4;

  for (let i = 0; i < result.length; i += batchSize) {
    if (storageUnavailable) break;
    const batch = result.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (photo) => {
        if (storageUnavailable) return;
        if (!photo?.dataUrl || !photo.dataUrl.startsWith('data:image/')) return;
        try {
          const res = await fetch('/api/upload-photo', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: photo.id, dataUrl: photo.dataUrl }),
          });
          if (res.status === 404 || res.status === 503) {
            storageUnavailable = true;
            return;
          }
          if (!res.ok) return;
          const data = await res.json().catch(() => ({}));
          if (data?.url) {
            photo.dataUrl = data.url;
          }
        } catch {
          // Graceful fallback to inline dataUrl if upload route is unavailable locally
        }
      })
    );
  }

  return result;
}

export async function saveRecap(recap) {
  const data = await apiRequest('/api/recaps', {
    method: 'POST',
    body: JSON.stringify(recap),
  });
  return data.recap;
}

export async function getMyRecaps() {
  const data = await apiRequest('/api/recaps');
  return data.recaps || [];
}

export async function deleteRecapById(id) {
  await apiRequest(`/api/recaps?id=${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function updateAccountProfile({ name, email }) {
  const data = await apiRequest('/api/account', {
    method: 'POST',
    body: JSON.stringify({ action: 'profile', name, email }),
  });
  return data.user;
}

export async function updateAccountPassword({ currentPassword, newPassword }) {
  return apiRequest('/api/account', {
    method: 'POST',
    body: JSON.stringify({ action: 'password', currentPassword, newPassword }),
  });
}

export async function fetchAdminStats() {
  return apiRequest('/api/admin/stats');
}

export async function fetchAdminUsers() {
  const data = await apiRequest('/api/admin/users');
  return data.users || [];
}

export async function updateUserPlan(email, plan) {
  return apiRequest('/api/admin/users', {
    method: 'POST',
    body: JSON.stringify({ email, plan }),
  });
}

export async function createShareLink(recapId) {
  return apiRequest('/api/share', {
    method: 'POST',
    body: JSON.stringify({ recapId }),
  });
}

export async function revokeShareLink(recapId) {
  return apiRequest(`/api/share?recapId=${encodeURIComponent(recapId)}`, {
    method: 'DELETE',
  });
}

export async function fetchSharedRecap(token) {
  const data = await apiRequest(`/api/share?token=${encodeURIComponent(token)}`);
  return data.recap || null;
}
