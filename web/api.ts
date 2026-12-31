export interface User { name: string; email: string }
export interface Meeting {
  code: string; title: string; waiting_room: boolean; locked: boolean; ended: boolean; created_at: number;
}
export interface Admission { status: "admitted"; url: string; token: string; request_id?: string; secret?: string }
export type JoinResult =
  | Admission
  | { status: "waiting" | "denied" | "removed"; request_id?: string; secret?: string };

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Tidak bisa terhubung ke server. Periksa internet Anda.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error ?? "Server sedang bermasalah. Coba lagi.");
  return data as T;
}
