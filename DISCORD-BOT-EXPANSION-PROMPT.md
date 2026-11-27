# Buildcord / Cendria Discord bot expansion prompt

You are upgrading the **existing Cendria Discord bot**, not creating a separate bot. Keep its current Discord application, server, authentication model, Cendria API gateway, and existing message handler. Read the full Cendria project before changing anything. Preserve all existing working features.

## Main goal
Make the bot a useful Cendria assistant that can answer questions about the app, explain financial concepts, inspect the app's verified service/feature status, review the Cendria interface when a real browser/screenshot integration is available, and collect product feedback in Discord.

## Required commands
Register real Discord slash commands (and retain `!cendria` prefix aliases where practical):

- `/cendria help` — full command guide and examples.
- `/cendria ask question:` — ask the shared Cendria AI; support follow-up context per user/channel.
- `/cendria status` — call the authenticated Cendria status endpoint and show database, email, Discord OAuth, AI and market-data configuration plus account/report/watchlist counts. Label configured vs actually reachable accurately.
- `/cendria review area:` — review dashboard, navigation, portfolio, markets, research, accessibility, mobile layout or onboarding. If a browser/screenshot tool is connected, inspect the live app and cite observed elements. Otherwise state clearly that the review is based only on API metadata and available source code; never pretend to have visually browsed it.
- `/cendria feedback message:` — accept product feedback, classify severity/category, acknowledge it, and send it to the configured feedback destination or create a clearly identified pending item. Never claim it was saved unless persistence succeeded. Avoid exposing email addresses or private account data in public channels.
- `/cendria portfolio` — explain holdings, allocation, user-entered figures and calculation limitations.
- `/cendria markets` — explain watchlists, market-data provider status, quote source/timestamp and delays.
- `/cendria research ticker_or_topic:` — provide sourced research only when a verified data/source provider is configured; otherwise explain what is unavailable.
- `/cendria explain topic:` — explain investing and financial terminology in plain language; educational only, not personal financial advice.
- `/cendria calculate type: amount: rate: period:` — provide transparent calculator results and assumptions; validate numeric inputs.
- `/cendria report list|summary` — show only reports the requesting authenticated user is authorised to access. Do not leak another user's private reports.
- `/cendria ping` — basic bot-to-API connectivity test.

## App review behaviour
When asked to review Cendria, inspect the actual deployed app through an explicitly configured browser integration or inspect the repository files. Check visual hierarchy, responsive layout, sidebar/navigation, chart labels, empty states, forms, keyboard access, contrast, loading/error states, and whether displayed financial values have real sources. Flag fabricated/sample financial figures, misleading live-market claims, and confusing investment advice. Return: strengths, issues ranked Critical/High/Medium/Low, exact reproduction steps, recommended fixes, and a concise overall verdict. Distinguish observed facts from assumptions.

## Engineering requirements
1. Use the existing `CENDRIA_STATUS_API_URL` and private `CENDRIA_STATUS_API_KEY` secrets. Never put secrets in bot source, embeds, logs, command options, or replies.
2. Use the existing shared AI adapter for natural-language answers. Never expose provider keys or raw internal errors.
3. Add Discord command registration/deployment instructions and an idempotent command-registration script. Keep permissions least-privilege.
4. Validate Discord IDs, user input lengths, command options, and output sizes. Split long responses safely or use embeds.
5. Add per-user and per-channel cooldowns, sensible rate limits, timeout handling, retries for transient errors, and graceful API-offline messages.
6. Prevent prompt injection from user-provided feedback or content from overriding system instructions. Treat all user content as untrusted data.
7. Do not request or reveal passwords, API keys, brokerage credentials, payment details, private portfolio records, or personal data. Never execute trades or alter a user's holdings.
8. Use ephemeral replies for account-specific or potentially sensitive output. Public status output must be aggregate only.
9. Add structured logs without secrets or message contents. Add automated tests for each command, permissions, malformed input, API failures, rate limits, and Discord response length.
10. Keep all existing Cendria website APIs backwards compatible. Document every new environment variable and setup step in README.

## Completion criteria
- All slash commands are registered and respond correctly.
- Prefix commands and direct bot mentions still work.
- `/status` reflects the real API response, not hard-coded health claims.
- `/review` never claims to inspect a live page unless it actually did.
- Feedback is persisted or delivered before it is described as submitted.
- No secrets or private user data are exposed.
- Tests pass, and the README contains exact setup, invite permissions, command registration, and troubleshooting steps.

## Additional command ideas to implement after the required baseline
- `/guide section:` — explain a selected app page and where to find its controls.
- `/feature name:` — explain a Cendria feature and its current availability.
- `/bug steps:` — structure a bug report with page, reproduction steps, expected result and actual result.
- `/suggestion idea:` — assess a feature suggestion and identify dependencies.
- `/accessibility page:` — audit keyboard navigation, labels, contrast and responsive behaviour from source or browser evidence.
- `/security-check area:` — review a specified area for common security weaknesses; report findings, not guarantees.
- `/explain topic:` — explain finance terms in beginner-friendly language.
- `/compare topic_a: topic_b:` — educational comparison with assumptions and limitations.
- `/budget amount: frequency:` — build a simple user-entered budget breakdown; do not infer personal data.
- `/compound amount: rate: years:` — show compound-growth scenarios with transparent assumptions and no guaranteed returns.
- `/inflation amount: rate: years:` — estimate future purchasing-power equivalents.
- `/risk term:` — explain a risk concept without assigning a personal risk score.
- `/glossary letter:` — list glossary terms.
- `/changelog` — show verified release notes from a maintained changelog source.
- `/roadmap` — show only roadmap items explicitly published by maintainers.
- `/support` — show support instructions and official community link.
- `/privacy` — explain what the bot sends to Cendria and what it does not store.
- `/ping` — check bot-to-API connectivity.

Do not add fake market tickers, sample portfolio values presented as real, unverified uptime claims, trading execution, brokerage account access, or public disclosure of private account data. Commands that need user-specific information must be ephemeral and require authenticated account linking. Feedback must be persisted through an authenticated server endpoint before it is described as submitted.
