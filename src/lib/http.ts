export async function parseJsonResponse<T = Record<string, unknown>>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();

  if (!text) {
    return {} as T;
  }

  const trimmed = text.trimStart();
  const looksLikeHtml =
    trimmed.startsWith('<') || contentType.toLowerCase().includes('text/html');

  if (looksLikeHtml) {
    if (!res.ok) {
      throw new Error(`Server temporarily unavailable (HTTP ${res.status}). Please try again in a moment.`);
    }
    throw new Error('Unexpected response from server. Please refresh the page and try again.');
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    if (!res.ok) {
      throw new Error(`Request failed (HTTP ${res.status}). Please try again.`);
    }
    throw new Error('Invalid server response. Please try again.');
  }
}
