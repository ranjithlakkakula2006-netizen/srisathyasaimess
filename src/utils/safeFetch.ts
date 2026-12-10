export interface SafeFetchResult<T = any> {
  ok: boolean;
  status: number;
  data: T | null;
  rawText: string;
  error?: string;
}

/**
 * Reads a Fetch Response safely without ever crashing on empty bodies or HTML 404/500 pages.
 */
export async function safeParseResponse<T = any>(res: Response): Promise<SafeFetchResult<T>> {
  let rawText = '';
  try {
    rawText = await res.text();
  } catch (readErr: any) {
    return {
      ok: false,
      status: res.status || 0,
      data: null,
      rawText: '',
      error: readErr?.message || 'Failed to read server response.',
    };
  }

  const trimmed = rawText.trim();
  let parsed: any = null;

  if (trimmed.length > 0) {
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    const serverMessage =
      (parsed && typeof parsed === 'object' && (parsed.error || parsed.message)) ||
      (res.status === 404
        ? 'Service endpoint not found on this host.'
        : trimmed && !trimmed.startsWith('<')
        ? trimmed.slice(0, 200)
        : `Request failed with status ${res.status}.`);

    return {
      ok: false,
      status: res.status,
      data: parsed,
      rawText,
      error: String(serverMessage),
    };
  }

  if (trimmed.length > 0 && parsed === null) {
    return {
      ok: false,
      status: res.status,
      data: null,
      rawText,
      error: 'Received an unexpected non-JSON response from the server.',
    };
  }

  return {
    ok: true,
    status: res.status,
    data: parsed as T | null,
    rawText,
  };
}

/**
 * Wrapper around fetch() that checks response.ok, reads response.text() first,
 * parses JSON only when non-empty, and never throws "Unexpected end of JSON input".
 */
export async function safeFetchJson<T = any>(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<SafeFetchResult<T>> {
  try {
    const res = await fetch(input, init);
    return await safeParseResponse<T>(res);
  } catch (networkErr: any) {
    return {
      ok: false,
      status: 0,
      data: null,
      rawText: '',
      error: networkErr?.message || 'Network error. Please check your internet connection and try again.',
    };
  }
}
