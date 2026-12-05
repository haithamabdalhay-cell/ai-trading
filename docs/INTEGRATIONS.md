# Integrations & Phase 0 Baseline

## Baseline Status (Before Modifications)
- **TypeScript (`npm run lint`)**: Passes with 0 errors.
- **Frontend Build (`npm run build`)**: Passes cleanly (`dist/` generated).
- **Backend Server (`server.ts`)**: Starts on `PORT` (default `3000`), serves `GET /api/state` (200 OK, XAUUSD default, 5 seeded history runs) and static frontend (`/`).
- **Missing / Not Yet Implemented**:
  - Unified structured logger with automatic secret redaction and persistent storage.
  - Service health monitor (`GET /api/health`, `GET /api/logs`, per-service re-check).
  - System Monitoring dashboard tab.
  - Interactive `lightweight-charts` viewport-preserving chart with validated analysis levels layer.
  - Server-side Telegram alert engine with numeric gating conditions & persistent deduplication.
  - One-click Telegram summary copy (AR/EN) & optional confirmed direct send.

## Integrations Specification

| Service | Endpoint / URL | Auth Method | Expected Response Shape | Health Check Endpoint |
| --- | --- | --- | --- | --- |
| **MT5 Feed** | Local push `POST /api/mt5/ingest` or pull `POST /api/mt5/fetch-url` | None (local EA push) / URL fetch | `{ schema_version, broker, utc_timestamp, commodities: { [symbol]: { meta, candles_data, ... } } }` | Local freshness & schema validation on stored payload (`lastIngestedAt` vs `utc_timestamp`) |
| **Gemini AI** | `https://generativelanguage.googleapis.com/v1beta/models` (via `@google/genai`) | API Key (`GEMINI_API_KEY`) | `{ models: [...] }` / structured JSON committee output | `GET https://generativelanguage.googleapis.com/v1beta/models?key=<GEMINI_API_KEY>` (timeout 6s, key redacted in logs) |
| **Telegram Bot** | `https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/sendMessage` | Bot Token in URL (`TELEGRAM_BOT_TOKEN`) + `TELEGRAM_CHAT_ID` | `{ ok: true, result: { ... } }` | `GET https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/getMe` (timeout 6s, token redacted) |
| **API1** | Configured via `API1_URL` | `API1_AUTH_TYPE` (`none` \| `bearer` \| `header` \| `query`) + `API1_AUTH_HEADER` + `API1_API_KEY` | HTTP 2xx JSON/text response | `API1_HEALTH_URL` (fallback to `API1_URL`, read-only `GET`, timeout 6s) |
| **API2** | Configured via `API2_URL` | `API2_AUTH_TYPE` (`none` \| `bearer` \| `header` \| `query`) + `API2_AUTH_HEADER` + `API2_API_KEY` | HTTP 2xx JSON/text response | `API2_HEALTH_URL` (fallback to `API2_URL`, read-only `GET`, timeout 6s) |
| **Storage** | Local JSON store (`data/store.json`) + rotating JSONL logs (`data/logs/system.jsonl`) + alert state (`data/alerts-state.json`) | Local filesystem permissions | Valid JSON object / JSONL entries | Read/write probe on `data/` directory and JSON parse check |
