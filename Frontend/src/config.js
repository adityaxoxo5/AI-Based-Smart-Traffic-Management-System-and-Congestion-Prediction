// Dynamic API base URL configuration
// Always points to local FastAPI backend when running locally on any port (5173, 5174, etc.)
export const API_BASE =
  import.meta.env.VITE_API_URL ||
  (typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1')
    ? 'http://127.0.0.1:8000'
    : '');
