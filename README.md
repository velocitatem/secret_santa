# Yule — Secret Santa

A calm, truly secret Secret Santa webapp built with **Bun**, **SQLite (`bun:sqlite`)**, **HTML5 Canvas**, and **zero external runtime dependencies**.

## How the Secret Flow Works

1. **Organizer Creates a Group**: Set the group name, date, budget, and an organizer passcode (`+ New Group`), then copy and share the invite link (`/exchange/:slug`).
2. **Each Person Signs Up Individually**: Friends enter their own name, pick a secret PIN (hashed with salted `scrypt`), and optionally add gift wishes and choose a scarf color. Each participant joins the animated snowy pixel village.
3. **App Assigns Secret Santas**: Once everyone has signed up, the organizer clicks **Assign Secret Santas**. The server computes a valid constrained derangement and keeps all pairings sealed — even the organizer cannot view anyone else's match.
4. **Everyone Checks Individually**: Each person selects their name, enters their personal PIN, and tears open their private 2-part **Perforated Gift Slip** (with a scannable SVG QR link `/pass/:claimToken`, inline wishlist editor, and gift readiness toggles).

## Quick Start

```bash
# Build client bundle (public/app.js)
bun run build

# Run automated tests (matcher, QR SVG encoder, API & PIN secrecy)
bun test

# Start the server (tries port 3000, falling back to 3007-3009 if occupied)
bun run start
```

## Deploy on Dokploy (via GitHub)

### Option A: Docker Compose (Recommended)
1. In **Dokploy**, create a new **Compose** service connected to your GitHub repository (`docker-compose.yml`).
2. Add a Domain pointing to service **`yule`** on **Container Port `3000`**.
3. *(Optional)* In Environment Variables, set `SEED_DEMO=false` to start with an empty database without the demo group.
4. SQLite data persists automatically across redeploys in the named volume `yule-data` (`/app/data`).

### Option B: Application (Dockerfile)
1. Create an **Application** in Dokploy from your GitHub repo with Build Type **`Dockerfile`**.
2. Set **Container Port** to **`3000`**.
3. Mount a persistent volume at **`/app/data`** so `secretsanta.sqlite` survives container rebuilds.

### Running Locally with Docker Compose
`docker-compose.yml` uses `expose: ["3000"]` to avoid colliding with Dokploy's own port `3000`. To expose it directly on your local machine, uncomment `# ports: ["3007:3000"]` or run:

```bash
docker compose up --build
```

## Demo Group (`pinecone-2026`)

- Open `/` to explore **Pinecone Street Secret Santa** (6 friends already signed up).
- Try signing up with your own name and PIN, unlock organizer controls with passcode **`winter`**, or check any demo participant's slip with PIN **`1225`**.
