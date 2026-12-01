export async function apiRequest<T = any>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...((options.headers as Record<string, string>) || {}),
  };

  const resp = await fetch(`/api${path}`, {
    ...options,
    credentials: 'include',
    headers,
  });

  const text = await resp.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }

  if (!resp.ok) {
    throw new Error(data?.error || `Request failed (${resp.status})`);
  }
  return data as T;
}

export function formatInr(amount: number | undefined | null): string {
  const val = Math.round(Number(amount || 0));
  return `₹${val.toLocaleString('en-IN')}`;
}

export function formatNumber(num: number | undefined | null, decimals = 0): string {
  const val = Number(num || 0);
  return val.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}
