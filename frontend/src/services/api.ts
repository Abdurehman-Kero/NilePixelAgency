export const API_ORIGIN = 'https://nilepixel-backend.onrender.com';
// VITE_API_URL lets a local build talk to a local backend; production uses the Render API.
const API_BASE_URL: string = (import.meta as any).env?.VITE_API_URL || `${API_ORIGIN}/api/v1`;

export async function apiRequest(endpoint: string, options: RequestInit = {}) {
  const token = localStorage.getItem('admin_token');
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };

  // A Content-Type on a bodyless GET turns it into a "non-simple" CORS request and
  // forces an extra preflight round trip, which is slow when the server is cold.
  if (options.body && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    return { success: false, message: data.message || 'API request failed', data: null, status: response.status };
  }
  return data;
}

export const api = {
  get: (endpoint: string) => apiRequest(endpoint, { method: 'GET' }),
  post: (endpoint: string, data: any) =>
    apiRequest(endpoint, {
      method: 'POST',
      body: data instanceof FormData ? data : JSON.stringify(data),
    }),
  put: (endpoint: string, data: any) =>
    apiRequest(endpoint, {
      method: 'PUT',
      body: data instanceof FormData ? data : JSON.stringify(data),
    }),
  delete: (endpoint: string) => apiRequest(endpoint, { method: 'DELETE' }),
};

/** Authenticated request for a file (PDF, zip). Returns the blob, or the server's error message. */
export async function apiBlob(endpoint: string, options: RequestInit = {}): Promise<{ ok: boolean; blob: Blob | null; message: string }> {
  const token = localStorage.getItem('admin_token');
  const headers: Record<string, string> = { ...(options.headers as Record<string, string>) };
  if (options.body && !(options.body instanceof FormData)) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token}`;
  try {
    const response = await fetch(`${API_BASE_URL}${endpoint}`, { ...options, headers });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      return { ok: false, blob: null, message: data.message || `Request failed (${response.status})` };
    }
    return { ok: true, blob: await response.blob(), message: '' };
  } catch {
    return { ok: false, blob: null, message: 'Network error. Check your connection and try again.' };
  }
}
