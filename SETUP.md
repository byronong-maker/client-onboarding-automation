# Setup Guide

Everything here is free. No credit card needed anywhere.

**What it does when a client submits the form:**
1. Creates a private Slack channel for the project and posts a kickoff summary
2. Creates a Google Drive client folder (copied from a template) and shares it with the client
3. Creates a ClickUp list with a 14-step delivery plan, with due dates
4. Emails the client a welcome message (booking link + folder link)
5. Runs their answers through Gemini to write a "Growth Snapshot", turns it into a PDF, and emails it
6. Adds a one-click "Build Lovable mockup" task to ClickUp
7. Logs everything to a "Client Tracker" tab


---

## 1. Google Form

Create a new Google Form. Add these questions **with exactly this wording** (the script matches on the first four):

| Question | Type | Required |
|---|---|---|
| Business name | Short answer | Yes |
| Your full name | Short answer | Yes |
| Email address | Short answer (email validation) | Yes |
| Current website (if any) | Short answer | No |
| What does your business do, in a sentence or two? | Paragraph | Yes |
| Who is your ideal client? | Paragraph | Yes |
| What do you sell, and what does it cost? | Paragraph | Yes |
| What problem are clients usually dealing with when they find you? | Paragraph | Yes |
| Why do clients pick you over other options? | Paragraph | Yes |
| Any results or testimonials you're proud of? | Paragraph | No |
| How do people currently find you and buy from you? | Paragraph | No |
| What's your main goal for the next 12 months? | Paragraph | Yes |
| How do you want your brand to feel? (colours, words, sites you like) | Paragraph | No |
| Who are your main competitors? | Paragraph | No |
| Anything else we should know? | Paragraph | No |

- Leave Settings > "Collect email addresses" **off** (we use our own question instead).
- Responses tab > **Link to Sheets** > create a new spreadsheet.
- Click **Publish** (top right). Forms won't accept responses until published.

## 2. Google Drive

- Make a folder called `Clients`.
- Make a folder called `_TEMPLATE - Client Project` with subfolders like `01 Brand Assets`, `02 Photos`, `03 Copy`, `04 Deliverables`.
- Open each folder and copy the ID from the URL (the part after `/folders/`).

## 3. Slack (free plan)

1. Create a free workspace at slack.com.
2. Go to api.slack.com/apps > **Create New App** > From scratch > pick your workspace.
3. **OAuth & Permissions** > Bot Token Scopes, add: `groups:write`, `chat:write`, `bookmarks:write`.
4. **Install to Workspace**, then copy the **Bot User OAuth Token** (`xoxb-...`).
5. Your member ID: click your profile picture > Profile > the three dots > **Copy member ID**.

Note: inviting clients straight into the channel (Slack Connect) only works on paid Slack. On free, the channel is your internal project hub, which is fine for the demo.

## 4. ClickUp (free plan)

1. Create a free workspace. Make a Space called `Client Delivery` and a Folder inside it called `Active Clients`.
2. Folder ID: click the folder, the URL ends with something like `/f/901234567`. That number is the ID (or use the folder's "Copy link").
3. Team ID: the first number after `app.clickup.com/` in any URL.
4. API token: avatar (bottom left) > Settings > **Apps** > Generate API token (`pk_...`).

## 5. Gemini API key (free)

1. Go to **aistudio.google.com**, sign in with your demo Google account.
2. **Get API key** > Create API key. No card needed on the free tier.
3. Free tier has rate limits (a few requests per minute). The script waits and retries if it hits one.

## 6. Lovable (free plan)

Just sign up at lovable.dev. The free plan gives a few build credits per day, enough to build a demo mockup. Nothing to configure in the script.

## 7. Apps Script

1. Open the response spreadsheet > **Extensions > Apps Script**.
2. Delete what's there, paste in all of `Code.gs`, save. Then Project Settings > tick "Show appsscript.json", and replace that file with this repo's `appsscript.json`.
3. **Project Settings (gear) > Script Properties > Add script property** for each, then **Save script properties**:
   - `SLACK_BOT_TOKEN`
   - `CLICKUP_TOKEN`
   - `GEMINI_API_KEY`
4. Fill in the `CONFIG` block at the top: agency name, your name, booking link, folder IDs, Slack member ID, ClickUp IDs.

## 8. Test, in this order

1. Run `authorizeAll()` once, then `checkConfig()`. Approve the permissions popup the first time. You want "Config looks good."
2. Run `testSnapshotOnly()`. Creates a `TEST ONLY` folder in Drive with the PDF. Open it and judge the quality.
3. Run `testRun()`. Full pipeline with a fake client (Fieldnote Bookkeeping). Emails go to **you** as Gmail drafts.
4. Run `installTrigger()`.
5. Submit the real form yourself with a made-up business. Check the Client Tracker tab says `OK`.
6. Open the Lovable task in ClickUp, click the link while logged into Lovable, and watch the mockup build.
7. Once happy, set `EMAIL_MODE: 'send'`.

## 9. Recording the demo

Record a walkthrough (Loom free plan or OBS): fill out the form, then show each output appear: Slack channel, Drive folder, ClickUp plan, welcome email, Growth Snapshot PDF, and the Lovable mockup building.
