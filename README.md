# AI Schedule Finder

Live: https://better-when2meet.findatime.workers.dev

Groups work out meeting times in a group chat. Paste the chat and the app sets up the event for you: who is in it, which days, and when each person can meet. Then everyone checks their own times.

## How it works

- **Reader agent.** Claude on Amazon Bedrock reads the pasted chat and sets up the event by calling the app's own MCP tools (`/mcp`).
- **Checker agent.** A separate agent reviews the reader's work and sends back anything it got wrong.
- **Guardrails in code, not the model.** Every time must quote the chat word for word. Dates must be real and upcoming. Vague times are marked unclear, never guessed. Nothing counts as confirmed until each person checks it.
- **AWS.** Both agents run on AWS Lambda under a least-privilege IAM role.
- **Web app.** A Cloudflare Worker with a D1 database, in TypeScript throughout.

In test chats with planted mistakes, the checker caught 20 of 20.

## Layout

- `src/`: the Worker, API and MCP server
- `aws/agent/`: the reader and checker agents (Lambda)
- `client/`, `public/`: the page
- `shared/`: code shared by the page and the Worker
- `tests/`: unit tests (Vitest), browser tests (Playwright), sample chats
- `DESIGN.md`, `THEMES.md`: design notes

## Run it

```
npm install
npm run typecheck
npm test
npm run dev
```
