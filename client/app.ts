import { api, clearStoredAdminToken, setStoredAdminToken } from './api.ts';
import {
  ICON_COPY,
  ICON_REFRESH,
  ICON_SNOWFLAKE,
  ICON_YULE_FIR,
  renderVillagerSpriteSvg,
} from './icons.ts';
import { renderGiftSlip } from './passView.ts';
import { WinterVillageCanvas } from './villageCanvas.ts';
import type {
  Exchange,
  ExchangeSummary,
  ExclusionRule,
  GiftStatus,
  PassResponse,
  PassRevealResponse,
  PublicParticipant,
  ScarfColor,
} from '../shared/types.ts';

interface AppState {
  mode: 'home' | 'standalone_slip';
  exchanges: ExchangeSummary[];
  activeSlug: string;
  exchange: Exchange | null;
  isAdmin: boolean;
  participants: PublicParticipant[];
  exclusions: ExclusionRule[];
  selectedParticipantId: number | null;
  snowEnabled: boolean;
  exclusionsOpen: boolean;
  adminDrawnMenuOpen: boolean;
  adminLoginOpen: boolean;
  newModalOpen: boolean;
  signupScarf: ScarfColor;

  // PIN prompt modal when clicking "My slip" on a row
  pinPromptPerson: PublicParticipant | null;

  // Perforated gift slip modal / standalone state
  slipModalOpen: boolean;
  activeClaimToken: string;
  passData: PassResponse | null;
  revealedPass: PassRevealResponse | null;
  passLoading: boolean;
  passError: string | null;
  editingWishes: boolean;

  toast: { message: string; isError: boolean } | null;
}

const SCARF_OPTIONS: Array<{ value: ScarfColor; label: string }> = [
  { value: 'holly', label: 'Berry red scarf' },
  { value: 'spruce', label: 'Pine green scarf' },
  { value: 'ochre', label: 'Warm gold scarf' },
  { value: 'frost', label: 'Winter blue scarf' },
];

const state: AppState = {
  mode: 'home',
  exchanges: [],
  activeSlug: 'pinecone-2026',
  exchange: null,
  isAdmin: false,
  participants: [],
  exclusions: [],
  selectedParticipantId: null,
  snowEnabled: true,
  exclusionsOpen: false,
  adminDrawnMenuOpen: false,
  adminLoginOpen: false,
  newModalOpen: false,
  signupScarf: 'holly',

  pinPromptPerson: null,

  slipModalOpen: false,
  activeClaimToken: '',
  passData: null,
  revealedPass: null,
  passLoading: false,
  passError: null,
  editingWishes: false,

  toast: null,
};

let villageCanvas: WinterVillageCanvas | null = null;
let mountedCanvasEl: HTMLCanvasElement | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(message: string, isError = false): void {
  state.toast = { message, isError };
  if (toastTimer) clearTimeout(toastTimer);
  renderToast();
  toastTimer = setTimeout(() => {
    state.toast = null;
    renderToast();
  }, 3400);
}

function renderToast(): void {
  const existing = document.getElementById('toast-banner');
  if (!state.toast) {
    existing?.remove();
    return;
  }
  const el = existing ?? document.createElement('div');
  el.id = 'toast-banner';
  el.className = `toast-banner ${state.toast.isError ? 'is-error' : ''}`;
  el.textContent = state.toast.message;
  if (!existing) document.body.appendChild(el);
}

async function copyText(text: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`Copied ${label}`);
  } catch {
    showToast(text);
  }
}

function parseRoute(pathname: string): {
  mode: 'home' | 'standalone_slip';
  slug?: string;
  claimToken?: string;
} {
  const passMatch = pathname.match(/^\/pass\/([^/]+)\/?$/);
  if (passMatch) {
    return { mode: 'standalone_slip', claimToken: decodeURIComponent(passMatch[1]) };
  }
  const exMatch = pathname.match(/^\/exchange\/([^/]+)\/?$/);
  if (exMatch) {
    return { mode: 'home', slug: decodeURIComponent(exMatch[1]) };
  }
  return { mode: 'home' };
}

function syncUrl(replace = false): void {
  let target = '/';
  if (state.mode === 'standalone_slip' && state.activeClaimToken) {
    target = `/pass/${encodeURIComponent(state.activeClaimToken)}`;
  } else if (state.activeSlug && state.activeSlug !== 'pinecone-2026') {
    target = `/exchange/${encodeURIComponent(state.activeSlug)}`;
  }
  if (window.location.pathname !== target) {
    if (replace) history.replaceState(null, '', target);
    else history.pushState(null, '', target);
  }
}

function destroyVillageCanvas(): void {
  if (villageCanvas) {
    villageCanvas.destroy();
    villageCanvas = null;
    mountedCanvasEl = null;
  }
}

async function loadExchangeList(): Promise<void> {
  const res = await api.listExchanges();
  state.exchanges = res.exchanges;
}

async function loadExchangeDetail(slug: string): Promise<void> {
  try {
    const detail = await api.getExchange(slug);
    const slugChanged = state.activeSlug !== detail.exchange.slug;
    state.activeSlug = detail.exchange.slug;
    state.exchange = detail.exchange;
    state.isAdmin = detail.is_admin;
    state.participants = detail.participants;
    state.exclusions = detail.exclusions;
    if (slugChanged) {
      state.exclusionsOpen = false;
      state.adminDrawnMenuOpen = false;
      state.adminLoginOpen = false;
    }
    if (
      state.selectedParticipantId !== null &&
      !state.participants.some((p) => p.id === state.selectedParticipantId)
    ) {
      state.selectedParticipantId = null;
    }
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Could not load group', true);
  }
}

async function openSlipModal(claimToken: string): Promise<void> {
  state.pinPromptPerson = null;
  state.slipModalOpen = true;
  state.activeClaimToken = claimToken;
  state.revealedPass = null;
  state.editingWishes = false;
  state.passLoading = true;
  state.passError = null;
  renderOverlays();

  try {
    state.passData = await api.getPass(claimToken);
  } catch (err) {
    state.passData = null;
    state.passError = err instanceof Error ? err.message : 'Could not load slip';
  } finally {
    state.passLoading = false;
    renderOverlays();
  }
}

async function loadStandaloneSlip(claimToken: string): Promise<void> {
  state.passLoading = true;
  state.passError = null;
  render();
  try {
    state.passData = await api.getPass(claimToken);
    state.activeClaimToken = state.passData.claim_token;
  } catch (err) {
    state.passData = null;
    state.passError = err instanceof Error ? err.message : 'Could not load slip';
  } finally {
    state.passLoading = false;
    render();
  }
}

function ensureAppContainers(): { mainRoot: HTMLElement; overlayRoot: HTMLElement } {
  const root = document.getElementById('app')!;
  root.className = '';
  let mainRoot = document.getElementById('main-root');
  let overlayRoot = document.getElementById('overlay-root');
  if (!mainRoot || !overlayRoot) {
    root.innerHTML = `<div id="main-root"></div><div id="overlay-root"></div>`;
    mainRoot = document.getElementById('main-root')!;
    overlayRoot = document.getElementById('overlay-root')!;
  }
  return { mainRoot, overlayRoot };
}

function createSlipCallbacks(isStandalone: boolean) {
  return {
    onTearReveal: async (claimToken: string) => {
      try {
        state.revealedPass = await api.revealPass(claimToken);
        if (isStandalone) render();
        else renderOverlays();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not reveal match', true);
      }
    },
    onHideMatch: () => {
      state.revealedPass = null;
      if (isStandalone) render();
      else renderOverlays();
    },
    onUpdateStatus: async (claimToken: string, gift_status: GiftStatus) => {
      try {
        await api.updatePass(claimToken, { gift_status });
        state.passData = await api.getPass(claimToken);
        if (!isStandalone && state.exchange) {
          await loadExchangeDetail(state.exchange.slug);
          renderMain();
        }
        if (isStandalone) render();
        else renderOverlays();
        showToast(`Marked gift as ${gift_status.replace('_', ' ')}`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not update gift status', true);
      }
    },
    onSaveWishes: async (claimToken: string, wishes: string, notes: string) => {
      try {
        await api.updatePass(claimToken, { wishes, notes });
        state.editingWishes = false;
        state.passData = await api.getPass(claimToken);
        if (!isStandalone && state.exchange) {
          await loadExchangeDetail(state.exchange.slug);
          renderMain();
        }
        if (isStandalone) render();
        else renderOverlays();
        showToast('Saved your wishes');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not save wishes', true);
      }
    },
    onCopyUrl: (url: string) => copyText(url, 'private slip link'),
    onClose: () => {
      state.slipModalOpen = false;
      state.revealedPass = null;
      renderOverlays();
    },
  };
}

function render(): void {
  const { mainRoot, overlayRoot } = ensureAppContainers();

  if (state.mode === 'standalone_slip') {
    destroyVillageCanvas();
    overlayRoot.innerHTML = '';
    mainRoot.innerHTML = `
      <div class="slip-standalone-bg">
        <div class="slip-standalone-nav">
          <span style="display:inline-flex;align-items:center;gap:8px;font-family:var(--font-serif);font-size:22px">
            ${ICON_YULE_FIR} <span>Yule</span>
          </span>
          <button type="button" class="link-btn" id="btn-visit-village">← View Winter Village</button>
        </div>
        <div class="slip-modal-wrap" id="standalone-slip-mount"></div>
      </div>
    `;
    mainRoot.querySelector('#btn-visit-village')?.addEventListener('click', async () => {
      const slug = state.passData?.exchange.slug || state.activeSlug || 'pinecone-2026';
      state.mode = 'home';
      state.revealedPass = null;
      await loadExchangeDetail(slug);
      syncUrl();
      render();
    });

    const mount = mainRoot.querySelector('#standalone-slip-mount') as HTMLElement | null;
    if (mount) {
      renderGiftSlip(mount, {
        passData: state.passData,
        revealed: state.revealedPass,
        loading: state.passLoading,
        error: state.passError,
        editingWishes: state.editingWishes,
        showClose: false,
        onToggleEditWishes: () => {
          state.editingWishes = !state.editingWishes;
          render();
        },
        callbacks: createSlipCallbacks(true),
      });
    }
    renderToast();
    return;
  }

  renderMain();
  renderOverlays();
  renderToast();
}

function renderMain(): void {
  const { mainRoot } = ensureAppContainers();
  const ex = state.exchange;

  if (!ex) {
    if (!booted) {
      mainRoot.innerHTML = `<div class="boot-note">Warming up the village…</div>`;
      return;
    }
    mainRoot.innerHTML = `
      <div class="boot-note">
        <p>No group here yet.</p>
        <button type="button" class="btn-pine" id="btn-new-exchange">+ New Group</button>
      </div>
    `;
    document.getElementById('btn-new-exchange')?.addEventListener('click', () => {
      state.newModalOpen = true;
      renderOverlays();
    });
    return;
  }

  const isDrawn = ex.status === 'drawn';
  const total = state.participants.length;
  const readyCount = state.participants.filter(
    (p) => p.gift_status === 'wrapped' || p.gift_status === 'under_tree',
  ).length;

  const selectOptions = state.exchanges
    .map(
      (item) =>
        `<option value="${escapeHtml(item.slug)}" ${
          item.slug === ex.slug ? 'selected' : ''
        }>${escapeHtml(item.title)}</option>`,
    )
    .join('');

  const meterSquares = state.participants
    .map((p) => {
      const cls =
        p.gift_status === 'under_tree'
          ? 'is-under'
          : p.gift_status === 'wrapped'
            ? 'is-wrapped'
            : '';
      return `<span class="meter-sq ${cls}" title="${escapeHtml(p.name)}: ${p.gift_status.replace('_', ' ')}"></span>`;
    })
    .join('');

  const metaParts = [ex.exchange_date, ex.budget, ex.hut_name].filter(Boolean);

  const peopleRowsHtml = state.participants
    .map((p) => {
      const statusText = !isDrawn
        ? 'signed up'
        : p.gift_status === 'under_tree'
          ? 'under tree'
          : p.gift_status === 'wrapped'
            ? 'wrapped'
            : 'plotting';
      return `
        <div
          class="person-row ${state.selectedParticipantId === p.id ? 'is-highlighted' : ''}"
          id="person-row-${p.id}"
        >
          <button
            type="button"
            style="background:transparent;border:none;padding:0"
            data-focus-villager="${p.id}"
            title="Find ${escapeHtml(p.name)} in village"
          >
            ${renderVillagerSpriteSvg(p.avatar_seed, p.scarf_color, 28)}
          </button>

          <div class="person-main">
            <div class="person-name-line">
              <span class="person-name">${escapeHtml(p.name)}</span>
              ${p.cabin ? `<span class="person-cabin">${escapeHtml(p.cabin)}</span>` : ''}
              <span class="person-status-dot is-${escapeHtml(isDrawn ? p.gift_status : 'signed')}">${statusText}</span>
            </div>
            <div class="person-wishes">${escapeHtml(p.wishes || 'Surprise me with something thoughtful')}</div>
            ${p.notes ? `<div class="person-note">${escapeHtml(p.notes)}</div>` : ''}
          </div>

          <div class="person-actions">
            <button type="button" class="btn-ghost" data-pin-person="${p.id}">
              My slip →
            </button>
            ${
              state.isAdmin && !isDrawn
                ? `<button type="button" class="btn-danger-text btn-icon" data-remove-person="${p.id}" title="Remove from signup">×</button>`
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');

  const existingFrame = mainRoot.querySelector('.village-frame') as HTMLElement | null;
  if (!existingFrame) {
    mainRoot.innerHTML = `
      <div class="page-shell">
        <header class="top-nav" id="top-nav-slot"></header>
        <div class="village-frame">
          <canvas id="village-canvas" class="village-canvas" tabindex="0" aria-label="Animated winter village"></canvas>
          <div class="village-fade"></div>
          <button type="button" class="snow-toggle-btn" id="btn-snow-toggle" title="Toggle snow">
            ${ICON_SNOWFLAKE}
          </button>
        </div>
        <div id="below-village-slot"></div>
      </div>
    `;
    mainRoot.querySelector('#btn-snow-toggle')?.addEventListener('click', () => {
      state.snowEnabled = !state.snowEnabled;
      syncCanvas();
      updateSnowButton();
    });
  }

  updateSnowButton();

  const topNavSlot = document.getElementById('top-nav-slot')!;
  topNavSlot.innerHTML = `
    <div class="brand-mark">
      ${ICON_YULE_FIR}
      <span>Yule</span>
    </div>
    <div class="top-nav-controls">
      <select class="circle-select" id="exchange-switcher" aria-label="Choose Secret Santa group">
        ${selectOptions}
      </select>
      <button type="button" class="btn-ghost" id="btn-new-exchange">+ New Group</button>
    </div>
  `;

  const demoTipHtml = ex.is_demo
    ? `<div class="demo-tip">Demo group · Try signing up below, unlock organizer mode with code <strong>winter</strong>, or check any demo friend with PIN <strong>1225</strong>.</div>`
    : '';

  const belowSlot = document.getElementById('below-village-slot')!;
  belowSlot.innerHTML = `
    <section class="exchange-header">
      <h1 class="exchange-title">${escapeHtml(ex.title)}</h1>
      <div class="exchange-meta">${escapeHtml(metaParts.join('  ·  '))}</div>
      ${demoTipHtml}

      ${
        isDrawn && total > 0
          ? `
            <div class="meter-bar">
              <div class="meter-squares">${meterSquares}</div>
              <span class="meter-label">${readyCount} of ${total} gifts wrapped</span>
            </div>
          `
          : ''
      }

      <div class="action-row">
        <div class="status-copy">
          ${
            isDrawn
              ? `${total} people matched · only the app knows who has whom.`
              : `${total} ${total === 1 ? 'person' : 'people'} signed up · signups are open.`
          }
        </div>
        <div class="action-buttons">
          <button type="button" class="btn-ghost btn-icon" id="btn-copy-invite" title="Copy group invite link">
            ${ICON_COPY}
          </button>
          <button type="button" class="btn-ghost btn-icon" id="btn-reseed" title="Regrow winter village">
            ${ICON_REFRESH}
          </button>
          ${
            isDrawn && state.isAdmin
              ? `<button type="button" class="btn-ghost" id="btn-toggle-drawn-admin">Organizer options</button>`
              : ''
          }
        </div>
      </div>
    </section>

    ${renderPrimaryFlowSection(ex)}

    <section class="people-list">
      ${
        peopleRowsHtml ||
        '<p style="padding:20px 4px;color:var(--ink-muted)">No one has signed up yet — share the invite link or join below.</p>'
      }
    </section>

    ${renderFooter(ex)}
  `;

  bindMainEvents();
  syncCanvas();
}

function renderPrimaryFlowSection(ex: Exchange): string {
  const isDrawn = ex.status === 'drawn';
  const total = state.participants.length;

  if (!isDrawn) {
    const organizerHtml = state.isAdmin ? renderOrganizerOpenBar() : '';
    const scarfSwatches = SCARF_OPTIONS.map(
      (opt) => `
        <button
          type="button"
          class="scarf-swatch is-${opt.value} ${state.signupScarf === opt.value ? 'is-selected' : ''}"
          data-pick-scarf="${opt.value}"
          title="${opt.label}"
          aria-label="${opt.label}"
        ></button>
      `,
    ).join('');

    return `
      ${organizerHtml}
      <section class="signup-card">
        <h2 class="card-heading">Sign Up for This Group</h2>
        <p class="card-sub">
          Enter your name and a secret PIN — you'll use that PIN later to check who you got.
        </p>
        <form id="form-self-signup" class="signup-form">
          <div class="signup-row-1">
            <input id="signup-name" class="field-input" required placeholder="Your name (e.g. Alex)" />
            <input
              id="signup-pin"
              type="password"
              class="field-input"
              required
              minlength="3"
              placeholder="Secret PIN (3+ chars)"
            />
            <div class="scarf-picker" title="Choose your village scarf color">
              ${scarfSwatches}
            </div>
          </div>
          <div class="signup-row-2">
            <input id="signup-wishes" class="field-input" placeholder="Gift wishes (optional, e.g. tea, wool socks)" />
            <input id="signup-cabin" class="field-input" placeholder="Apt / Note (optional)" />
            <button type="submit" class="btn-pine">Join Group →</button>
          </div>
        </form>
      </section>
    `;
  }

  // Drawn state: Individual Check card + optional admin re-open drawer
  const checkOptions = state.participants
    .map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`)
    .join('');

  const drawnAdminDrawer =
    state.isAdmin && state.adminDrawnMenuOpen
      ? `
        <div class="manage-drawer">
          <div class="drawer-footer-actions" style="border-top:none;padding-top:0">
            <span style="font-size:12.5px;color:var(--ink-soft)">
              Organizer controls — pairings stay hidden even from you.
            </span>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" class="btn-ghost" id="btn-redraw-names">Re-assign Names</button>
              <button type="button" class="btn-danger-text" id="btn-reopen-signups">Re-open Signups</button>
            </div>
          </div>
        </div>
      `
      : '';

  return `
    ${drawnAdminDrawer}
    <section class="check-card">
      <h2 class="card-heading">Check Your Secret Santa</h2>
      <p class="card-sub">
        Pick your name and enter the PIN you chose when signing up. Only you can view your slip.
      </p>
      <form id="form-check-match" class="check-form">
        <select id="check-person-id" class="field-select" required>
          <option value="">Choose your name…</option>
          ${checkOptions}
        </select>
        <input
          id="check-pin"
          type="password"
          class="field-input"
          required
          placeholder="Your secret PIN"
        />
        <button type="submit" class="btn-pine">Check My Match →</button>
      </form>
    </section>
  `;
}

function renderOrganizerOpenBar(): string {
  const total = state.participants.length;
  const exChipsHtml = state.exclusions
    .map(
      (r) => `
      <span class="ex-chip">
        <span>${escapeHtml(r.participant_a_name)} ↔ ${escapeHtml(r.participant_b_name)}</span>
        <button type="button" class="ex-chip-x" data-remove-exclusion="${r.id}" title="Remove rule">×</button>
      </span>
    `,
    )
    .join('');

  const personOptions = state.participants
    .map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`)
    .join('');

  const exclusionsDrawer = state.exclusionsOpen
    ? `
      <div style="padding-top:10px;border-top:1px solid #cdd7dc">
        <div class="manage-subhead">Keep Apart (Partners / Households)</div>
        ${
          total >= 2
            ? `
              <form id="form-add-exclusion" class="inline-ex-form">
                <select id="ex-person-a" class="field-select">${personOptions}</select>
                <select id="ex-person-b" class="field-select">${personOptions}</select>
                <input id="ex-reason" class="field-input" placeholder="Reason" value="Same household" />
                <button type="submit" class="btn-ghost">+ Rule</button>
              </form>
            `
            : '<p style="font-size:12px;color:var(--ink-muted);margin:0">Need at least 2 signups to add rules.</p>'
        }
        ${exChipsHtml ? `<div class="exclusion-chips">${exChipsHtml}</div>` : ''}
      </div>
    `
    : '';

  return `
    <div class="organizer-bar">
      <div class="organizer-bar-top">
        <div>
          <strong style="font-size:13px">Organizer Controls</strong>
          <div class="organizer-note">
            Once everyone has signed up, assign names below — the app keeps pairings secret even from you.
          </div>
        </div>
        <div class="action-buttons">
          <button type="button" class="btn-ghost" id="btn-toggle-exclusions">
            Exclusions (${state.exclusions.length})
          </button>
          <button type="button" class="btn-pine" id="btn-assign-names" ${total < 2 ? 'disabled' : ''}>
            Assign Secret Santas (${total}) →
          </button>
        </div>
      </div>
      ${exclusionsDrawer}
    </div>
  `;
}

function renderFooter(ex: Exchange): string {
  let rightSide = '';
  if (state.isAdmin) {
    rightSide = `
      <span>
        Organizer mode ·
        <button type="button" class="footer-link" id="btn-lock-admin">Lock</button>
      </span>
    `;
  } else if (state.adminLoginOpen) {
    rightSide = `
      <form id="form-admin-login" class="footer-admin-form">
        <input
          id="admin-passcode-input"
          type="password"
          class="footer-admin-input"
          required
          placeholder="Organizer passcode"
        />
        <button type="submit" class="footer-admin-btn">Unlock</button>
        <button type="button" class="footer-link" id="btn-cancel-admin-login">Cancel</button>
      </form>
    `;
  } else {
    rightSide = `<button type="button" class="footer-link" id="btn-open-admin-login">Organizer login</button>`;
  }

  return `
    <footer class="pine-footer">
      <span>YULE · ONLY THE APP KNOWS WHO HAS WHOM</span>
      ${rightSide}
    </footer>
  `;
}

function updateSnowButton(): void {
  const btn = document.getElementById('btn-snow-toggle');
  if (btn) {
    btn.classList.toggle('is-on', state.snowEnabled);
  }
}

function renderOverlays(): void {
  const { overlayRoot } = ensureAppContainers();

  if (state.slipModalOpen) {
    overlayRoot.innerHTML = `
      <div class="slip-overlay" id="slip-overlay-backdrop">
        <div class="slip-modal-wrap" id="modal-slip-mount"></div>
      </div>
    `;
    overlayRoot.querySelector('#slip-overlay-backdrop')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) {
        state.slipModalOpen = false;
        state.revealedPass = null;
        renderOverlays();
      }
    });
    const mount = overlayRoot.querySelector('#modal-slip-mount') as HTMLElement | null;
    if (mount) {
      renderGiftSlip(mount, {
        passData: state.passData,
        revealed: state.revealedPass,
        loading: state.passLoading,
        error: state.passError,
        editingWishes: state.editingWishes,
        showClose: true,
        onToggleEditWishes: () => {
          state.editingWishes = !state.editingWishes;
          renderOverlays();
        },
        callbacks: createSlipCallbacks(false),
      });
    }
    return;
  }

  if (state.pinPromptPerson) {
    const person = state.pinPromptPerson;
    overlayRoot.innerHTML = `
      <div class="modal-backdrop" id="pin-modal-backdrop">
        <div class="modal-card" role="dialog" aria-modal="true" style="max-width:360px">
          <div class="modal-head">
            <h2 class="modal-title">${escapeHtml(person.name)}</h2>
            <button type="button" class="icon-close-btn" id="btn-close-pin-modal">✕</button>
          </div>
          <p class="card-sub">Enter the secret PIN you chose when signing up to unlock your private gift slip.</p>
          <form id="form-row-pin" class="modal-form">
            <input
              id="row-pin-input"
              type="password"
              class="field-input"
              required
              autofocus
              placeholder="Your secret PIN"
            />
            <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px">
              <button type="button" class="btn-ghost" id="btn-cancel-pin-modal">Cancel</button>
              <button type="submit" class="btn-pine">Unlock Slip →</button>
            </div>
          </form>
        </div>
      </div>
    `;

    const closePin = () => {
      state.pinPromptPerson = null;
      renderOverlays();
    };
    overlayRoot.querySelector('#btn-close-pin-modal')?.addEventListener('click', closePin);
    overlayRoot.querySelector('#btn-cancel-pin-modal')?.addEventListener('click', closePin);
    overlayRoot.querySelector('#pin-modal-backdrop')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closePin();
    });
    overlayRoot.querySelector('#form-row-pin')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.exchange) return;
      const pinInput = overlayRoot.querySelector('#row-pin-input') as HTMLInputElement;
      const pin = pinInput.value.trim();
      pinInput.value = '';
      try {
        const res = await api.checkParticipantPin(state.exchange.slug, {
          participant_id: person.id,
          pin,
        });
        await openSlipModal(res.claim_token);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Incorrect PIN', true);
      }
    });
    (overlayRoot.querySelector('#row-pin-input') as HTMLInputElement | null)?.focus();
    return;
  }

  if (state.newModalOpen) {
    overlayRoot.innerHTML = `
      <div class="modal-backdrop" id="new-modal-backdrop">
        <div class="modal-card" role="dialog" aria-modal="true">
          <div class="modal-head">
            <h2 class="modal-title">Create Secret Santa Group</h2>
            <button type="button" class="icon-close-btn" id="btn-close-new-modal">✕</button>
          </div>
          <p class="card-sub">
            You'll get an invite link for everyone to sign up with their own name and PIN.
          </p>
          <form id="form-new-exchange" class="modal-form">
            <div>
              <label class="field-label" for="new-title">Group Name *</label>
              <input id="new-title" class="field-input" required placeholder="e.g. Office Holiday Swap" />
            </div>
            <div class="modal-row-2">
              <div>
                <label class="field-label" for="new-date">Gift Date</label>
                <input id="new-date" class="field-input" value="24 Dec 2026" />
              </div>
              <div>
                <label class="field-label" for="new-budget">Budget</label>
                <input id="new-budget" class="field-input" value="$35 limit" />
              </div>
            </div>
            <div>
              <label class="field-label" for="new-admin-passcode">Organizer Passcode *</label>
              <input
                id="new-admin-passcode"
                type="password"
                class="field-input"
                required
                minlength="3"
                placeholder="Passcode so only you can assign names"
              />
            </div>
            <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px">
              <button type="button" class="btn-ghost" id="btn-cancel-new-modal">Cancel</button>
              <button type="submit" class="btn-pine">Create Group →</button>
            </div>
          </form>
        </div>
      </div>
    `;

    const closeNew = () => {
      state.newModalOpen = false;
      renderOverlays();
    };
    overlayRoot.querySelector('#btn-close-new-modal')?.addEventListener('click', closeNew);
    overlayRoot.querySelector('#btn-cancel-new-modal')?.addEventListener('click', closeNew);
    overlayRoot.querySelector('#new-modal-backdrop')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeNew();
    });

    overlayRoot.querySelector('#form-new-exchange')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = (overlayRoot.querySelector('#new-title') as HTMLInputElement).value.trim();
      const exchange_date = (overlayRoot.querySelector('#new-date') as HTMLInputElement).value.trim();
      const budget = (overlayRoot.querySelector('#new-budget') as HTMLInputElement).value.trim();
      const admin_passcode = (
        overlayRoot.querySelector('#new-admin-passcode') as HTMLInputElement
      ).value.trim();

      try {
        const res = await api.createExchange({
          title,
          exchange_date,
          budget,
          admin_passcode,
        });
        setStoredAdminToken(res.exchange.slug, res.admin_token);
        state.newModalOpen = false;
        await loadExchangeList();
        await loadExchangeDetail(res.exchange.slug);
        syncUrl();
        render();
        showToast('Group created! Share this link so friends can sign up.');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not create group', true);
      }
    });
    return;
  }

  overlayRoot.innerHTML = '';
}

function syncCanvas(): void {
  const canvas = document.getElementById('village-canvas') as HTMLCanvasElement | null;
  if (!canvas || !state.exchange) return;

  if (!villageCanvas || mountedCanvasEl !== canvas) {
    destroyVillageCanvas();
    mountedCanvasEl = canvas;
    villageCanvas = new WinterVillageCanvas(canvas, {
      onSelectParticipant: (id) => {
        state.selectedParticipantId = id;
        renderMain();
        const row = document.getElementById(`person-row-${id}`);
        row?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      },
    });
  }

  villageCanvas.setState(
    state.exchange.village_seed,
    state.participants,
    state.selectedParticipantId,
    state.snowEnabled,
  );
}

function bindMainEvents(): void {
  const switcher = document.getElementById('exchange-switcher') as HTMLSelectElement | null;
  switcher?.addEventListener('change', async () => {
    if (!switcher.value) return;
    state.selectedParticipantId = null;
    await loadExchangeDetail(switcher.value);
    syncUrl();
    renderMain();
  });

  document.getElementById('btn-new-exchange')?.addEventListener('click', () => {
    state.newModalOpen = true;
    renderOverlays();
  });

  document.getElementById('btn-copy-invite')?.addEventListener('click', () => {
    const shareUrl = `${window.location.origin}/exchange/${encodeURIComponent(state.activeSlug)}`;
    copyText(shareUrl, 'group invite link');
  });

  document.getElementById('btn-reseed')?.addEventListener('click', async () => {
    if (!state.exchange) return;
    try {
      const { exchange } = await api.reseedVillage(state.exchange.slug);
      state.exchange = exchange;
      syncCanvas();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not regrow village', true);
    }
  });

  document.getElementById('btn-toggle-exclusions')?.addEventListener('click', () => {
    state.exclusionsOpen = !state.exclusionsOpen;
    renderMain();
  });

  document.getElementById('btn-toggle-drawn-admin')?.addEventListener('click', () => {
    state.adminDrawnMenuOpen = !state.adminDrawnMenuOpen;
    renderMain();
  });

  document.querySelectorAll<HTMLElement>('[data-pick-scarf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.signupScarf = btn.dataset.pickScarf as ScarfColor;
      document.querySelectorAll<HTMLElement>('[data-pick-scarf]').forEach((el) => {
        el.classList.toggle('is-selected', el.dataset.pickScarf === state.signupScarf);
      });
    });
  });

  // Self-signup
  document.getElementById('form-self-signup')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.exchange) return;
    const nameEl = document.getElementById('signup-name') as HTMLInputElement;
    const pinEl = document.getElementById('signup-pin') as HTMLInputElement;
    const wishesEl = document.getElementById('signup-wishes') as HTMLInputElement;
    const cabinEl = document.getElementById('signup-cabin') as HTMLInputElement;

    const name = nameEl.value.trim();
    const pin = pinEl.value.trim();
    const wishes = wishesEl.value.trim();
    const cabin = cabinEl.value.trim();

    try {
      const { participant } = await api.signUpParticipant(state.exchange.slug, {
        name,
        pin,
        wishes,
        cabin,
        notes: '',
        scarf_color: state.signupScarf,
      });
      nameEl.value = '';
      pinEl.value = '';
      wishesEl.value = '';
      cabinEl.value = '';
      await loadExchangeList();
      await loadExchangeDetail(state.exchange.slug);
      state.selectedParticipantId = participant.id;
      renderMain();
      showToast(`Signed up as ${participant.name}! Remember your PIN for draw day.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not sign up', true);
    }
  });

  // Individual check match with PIN
  document.getElementById('form-check-match')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.exchange) return;
    const personSelect = document.getElementById('check-person-id') as HTMLSelectElement;
    const pinInput = document.getElementById('check-pin') as HTMLInputElement;
    const participant_id = Number(personSelect.value);
    const pin = pinInput.value.trim();
    pinInput.value = '';

    if (!participant_id || !pin) return;
    try {
      const res = await api.checkParticipantPin(state.exchange.slug, {
        participant_id,
        pin,
      });
      await openSlipModal(res.claim_token);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Incorrect PIN', true);
    }
  });

  // Admin draw & reset actions
  const runDrawHandler = async () => {
    if (!state.exchange) return;
    try {
      await api.drawExchange(state.exchange.slug);
      state.exclusionsOpen = false;
      state.adminDrawnMenuOpen = false;
      await loadExchangeList();
      await loadExchangeDetail(state.exchange.slug);
      renderMain();
      showToast('Secret Santas assigned! Everyone can now check with their own PIN.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not assign Secret Santas', true);
    }
  };

  document.getElementById('btn-assign-names')?.addEventListener('click', runDrawHandler);
  document.getElementById('btn-redraw-names')?.addEventListener('click', runDrawHandler);

  document.getElementById('btn-reopen-signups')?.addEventListener('click', async () => {
    if (!state.exchange) return;
    try {
      await api.resetDraw(state.exchange.slug);
      state.adminDrawnMenuOpen = false;
      await loadExchangeList();
      await loadExchangeDetail(state.exchange.slug);
      renderMain();
      showToast('Signups re-opened and previous assignments cleared.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not re-open signups', true);
    }
  });

  // Exclusions (admin-only)
  document.getElementById('form-add-exclusion')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.exchange) return;
    const participant_a_id = Number(
      (document.getElementById('ex-person-a') as HTMLSelectElement).value,
    );
    const participant_b_id = Number(
      (document.getElementById('ex-person-b') as HTMLSelectElement).value,
    );
    const reason = (document.getElementById('ex-reason') as HTMLInputElement).value.trim();
    try {
      const res = await api.addExclusion(state.exchange.slug, {
        participant_a_id,
        participant_b_id,
        reason,
      });
      state.exclusions = res.exclusions;
      renderMain();
      showToast('Added exclusion rule');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add rule', true);
    }
  });

  document.querySelectorAll<HTMLElement>('[data-remove-exclusion]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.removeExclusion);
      if (!id || !state.exchange) return;
      try {
        await api.deleteExclusion(state.exchange.slug, id);
        await loadExchangeDetail(state.exchange.slug);
        renderMain();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not remove rule', true);
      }
    });
  });

  document.querySelectorAll<HTMLElement>('[data-remove-person]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.removePerson);
      if (!id || !state.exchange) return;
      try {
        await api.deleteParticipant(state.exchange.slug, id);
        await loadExchangeList();
        await loadExchangeDetail(state.exchange.slug);
        renderMain();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not remove person', true);
      }
    });
  });

  document.querySelectorAll<HTMLElement>('[data-focus-villager]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedParticipantId = Number(btn.dataset.focusVillager);
      renderMain();
    });
  });

  document.querySelectorAll<HTMLElement>('[data-pin-person]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.pinPerson);
      const person = state.participants.find((p) => p.id === id) ?? null;
      if (person) {
        state.pinPromptPerson = person;
        renderOverlays();
      }
    });
  });

  // Footer organizer unlock / lock
  document.getElementById('btn-open-admin-login')?.addEventListener('click', () => {
    state.adminLoginOpen = true;
    renderMain();
    (document.getElementById('admin-passcode-input') as HTMLInputElement | null)?.focus();
  });

  document.getElementById('btn-cancel-admin-login')?.addEventListener('click', () => {
    state.adminLoginOpen = false;
    renderMain();
  });

  document.getElementById('form-admin-login')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.exchange) return;
    const input = document.getElementById('admin-passcode-input') as HTMLInputElement;
    const passcode = input.value.trim();
    input.value = '';
    try {
      const res = await api.adminAuth(state.exchange.slug, passcode);
      setStoredAdminToken(state.exchange.slug, res.admin_token);
      state.adminLoginOpen = false;
      await loadExchangeDetail(state.exchange.slug);
      renderMain();
      showToast('Organizer controls unlocked');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Incorrect organizer passcode', true);
    }
  });

  document.getElementById('btn-lock-admin')?.addEventListener('click', async () => {
    if (!state.exchange) return;
    clearStoredAdminToken(state.exchange.slug);
    await loadExchangeDetail(state.exchange.slug);
    renderMain();
    showToast('Organizer mode locked');
  });
}

window.addEventListener('keydown', (e) => {
  if (
    e.key === 'Escape' &&
    (state.slipModalOpen || state.newModalOpen || state.pinPromptPerson !== null)
  ) {
    state.slipModalOpen = false;
    state.newModalOpen = false;
    state.pinPromptPerson = null;
    state.revealedPass = null;
    renderOverlays();
  }
});

let booted = false;

async function boot(): Promise<void> {
  const parsed = parseRoute(window.location.pathname);
  await loadExchangeList();

  if (parsed.mode === 'standalone_slip' && parsed.claimToken) {
    state.mode = 'standalone_slip';
    state.activeClaimToken = parsed.claimToken;
    await loadStandaloneSlip(parsed.claimToken);
    return;
  }

  state.mode = 'home';
  const targetSlug =
    parsed.slug && state.exchanges.some((e) => e.slug === parsed.slug)
      ? parsed.slug
      : state.exchanges[0]?.slug;

  if (targetSlug) await loadExchangeDetail(targetSlug);
  booted = true;
  syncUrl(true);
  render();
}

window.addEventListener('popstate', () => {
  boot();
});

boot();
