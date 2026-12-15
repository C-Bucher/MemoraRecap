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
    throw new Error(data.error || 'Erro na comunicação com o servidor.');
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

export async function fetchAdminStats() {
  return apiRequest('/api/admin/stats');
}
