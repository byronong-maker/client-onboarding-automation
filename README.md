# Client Onboarding Automation

One form submission onboards a new client automatically. It sets up the Slack channel, Drive folder, ClickUp delivery plan and welcome email, writes an AI strategy PDF, and builds a one-click website mockup link.

Built in **Google Apps Script** with no paid automation platform (no Zapier, no Make) and no recurring fees. Every service it uses has a free tier.

> This is a demo build for a fictional agency, "Northlight Studio". I built and run a production version of the same architecture for a marketing agency. That code and its client data stay private.

## What happens when a client submits the form

```mermaid
flowchart LR
    A[Google Form<br/>intake answers] --> B[Apps Script<br/>onFormSubmit]
    B --> C[Slack<br/>private channel + kickoff post]
    B --> D[Google Drive<br/>client folder from template]
    B --> E[ClickUp<br/>14-task plan with due dates]
    B --> F[Gmail<br/>welcome email]
    B --> G[Gemini API<br/>Growth Snapshot]
    G --> H[Google Docs<br/>markdown to PDF]
    H --> I[Gmail<br/>snapshot emailed to client]
    G --> J[Lovable<br/>Build-with-URL mockup link]
    J --> E
    B --> K[Sheets<br/>Client Tracker row]
```

1. **Slack**: creates a private project channel, invites the team, posts a kickoff summary and bookmarks the Drive folder and ClickUp plan.
2. **Google Drive**: copies a template folder structure for the client and shares it with them.
3. **ClickUp**: creates a list with a 14-step delivery playbook, each task dated from the submission day.
4. **Welcome email**: booking link, folder link, and what to expect next.
5. **Growth Snapshot**: sends every intake answer to Gemini with strict grounding rules (no invented numbers or testimonials, inferences labeled). The result is rendered to a formatted PDF, saved to the client folder and emailed to the client.
6. **Website mockup**: builds a Lovable "Build with URL" link from the answers plus the snapshot and drops it into ClickUp as an internal task. One click builds a first-draft site.
7. **Tracker**: logs every link plus an `OK` / `PARTIAL` status and any errors.

## Engineering notes

Problems I hit and solved while building this:

- **Thinking models return more than text.** Newer models can return "thought" parts alongside the answer. The parser keeps only real answer text. Reading the first part blindly returned empty output and crashed the PDF step.
- **Markdown to a real document.** Google Docs doesn't render markdown, so `renderMarkdown_()` converts headings, bullets, numbered lists, `**bold**`, callouts and markdown tables into native Docs elements before exporting to PDF.
- **Numbered lists restart after sub-headings.** Docs restarts numbering whenever a heading interrupts a list. Items are anchored to one list ID per section so "Problem #7" in a later table still points at the right item.
- **Run-on lists.** The model sometimes writes "...done. 2. Next item" on one line. A regex splits these back out before rendering.
- **Free-tier rate limits.** Gemini calls retry with backoff on 429/503, then fall back to a lighter model. If a model rejects the thinking setting, the call retries without it.
- **One failure doesn't stop the rest.** Each step runs in its own try/catch. If ClickUp is down, Slack, Drive and email still happen, and the tracker row shows exactly what failed.
- **Forgiving form matching.** Headers are matched loosely (case and extra spaces ignored), so a stray space in a form question doesn't blank out a field.
- **No secrets in code.** API tokens live in Script Properties. `checkConfig()` validates every ID and token, and makes a tiny live AI call before anything runs for real.

## Tech

Google Apps Script (V8), Google Forms, Sheets, Drive, Docs, Gmail, Slack Web API, ClickUp API v2, Gemini API, Lovable Build-with-URL.

## Files

- `Code.gs`: the whole automation
- `appsscript.json`: manifest with the OAuth scopes it needs
- `SETUP.md`: step-by-step setup on free accounts, plus the test order

## Testing

Run these from the Apps Script editor in this order:

1. `checkConfig()` checks tokens, folder IDs and the AI connection
2. `testSnapshotOnly()` generates only the AI PDF for a fake client into a `TEST ONLY` folder (the cheapest way to tune the prompt)
3. `testRun()` runs the full pipeline with a fake client; emails go to you as drafts
4. `installTrigger()` goes live on real form submissions

---

Built by Byron Ong, AI Automation & Web Developer.
