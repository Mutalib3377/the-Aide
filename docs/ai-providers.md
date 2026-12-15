# Choosing the AI service

Lunga can run on Claude or on any service that uses the OpenAI request format: Google Gemini, Groq,
xAI (Grok), DeepSeek, OpenRouter, OpenAI, or a model on your own machine (Ollama). You switch by changing a
few lines in `.env` and restarting. No code changes, and nothing in the database depends on the choice:
emails, drafts and chat history carry on as they were.

## The settings

| Setting | What it is |
|---|---|
| `AI_PROVIDER` | `claude` (the default), `gemini`, `groq`, `xai`, `deepseek`, `openrouter`, `openai`, `ollama` or `custom` |
| `ANTHROPIC_API_KEY` | Your Claude key (only for `claude`) |
| `AI_API_KEY` | The key for any other service |
| `AI_MODEL` | The model that drafts replies, writes minutes and answers chat. Required for anything but `claude` |
| `AI_MODEL_FAST` | Optional. A cheaper model for sorting email, which runs the most. Defaults to `AI_MODEL` |
| `AI_BASE_URL` | Only for `custom`: the service's address, ending in `/v1` |
| `AI_MAX_OUTPUT_TOKENS` | Optional. The longest answer to ask for (default 8192). Lower it if a service complains |

Model names change often, so copy the current name from the service's own model list.

Example, Groq:
```
AI_PROVIDER=groq
AI_API_KEY=gsk_...
AI_MODEL=<a model from console.groq.com/docs/models>
```

Switching back to Claude later:
```
AI_PROVIDER=claude
ANTHROPIC_API_KEY=sk-ant-...
```
then `docker compose up -d` on the server (or restart `pnpm dev` locally). On a server, `.env` is in the Lunga folder.

## Before you pick one: your users' email

Lunga sends your users' emails to the AI service. Two things matter more than price:

1. **Does the service train on what you send?** Many free tiers do. Google's own terms say the free Gemini
   tier uses what you send to improve its products and that human reviewers may read it. The paid tier doesn't.
2. **Google's rules for Gmail data.** To use Gmail data, Lunga must follow Google's "Limited Use" rules.
   Those rules don't allow Gmail data to be used to train general AI models or read by people who don't need to.
   Sending real users' mail to a service that trains on it puts the app's Google access at risk.

So for **real users' email**, use a service or tier that doesn't train on your data (check its terms;
paid tiers usually don't). A free tier that trains is fine for trying Lunga on your own test inbox, or with
demo mode.

## What works without Claude

Everything that sorts, reads and drafts works with any service: email sorting, promises, drafts, minutes,
the morning brief, weekly review, bills, trips, deliveries, Ask Lunga, Memory, Arrange.

- **Photos (Snap)** need a model that can read pictures. Many can; check the model's page.
- **Quality**: smaller and free models make more mistakes in sorting and write flatter drafts. Every draft
  still waits for approval, so a mistake costs a click, not an embarrassing email.
- **Rate limits**: free tiers allow few requests a day. When Lunga hits the limit it stops and picks up where it
  left off on the next pass, so no email is skipped. Lunga sorts 15 emails per request to save requests.
- Claude-only extras (prompt caching, automatic fallback when the main model declines) are simply not
  used on other services.

## Checking it works

After changing the settings, the worker's first log line names the service and model (`docker compose logs worker | head`).
Then open Ask Lunga and ask something simple ("what's on my calendar tomorrow?").
If a service rejects the request, the error is shown in the chat and in the worker log.
