export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
  }
}

export async function apiFetch<T = unknown>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError((body as { error?: string }).error ?? response.statusText, response.status);
  }
  return body as T;
}

export function formatPaise(paise: number): string {
  return `\u20b9${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatCompactINR(paise: number): string {
  const rupees = paise / 100;
  if (rupees >= 1_00_00_000) return `\u20b9${(rupees / 1_00_00_000).toFixed(2)} Cr`;
  if (rupees >= 1_00_000) return `\u20b9${(rupees / 1_00_000).toFixed(1)} L`;
  if (rupees >= 1_000) return `\u20b9${(rupees / 1_000).toFixed(1)}K`;
  return `\u20b9${rupees.toFixed(0)}`;
}
