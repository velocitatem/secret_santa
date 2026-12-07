import type {
  Exchange,
  ExchangeDetailResponse,
  ExchangeSummary,
  ExclusionRule,
  GiftStatus,
  PassResponse,
  PassRevealResponse,
  PublicParticipant,
  ScarfColor,
} from '../shared/types.ts';

function adminStorageKey(slug: string): string {
  return `yule_admin_${slug}`;
}

export function getStoredAdminToken(slug: string): string {
  try {
    return localStorage.getItem(adminStorageKey(slug)) ?? '';
  } catch {
    return '';
  }
}

export function setStoredAdminToken(slug: string, token: string): void {
  try {
    if (token) localStorage.setItem(adminStorageKey(slug), token);
    else localStorage.removeItem(adminStorageKey(slug));
  } catch {
    // ignore storage errors
  }
}

export function clearStoredAdminToken(slug: string): void {
  setStoredAdminToken(slug, '');
}

async function request<T>(url: string, init?: RequestInit & { adminSlug?: string }): Promise<T> {
  const adminToken = init?.adminSlug ? getStoredAdminToken(init.adminSlug) : '';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) ?? {}),
  };
  if (adminToken) {
    headers['X-Admin-Token'] = adminToken;
  }

  const res = await fetch(url, { ...init, headers });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      typeof (payload as { error?: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return payload as T;
}

export const api = {
  listExchanges: () => request<{ exchanges: ExchangeSummary[] }>('/api/exchanges'),

  createExchange: (data: {
    title: string;
    exchange_date: string;
    budget: string;
    hut_name?: string;
    admin_passcode: string;
  }) =>
    request<{ exchange: Exchange; admin_token: string }>('/api/exchanges', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  adminAuth: (slug: string, admin_passcode: string) =>
    request<{ ok: boolean; admin_token: string }>(
      `/api/exchanges/${encodeURIComponent(slug)}/admin-auth`,
      {
        method: 'POST',
        body: JSON.stringify({ admin_passcode }),
      },
    ),

  getExchange: (slug: string) =>
    request<ExchangeDetailResponse>(`/api/exchanges/${encodeURIComponent(slug)}`, {
      adminSlug: slug,
    }),

  signUpParticipant: (
    slug: string,
    data: {
      name: string;
      pin: string;
      cabin: string;
      wishes: string;
      notes: string;
      scarf_color: ScarfColor;
    },
  ) =>
    request<{ participant: PublicParticipant; claim_token: string }>(
      `/api/exchanges/${encodeURIComponent(slug)}/participants`,
      {
        method: 'POST',
        body: JSON.stringify(data),
      },
    ),

  checkParticipantPin: (slug: string, data: { participant_id: number; pin: string }) =>
    request<{ claim_token: string; participant: PublicParticipant }>(
      `/api/exchanges/${encodeURIComponent(slug)}/check`,
      {
        method: 'POST',
        body: JSON.stringify(data),
      },
    ),

  deleteParticipant: (slug: string, id: number) =>
    request<{ deleted: boolean; id: number }>(`/api/participants/${id}`, {
      method: 'DELETE',
      adminSlug: slug,
    }),

  addExclusion: (
    slug: string,
    data: { participant_a_id: number; participant_b_id: number; reason: string },
  ) =>
    request<{ exclusions: ExclusionRule[] }>(
      `/api/exchanges/${encodeURIComponent(slug)}/exclusions`,
      {
        method: 'POST',
        body: JSON.stringify(data),
        adminSlug: slug,
      },
    ),

  deleteExclusion: (slug: string, id: number) =>
    request<{ deleted: boolean; id: number }>(`/api/exclusions/${id}`, {
      method: 'DELETE',
      adminSlug: slug,
    }),

  drawExchange: (slug: string) =>
    request<{ exchange: Exchange; participants: PublicParticipant[] }>(
      `/api/exchanges/${encodeURIComponent(slug)}/draw`,
      { method: 'POST', adminSlug: slug },
    ),

  resetDraw: (slug: string) =>
    request<{ exchange: Exchange; participants: PublicParticipant[] }>(
      `/api/exchanges/${encodeURIComponent(slug)}/reset-draw`,
      { method: 'POST', adminSlug: slug },
    ),

  reseedVillage: (slug: string) =>
    request<{ exchange: Exchange }>(
      `/api/exchanges/${encodeURIComponent(slug)}/reseed-village`,
      { method: 'POST' },
    ),

  getPass: (claimToken: string) =>
    request<PassResponse>(`/api/passes/${encodeURIComponent(claimToken)}`),

  revealPass: (claimToken: string) =>
    request<PassRevealResponse>(`/api/passes/${encodeURIComponent(claimToken)}/reveal`, {
      method: 'POST',
    }),

  updatePass: (
    claimToken: string,
    data: Partial<{ wishes: string; notes: string; gift_status: GiftStatus }>,
  ) =>
    request<{ holder: PublicParticipant }>(`/api/passes/${encodeURIComponent(claimToken)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
};
