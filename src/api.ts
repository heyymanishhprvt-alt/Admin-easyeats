import { auth } from "./firebase";

async function getAuthHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) return {};
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

export async function api<T = any>(
  path: string,
  opts: { method?: string; body?: unknown; form?: FormData } = {}
): Promise<T> {
  const { method = "GET", body, form } = opts;
  const headers: Record<string, string> = await getAuthHeader();
  if (body) headers["Content-Type"] = "application/json";

  const r = await fetch(path, {
    method,
    headers,
    body: form ?? (body ? JSON.stringify(body) : undefined),
  });

  const data = r.status === 204 ? null : await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = data?.fields?.length ? `${data.error}: ${data.fields.join(", ")}` : data?.error || "Request failed";
    throw new Error(msg);
  }
  return data as T;
}

export async function uploadAdminImage(endpoint: "/admin/catalogue/image" | "/admin/popups/image", file: File): Promise<string> {
  const form = new FormData();
  form.append("image", file);
  const res = await api<{ imageUrl: string }>(endpoint, { method: "POST", form });
  if (!res.imageUrl) throw new Error("Upload did not return an image URL");
  // Convert relative /media/... to an absolute URL so Customer and Rider apps on other origins can render it
  if (res.imageUrl.startsWith("/")) {
    return `${window.location.origin}${res.imageUrl}`;
  }
  return res.imageUrl;
}

export async function checkPaymentGateway(): Promise<{ gatewayConfigured: boolean }> {
  return api<{ gatewayConfigured: boolean }>("/admin/payments/gateway-status").catch(() => ({
    gatewayConfigured: false,
  }));
}

export async function verifyGatewayPayment(
  pid: string,
  expectedAmountPaise: number
): Promise<{ gatewayStatus: string; gatewayAmountPaise: number; refundedPaise: number; matches: boolean }> {
  return api(`/admin/payments/${encodeURIComponent(pid)}/verify`, {
    method: "POST",
    body: { expectedAmountPaise },
  });
}

export async function refundGatewayPayment(pid: string, amountPaise: number): Promise<{ ok: boolean; refundId: string }> {
  return api(`/admin/payments/${encodeURIComponent(pid)}/refund`, {
    method: "POST",
    body: { amountPaise },
  });
}

export async function fetchCustomerCatalogFromProxy(): Promise<{ sourceUrl: string; catalog: unknown }> {
  return api<{ sourceUrl: string; catalog: unknown }>("/admin/import-customer-catalog");
}

