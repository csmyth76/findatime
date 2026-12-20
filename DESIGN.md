# Design: create an event from a message thread

## Problem

Groups already work out times in a text thread. Someone then has to read it, work out who can meet when, and enter it all by hand.

## What it does

Paste the thread, or type a sentence like "Sam can do Tuesday after 5, I'm out Thursday." The app works out who can meet when, the organizer confirms it, and the event is created with everyone's times filled in.

## Flow

1. **Paste.** The page sends the text and today's date to `POST /api/parse`.
2. **Read.** One model call returns the event name, meeting length, and each person's times, each with the message it came from.
3. **Check.** Code, not the model, confirms that each quote is in the pasted text, each date is real and upcoming, and each time fits a 30-minute slot. Anything that fails is marked unclear.
4. **Confirm.** The organizer sees each person's times beside the quoted message, fixes mistakes and settles anything unclear.
5. **Create.** The app creates the event and saves each person's times the way it does today.

## Rules for reading a thread

- A later message from the same person replaces an earlier one.
- Vague times ("maybe later in the week") are marked unclear, never guessed.
- If someone says only when they can't meet, they show as free the rest of the time, flagged for the organizer to confirm.
- Someone who gives no times is listed with none.

## Pieces

| Piece | Choice |
|---|---|
| Hosting and data | The existing Cloudflare Worker and D1 database |
| Language | TypeScript throughout: Worker, page and tests |
| Model | Claude Haiku 5.5 on Amazon Bedrock, with output held to a fixed JSON format. Fallback: Claude's own API |
| New endpoint | `POST /api/parse`. It saves nothing from the thread |
| New table | `usage`: day, hashed visitor, count |
| Best times | Moved from the browser into shared code, so the page and MCP give the same answer |
| MCP server | `/mcp` on the same Worker |

## MCP tools

- `create_event`: name, dates, time range, meeting length. Returns the link.
- `add_availability`: event, person, times.
- `get_best_times`: ranked times, naming who's missing.

The person's own AI reads the thread and calls these, so MCP use costs us no model calls.

## Patterns used

Prompt chaining with a code check, human in the loop, and tool calling through MCP. Not multi-agent: reading one thread is one job.

## Cost and safety

- **Limits:** 5 pastes per visitor per day, 100 per day in total, 10,000 characters per paste. At the limit, the page says so and the normal grid still works.
- **Cost:** about $0.002 per paste, so at most about $6 a month. Estimated from Claude's own API prices; Bedrock's may differ.
- **Privacy:** the pasted text goes to the model and isn't stored or logged.
- **Prompt injection:** the pasted text is untrusted. The model has no tools, can only fill in the JSON format, and nothing is created until a person confirms.
- **Key:** stored as a Cloudflare secret, never in the code, and limited to this one model.

## Testing

10 made-up threads with known answers: clear times, vague times, changed minds, "can't" only, relative dates, several people, and an injection attempt. The score is the share of people whose times come out right. Go-live bar: 9 of 10 threads fully right, and no vague time guessed.

## Not included

Accounts, calendar sync, group credits and feedback.

## To check first

That the Bedrock client runs inside a Cloudflare Worker. If it doesn't, use the fallback.
