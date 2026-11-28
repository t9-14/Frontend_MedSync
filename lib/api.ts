import { createClient } from "@/lib/supabase/client";

const apiUrl = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001").replace(/\/$/, "");

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const supabase = createClient();
  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || !session?.access_token) throw new Error("Your session has expired. Sign in again to continue.");

  let response: Response;
  try {
    response = await fetch(`${apiUrl}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        Authorization: `Bearer ${session.access_token}`,
        ...init?.headers,
      },
      cache: "no-store",
    });
  } catch {
    const localApi = /^(https?:\/\/)?(localhost|127\.0\.0\.1)(:\d+)?$/i.test(apiUrl);
    throw new Error(localApi
      ? `Cannot reach the MedSync API at ${apiUrl}. Start the backend with “cd backend; npm run start:dev”.`
      : `Cannot reach the MedSync API at ${apiUrl}. Check your network connection or contact the MedSync administrator.`);
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof payload?.message === "string" ? payload.message : "The request could not be completed.";
    throw new Error(message);
  }
  return payload as T;
}

export function apiPost<T>(path: string, body: unknown) {
  return apiRequest<T>(path, { method: "POST", body: JSON.stringify(body) });
}

export function apiPatch<T>(path: string, body: unknown) {
  return apiRequest<T>(path, { method: "PATCH", body: JSON.stringify(body) });
}
