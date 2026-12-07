import { ICON_COPY, ICON_SCISSORS, renderVillagerSpriteSvg } from './icons.ts';
import type { GiftStatus, PassResponse, PassRevealResponse } from '../shared/types.ts';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface SlipCallbacks {
  onTearReveal: (claimToken: string) => void;
  onHideMatch: () => void;
  onUpdateStatus: (claimToken: string, status: GiftStatus) => void;
  onSaveWishes: (claimToken: string, wishes: string, notes: string) => void;
  onCopyUrl: (url: string) => void;
  onClose?: () => void;
}

export function renderGiftSlip(
  container: HTMLElement,
  opts: {
    passData: PassResponse | null;
    revealed: PassRevealResponse | null;
    loading: boolean;
    error: string | null;
    editingWishes: boolean;
    showClose: boolean;
    onToggleEditWishes: () => void;
    callbacks: SlipCallbacks;
  },
): void {
  const { passData, revealed, loading, error, editingWishes, showClose, callbacks } = opts;

  if (loading && !passData) {
    container.innerHTML = `<div class="slip-loading">Unfolding your gift slip…</div>`;
    return;
  }

  if (error || !passData) {
    container.innerHTML = `
      <div class="gift-slip">
        <div class="slip-stub slip-stub-top">
          <div class="slip-meta-row">
            <span><span class="berry-dot"></span> YULE · SECRET SANTA</span>
            ${showClose ? '<button type="button" class="icon-close-btn" id="btn-close-slip" aria-label="Close">✕</button>' : ''}
          </div>
          <p class="slip-muted-msg">${escapeHtml(error || 'Gift slip not found.')}</p>
        </div>
      </div>
    `;
    container.querySelector('#btn-close-slip')?.addEventListener('click', () => callbacks.onClose?.());
    return;
  }

  const { claim_token, exchange, holder, is_drawn, total_count, qr_svg, pass_url } = passData;
  const slipPos = `${String(holder.pass_number).padStart(2, '0')} / ${String(
    Math.max(total_count, 1),
  ).padStart(2, '0')}`;
  const isTorn = revealed !== null;

  const wishesSection = editingWishes
    ? `
      <form id="slip-wishes-form" class="slip-edit-form">
        <input
          id="slip-wishes-input"
          class="field-input"
          value="${escapeHtml(holder.wishes)}"
          placeholder="Your gift wishes…"
        />
        <input
          id="slip-notes-input"
          class="field-input"
          value="${escapeHtml(holder.notes)}"
          placeholder="Allergies or delivery notes…"
        />
        <div class="slip-edit-actions">
          <button type="button" class="btn-ghost" id="btn-cancel-slip-wishes">Cancel</button>
          <button type="submit" class="btn-pine">Save</button>
        </div>
      </form>
    `
    : `
      <div class="slip-wishes-row">
        <div>
          <span class="slip-label">Your wishes:</span>
          <span class="hand-text">${escapeHtml(holder.wishes || 'Anything thoughtful')}</span>
          ${holder.notes ? `<span class="slip-note-inline">(${escapeHtml(holder.notes)})</span>` : ''}
        </div>
        <button type="button" class="link-btn" id="btn-edit-slip-wishes">Edit</button>
      </div>
    `;

  let bottomContent = '';
  if (!is_drawn) {
    bottomContent = `
      <p class="slip-muted-msg">
        Names haven't been assigned yet for <strong>${escapeHtml(exchange.title)}</strong>.
        Once the organizer starts the draw, come back and check with your PIN or this private link.
      </p>
    `;
  } else if (!revealed) {
    bottomContent = `
      <div class="slip-seal-area">
        <p class="slip-privacy-hint">Make sure nobody is peeking at your screen before opening.</p>
        <button type="button" class="btn-tear-slip" id="btn-tear-slip">
          ${ICON_SCISSORS}
          <span>Tear Slip to Reveal Your Match</span>
        </button>
      </div>
    `;
  } else {
    const rec = revealed.recipient;
    bottomContent = `
      <div class="slip-match-block">
        <div class="slip-kicker">YOU ARE GIFTING TO</div>
        <div class="slip-match-head">
          <div>
            <div class="slip-match-name">${escapeHtml(rec.name)}</div>
            ${rec.cabin ? `<div class="slip-match-cabin">${escapeHtml(rec.cabin)}</div>` : ''}
          </div>
          <div class="sprite-badge">
            ${renderVillagerSpriteSvg(rec.avatar_seed, rec.scarf_color, 30)}
          </div>
        </div>

        <div class="slip-match-wishes">
          <div class="slip-kicker">THEIR WISHLIST</div>
          <div class="hand-text-lg">${escapeHtml(rec.wishes || 'Surprise me — something thoughtful or homemade')}</div>
          ${rec.notes ? `<div class="slip-match-note">Note: ${escapeHtml(rec.notes)}</div>` : ''}
        </div>

        <div class="slip-progress-bar">
          <div class="slip-status-group">
            <span class="slip-kicker" style="margin:0 4px 0 0">MY GIFT:</span>
            <button type="button" class="pill-toggle ${holder.gift_status === 'plotting' ? 'is-active' : ''}" data-slip-status="plotting">Plotting</button>
            <button type="button" class="pill-toggle ${holder.gift_status === 'wrapped' ? 'is-active' : ''}" data-slip-status="wrapped">Wrapped</button>
            <button type="button" class="pill-toggle ${holder.gift_status === 'under_tree' ? 'is-active' : ''}" data-slip-status="under_tree">Under Tree</button>
          </div>
          <button type="button" class="link-btn" id="btn-hide-match">Fold back up</button>
        </div>
      </div>
    `;
  }

  container.innerHTML = `
    <div class="gift-slip ${isTorn ? 'is-torn' : ''}">
      <div class="slip-stub slip-stub-top">
        <div class="slip-meta-row">
          <span><span class="berry-dot"></span> YULE · SECRET SANTA</span>
          <div class="slip-meta-right">
            <span>SLIP ${escapeHtml(slipPos)}</span>
            ${showClose ? '<button type="button" class="icon-close-btn" id="btn-close-slip" aria-label="Close">✕</button>' : ''}
          </div>
        </div>

        <div class="slip-holder-row">
          <div class="slip-holder-info">
            <div class="slip-kicker">PRIVATE SLIP FOR</div>
            <div class="slip-holder-name-line">
              ${renderVillagerSpriteSvg(holder.avatar_seed, holder.scarf_color, 28)}
              <h2 class="slip-holder-name">${escapeHtml(holder.name)}</h2>
            </div>
            <div class="slip-exchange-line">
              ${escapeHtml(exchange.title)} · ${escapeHtml(exchange.exchange_date)} · ${escapeHtml(exchange.budget)}
            </div>
          </div>

          <div class="slip-qr-col">
            <div class="slip-qr-frame">${qr_svg}</div>
            <button type="button" class="link-btn slip-copy-link" id="btn-copy-slip-url">
              ${ICON_COPY} <span>Copy private link</span>
            </button>
          </div>
        </div>

        ${wishesSection}
      </div>

      <div class="slip-perforation" aria-hidden="true"></div>

      <div class="slip-stub slip-stub-bottom">
        ${bottomContent}
      </div>
    </div>
  `;

  container.querySelector('#btn-close-slip')?.addEventListener('click', () => callbacks.onClose?.());
  container.querySelector('#btn-copy-slip-url')?.addEventListener('click', () => {
    callbacks.onCopyUrl(pass_url);
  });
  container.querySelector('#btn-tear-slip')?.addEventListener('click', () => {
    callbacks.onTearReveal(claim_token);
  });
  container.querySelector('#btn-hide-match')?.addEventListener('click', () => {
    callbacks.onHideMatch();
  });
  container.querySelector('#btn-edit-slip-wishes')?.addEventListener('click', () => {
    opts.onToggleEditWishes();
  });
  container.querySelector('#btn-cancel-slip-wishes')?.addEventListener('click', () => {
    opts.onToggleEditWishes();
  });
  container.querySelector('#slip-wishes-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const wishes =
      (container.querySelector('#slip-wishes-input') as HTMLInputElement | null)?.value ?? '';
    const notes =
      (container.querySelector('#slip-notes-input') as HTMLInputElement | null)?.value ?? '';
    callbacks.onSaveWishes(claim_token, wishes, notes);
  });
  container.querySelectorAll<HTMLButtonElement>('[data-slip-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextStatus = btn.dataset.slipStatus as GiftStatus;
      callbacks.onUpdateStatus(claim_token, nextStatus);
    });
  });
}
