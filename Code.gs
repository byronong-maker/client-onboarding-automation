/**
 * Client Onboarding Automation (demo build)
 * -----------------------------------------
 * Runs entirely on free tools:
 *   Google Form -> Slack project channel -> Drive client folder -> ClickUp delivery plan
 *   -> welcome email -> AI "Growth Snapshot" PDF (Gemini free tier) -> Lovable mockup link
 *   -> tracker row.
 *
 * Paste this into Extensions > Apps Script on the form's RESPONSE SPREADSHEET.
 * Secrets go in Project Settings > Script Properties (never in this file):
 *   SLACK_BOT_TOKEN   xoxb-...
 *   CLICKUP_TOKEN     pk_...
 *   GEMINI_API_KEY    from aistudio.google.com (free, no card)
 *
 * Setup order: fill CONFIG -> checkConfig() -> testSnapshotOnly() -> testRun() -> installTrigger().
 */

const CONFIG = {
  // ---- Brand ----
  AGENCY_NAME: 'Northlight Studio',
  SENDER_NAME: 'Your Name',
  SIGNOFF_TITLE: 'Founder',
  BOOKING_LINK: 'https://calendly.com/YOUR-LINK',   // free Calendly or Google Calendar booking page
  INTERNAL_NOTIFY_EMAIL: '',                         // you; gets a bcc of every client email

  // ---- Google Drive ----
  TEMPLATE_FOLDER_ID: '',      // folder whose subfolders/files get copied for each client
  CLIENTS_ROOT_FOLDER_ID: '',  // where new client folders are created
  SHARE_FOLDER_WITH_CLIENT: true,

  // ---- Slack ----
  SLACK_INTERNAL_MEMBER_IDS: [],   // e.g. ['U012ABCDEF'] (your own member ID)
  SLACK_CONNECT_ENABLED: false,    // inviting outside clients needs a PAID Slack plan; leave false on free

  // ---- ClickUp ----
  CLICKUP_TEAM_ID: '',     // the number right after app.clickup.com/ in your browser URL
  CLICKUP_FOLDER_ID: '',   // folder that holds one list per client

  // ---- Behaviour ----
  EMAIL_MODE: 'draft',            // 'draft' while testing, 'send' when you trust it
  SNAPSHOT_ENABLED: true,
  LOVABLE_LINK_ENABLED: true,
  GEMINI_MODEL: 'gemini-3.8-flash',
  GEMINI_FALLBACK_MODEL: 'gemini-flash-lite-latest',   // used only if the main model is overloaded; '' to disable
  GEMINI_DISABLE_THINKING: true,  // set false if a future model rejects thinkingBudget: 0
  TRACKER_SHEET_NAME: 'Client Tracker',

  // ---- Form column headers (must match the form questions exactly) ----
  FIELDS: {
    company: 'Business name',
    contact: 'Your full name',
    email: 'Email address',
    website: 'Current website (if any)',
  },
};

// 14-step delivery playbook. dayOffset = days after the form is submitted.
const PLAYBOOK = [
  { name: 'Review intake form + Growth Snapshot', dayOffset: 1, desc: 'Read every answer and the AI snapshot before the kickoff call. Note open questions.' },
  { name: 'Kickoff call', dayOffset: 3, desc: 'Walk through goals, the snapshot, and the project timeline. Confirm who signs off on what.' },
  { name: 'Collect brand assets and logins', dayOffset: 5, desc: 'Logos, photos, fonts, domain + hosting access, any existing copy worth keeping.' },
  { name: 'Sitemap and page outline approved', dayOffset: 7, desc: 'Agree on pages and the one job each page has to do.' },
  { name: 'Homepage copy draft', dayOffset: 10, desc: 'Headline, offer, proof, and call to action, written from the intake answers.' },
  { name: 'Visual direction / moodboard', dayOffset: 12, desc: 'Colours, type, imagery style. Use the Lovable mockup as a starting reference.' },
  { name: 'Homepage design', dayOffset: 16, desc: 'Full desktop + mobile homepage design.' },
  { name: 'Inner page designs', dayOffset: 21, desc: 'Remaining pages based on the approved homepage.' },
  { name: 'Client review round 1', dayOffset: 24, desc: 'Share designs, collect one consolidated round of feedback.' },
  { name: 'Build the live site', dayOffset: 30, desc: 'Production build with real copy and assets.' },
  { name: 'Client review round 2', dayOffset: 35, desc: 'Review on a staging link. Final copy tweaks only.' },
  { name: 'QA: mobile, speed, forms, SEO basics', dayOffset: 38, desc: 'Test every form, check page titles/descriptions, compress images, test on a phone.' },
  { name: 'Launch', dayOffset: 42, desc: 'Point the domain, submit sitemap, announce.' },
  { name: '2-week post-launch check-in', dayOffset: 56, desc: 'Look at early traffic and enquiries, fix anything that is confusing visitors.' },
];

// =====================================================================
// Main trigger
// =====================================================================

function onFormSubmit(e) {
  if (!e || !e.namedValues || !Object.keys(e.namedValues).length) {
    throw new Error('onFormSubmit got no form answers. Do not run it from the editor: use testRun() to test, or submit the real form.');
  }
  const client = parseSubmission_(e);
  const errors = [];
  const step = (label, fn) => {
    try { fn(); } catch (err) { errors.push(label + ': ' + err.message); console.error(label, err); }
  };

  step('Slack channel', () => createSlackChannel_(client));
  step('Drive folder', () => createDriveFolder_(client));
  step('ClickUp list', () => createClickUpList_(client));
  if (client.slackChannelId) step('Slack kickoff', () => postKickoff_(client));
  if (CONFIG.SLACK_CONNECT_ENABLED && client.slackChannelId) step('Slack Connect invite', () => inviteClientToSlack_(client));
  step('Welcome email', () => sendWelcomeEmail_(client));

  if (CONFIG.SNAPSHOT_ENABLED) {
    step('Growth Snapshot', () => {
      client.snapshotText = generateGrowthSnapshot_(client);
      const pdf = createSnapshotPdf_(client, client.snapshotText);
      sendSnapshotEmail_(client, pdf);
    });
  }
  if (CONFIG.LOVABLE_LINK_ENABLED && client.clickUpListId) {
    step('Lovable link', () => addLovableTask_(client));
  }

  step('Tracker', () => logToTracker_(client, errors));
  return client;
}

// =====================================================================
// Parsing
// =====================================================================

function parseSubmission_(e) {
  const nv = (e && e.namedValues) || {};
  // Match headers loosely (ignore stray spaces / case) so a typo'd form title doesn't blank a field.
  const norm = (s) => (s || '').toString().replace(/\s+/g, ' ').trim().toLowerCase();
  const lookup = {};
  Object.keys(nv).forEach(k => { lookup[norm(k)] = nv[k]; });
  const get = (header) => ((lookup[norm(header)] || [''])[0] || '').toString().trim();

  const company = get(CONFIG.FIELDS.company) || 'Unnamed Client';
  return {
    company: company,
    contact: get(CONFIG.FIELDS.contact),
    email: get(CONFIG.FIELDS.email),
    website: get(CONFIG.FIELDS.website),
    slug: slugify_(company),
    qaText: buildQAText_(e),
    submittedAt: new Date(),
  };
}

// Every question + answer from the submission, in form order, for the AI step.
function buildQAText_(e) {
  const nv = (e && e.namedValues) || {};
  let headers = Object.keys(nv);
  try {
    if (e && e.range) {
      headers = e.range.getSheet().getRange(1, 1, 1, e.range.getSheet().getLastColumn()).getValues()[0];
    }
  } catch (err) { /* fall back to namedValues order */ }

  return headers
    .filter(h => h && h !== 'Timestamp' && nv[h])
    .map(h => ({ q: h, a: (nv[h] || []).join(', ').trim() }))
    .filter(x => x.a)
    .map(x => 'Q: ' + x.q + '\nA: ' + x.a)
    .join('\n\n');
}

// =====================================================================
// Slack
// =====================================================================

function createSlackChannel_(client) {
  let name = ('client-' + client.slug).slice(0, 80);
  let body;
  try {
    body = slack_('conversations.create', { name: name, is_private: true });
  } catch (err) {
    if (!/name_taken/.test(err.message)) throw err;
    name = (name.slice(0, 74) + '-' + Utilities.formatDate(new Date(), 'UTC', 'MMdd')).slice(0, 80);
    body = slack_('conversations.create', { name: name, is_private: true });
  }
  client.slackChannelId = body.channel.id;
  client.slackChannelName = name;

  if (CONFIG.SLACK_INTERNAL_MEMBER_IDS.length) {
    slack_('conversations.invite', { channel: client.slackChannelId, users: CONFIG.SLACK_INTERNAL_MEMBER_IDS.join(',') });
  }
}

function postKickoff_(client) {
  const first = firstName_(client.contact) || 'The client';
  const lines = [
    ':sparkles: *New client: ' + client.company + '*',
    '',
    'Contact: ' + (client.contact || 'n/a') + ' (' + (client.email || 'no email') + ')',
    client.website ? 'Current site: ' + client.website : 'No current website',
    '',
    '*What happens automatically:*',
    '- ' + first + ' gets a welcome email with the kickoff booking link and their project folder',
    '- A Growth Snapshot PDF is generated from their answers and emailed to them',
    '- The delivery plan is live in ClickUp, including a one-click Lovable mockup task',
    '',
    '*Your next move:* read the snapshot, then open the Lovable task in ClickUp.',
  ];
  slack_('chat.postMessage', { channel: client.slackChannelId, text: lines.join('\n') });

  const bookmarks = [
    { title: 'Project folder', link: client.driveFolderUrl },
    { title: 'Delivery plan', link: client.clickUpUrl },
  ].filter(b => b.link);
  bookmarks.forEach(b => {
    try {
      slack_('bookmarks.add', { channel_id: client.slackChannelId, title: b.title, type: 'link', link: b.link });
    } catch (err) { console.warn('Bookmark failed', b.title, err.message); }
  });
}

// Paid Slack plans only. Returns a join URL used in the welcome email.
function inviteClientToSlack_(client) {
  if (!client.email) return;
  const body = slack_('conversations.inviteShared', {
    channel: client.slackChannelId, emails: [client.email], external_limited: false,
  });
  client.slackInviteUrl = body.url || '';
}

function slack_(method, payload) {
  const res = UrlFetchApp.fetch('https://slack.com/api/' + method, {
    method: 'post',
    contentType: 'application/json; charset=utf-8',
    headers: { Authorization: 'Bearer ' + prop_('SLACK_BOT_TOKEN') },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });
  const body = JSON.parse(res.getContentText());
  if (!body.ok) throw new Error('Slack ' + method + ' failed: ' + body.error);
  return body;
}

// =====================================================================
// Google Drive
// =====================================================================

function createDriveFolder_(client) {
  const root = DriveApp.getFolderById(CONFIG.CLIENTS_ROOT_FOLDER_ID);
  const folder = root.createFolder(client.company);
  if (CONFIG.TEMPLATE_FOLDER_ID) copyFolderContents_(DriveApp.getFolderById(CONFIG.TEMPLATE_FOLDER_ID), folder);

  if (CONFIG.SHARE_FOLDER_WITH_CLIENT && client.email) {
    try { folder.addEditor(client.email); }
    catch (err) { console.warn('Could not share folder with ' + client.email + ': ' + err.message); }
  }
  client.driveFolderId = folder.getId();
  client.driveFolderUrl = folder.getUrl();
}

function copyFolderContents_(src, dest) {
  const subs = src.getFolders();
  while (subs.hasNext()) {
    const s = subs.next();
    copyFolderContents_(s, dest.createFolder(s.getName()));
  }
  const files = src.getFiles();
  while (files.hasNext()) {
    const f = files.next();
    f.makeCopy(f.getName(), dest);
  }
}

// =====================================================================
// ClickUp
// =====================================================================

function createClickUpList_(client) {
  const content = [
    'Client: ' + client.company,
    'Contact: ' + client.contact + ' <' + client.email + '>',
    client.website ? 'Current site: ' + client.website : '',
    client.driveFolderUrl ? 'Drive folder: ' + client.driveFolderUrl : '',
    client.slackChannelName ? 'Slack: #' + client.slackChannelName : '',
  ].filter(Boolean).join('\n');

  const list = clickup_('post', '/folder/' + CONFIG.CLICKUP_FOLDER_ID + '/list', {
    name: client.company + ' - Website + Brand', content: content,
  });
  client.clickUpListId = list.id;
  client.clickUpUrl = 'https://app.clickup.com/' + CONFIG.CLICKUP_TEAM_ID + '/v/l/li/' + list.id;

  const start = client.submittedAt.getTime();
  PLAYBOOK.forEach(t => {
    clickup_('post', '/list/' + list.id + '/task', {
      name: t.name,
      description: t.desc,
      due_date: start + t.dayOffset * 86400000,
      due_date_time: false,
    });
  });
}

function addLovableTask_(client) {
  const link = buildLovableLink_(client);
  client.lovableLink = link;
  clickup_('post', '/list/' + client.clickUpListId + '/task', {
    name: 'Build Lovable website mockup (one click)',
    markdown_description:
      'Open this link while logged into Lovable. It builds a first-draft site from the intake answers' +
      (client.snapshotText ? ' and the Growth Snapshot' : '') + '.\n\n' +
      '[Build the mockup in Lovable](' + link + ')\n\nInternal only. Do not send this link to the client.',
    due_date: client.submittedAt.getTime() + 2 * 86400000,
    due_date_time: false,
  });
}

function clickup_(method, path, payload) {
  const res = UrlFetchApp.fetch('https://api.clickup.com/api/v2' + path, {
    method: method,
    contentType: 'application/json',
    headers: { Authorization: prop_('CLICKUP_TOKEN') },
    payload: payload ? JSON.stringify(payload) : undefined,
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  const body = JSON.parse(res.getContentText() || '{}');
  if (code >= 300) throw new Error('ClickUp ' + path + ' ' + code + ': ' + (body.err || res.getContentText()));
  return body;
}

// =====================================================================
// Emails
// =====================================================================

function sendWelcomeEmail_(client) {
  if (!client.email) throw new Error('No client email on the form');
  const first = firstName_(client.contact) || 'there';
  const subject = "You're in! Here's what happens next for " + client.company;

  const steps = [
    '<li><b>Book your kickoff call:</b> <a href="' + CONFIG.BOOKING_LINK + '">pick a time that suits you</a>.</li>',
    client.driveFolderUrl
      ? '<li><b>Drop your brand files in your project folder:</b> <a href="' + client.driveFolderUrl + '">open your folder</a>. Logos, photos, anything you already have.</li>'
      : '',
    client.slackInviteUrl
      ? '<li><b>Join your project channel:</b> <a href="' + client.slackInviteUrl + '">join on Slack</a>. This is where we\'ll talk day to day.</li>'
      : '',
    CONFIG.SNAPSHOT_ENABLED
      ? '<li><b>Keep an eye on your inbox:</b> in a few minutes you\'ll get your Growth Snapshot, a short read on your offer and what your new site should focus on.</li>'
      : '',
  ].filter(Boolean).join('');

  const html =
    '<p>Hi ' + esc_(first) + ',</p>' +
    '<p>Thanks for filling out the intake form. We have what we need to get started on ' + esc_(client.company) + ', and honestly we\'re pumped about this one.</p>' +
    '<p>Here\'s what happens next:</p><ol>' + steps + '</ol>' +
    '<p>Any questions at all, just reply to this email.</p>' +
    '<p>Talk soon,<br>' + esc_(CONFIG.SENDER_NAME) + '<br>' + esc_(CONFIG.SIGNOFF_TITLE) + ', ' + esc_(CONFIG.AGENCY_NAME) + '</p>';

  deliver_(client.email, subject, html, {});
}

function sendSnapshotEmail_(client, pdfBlob) {
  const first = firstName_(client.contact) || 'there';
  const subject = 'Your Growth Snapshot: ' + client.company;
  const html =
    '<p>Hi ' + esc_(first) + ',</p>' +
    '<p>As promised, your Growth Snapshot is attached. It\'s built from your intake answers: who you serve, what makes your offer work, where people might be getting stuck, and what your new site should lead with.</p>' +
    '<p>Give it a read before our kickoff call. We\'ll go through it together and you can tell us what we got right and what we missed.</p>' +
    '<p>' + esc_(CONFIG.SENDER_NAME) + '<br>' + esc_(CONFIG.AGENCY_NAME) + '</p>';
  deliver_(client.email, subject, html, { attachments: [pdfBlob] });
}

function deliver_(to, subject, html, extra) {
  const plain = html.replace(/<li>/g, '\n- ').replace(/<br>/g, '\n').replace(/<\/p>/g, '\n\n').replace(/<[^>]+>/g, '');
  const options = Object.assign({ htmlBody: html, name: CONFIG.AGENCY_NAME }, extra);
  if (CONFIG.INTERNAL_NOTIFY_EMAIL) options.bcc = CONFIG.INTERNAL_NOTIFY_EMAIL;
  if (CONFIG.EMAIL_MODE === 'send') GmailApp.sendEmail(to, subject, plain, options);
  else GmailApp.createDraft(to, subject, plain, options);
}

// =====================================================================
// Growth Snapshot (Gemini free tier)
// =====================================================================

function generateGrowthSnapshot_(client) {
  const prompt = [
    'You are a senior brand and offer strategist at ' + CONFIG.AGENCY_NAME + ', a small studio that builds websites and brands for service businesses.',
    'A new client just filled out our intake form. Write their "Growth Snapshot": a sharp, specific read on their business that they will actually learn something from.',
    '',
    'GROUNDING RULES (follow strictly):',
    '- Use only what the answers say or clearly imply. Never invent numbers, testimonials, client names, or results.',
    '- When you infer something, say so ("this suggests...", "likely...").',
    '- No generic advice that would fit any business. Every point should only make sense for THIS business.',
    '- If an answer is thin, say what is missing and why it matters instead of padding.',
    '- Write in plain, warm, direct English. Address the client as "you". Do not use em dashes.',
    '',
    'FORMAT (markdown, exactly these sections, in this order):',
    '## At a Glance',
    '3 to 4 sentences: what they do, who for, and the single biggest opportunity you see.',
    '## Who You Really Serve',
    'A short named portrait of their ideal client (give the persona a first name), then bullets: situation, what they want, what they fear, what they have already tried.',
    '## What You Are Really Selling',
    'The outcome behind the service, in the client\'s customers\' words. 1 short paragraph plus a one-line positioning statement in **bold**.',
    '## Offer Scorecard',
    'A markdown table with columns | Area | Score (1-5) | Why |. Rows: Clarity, Differentiation, Pricing, Proof, Ease of Buying. Mark inferred scores with "(inferred)".',
    '## Where People Get Stuck',
    'A numbered list of 5 to 8 specific friction points, one per line, each one sentence on the problem and one on the fix.',
    '## Quick Wins (Next 30 Days)',
    '3 to 5 bullets they can do without us.',
    '## What Your New Website Should Do',
    'A markdown table with columns | Page | Its One Job | Key Message |, covering 4 to 6 pages. Then 2 to 3 bullets on homepage headline ideas.',
    '## Questions We Still Have',
    '3 to 5 bullets we will ask on the kickoff call.',
    '## The Bottom Line',
    '2 to 3 sentences, specific to them, ending on what the next step is.',
    '',
    'Each numbered or bulleted item must be on its own line.',
    '',
    'CLIENT: ' + client.company + (client.website ? ' (current site: ' + client.website + ')' : ' (no current website)'),
    '',
    'INTAKE ANSWERS:',
    client.qaText || '(no answers captured)',
  ].join('\n');

  return gemini_(prompt, 8000);
}

function gemini_(prompt, maxTokens) {
  try {
    return geminiCall_(CONFIG.GEMINI_MODEL, prompt, maxTokens);
  } catch (err) {
    // Main model still overloaded / rate-limited after retries: try the lighter backup model once.
    if (!CONFIG.GEMINI_FALLBACK_MODEL || !/Gemini (503|429)/.test(err.message)) throw err;
    console.warn(CONFIG.GEMINI_MODEL + ' busy, falling back to ' + CONFIG.GEMINI_FALLBACK_MODEL);
    return geminiCall_(CONFIG.GEMINI_FALLBACK_MODEL, prompt, maxTokens);
  }
}

function geminiCall_(model, prompt, maxTokens) {
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';
  const generationConfig = { maxOutputTokens: maxTokens, temperature: 0.6 };
  if (CONFIG.GEMINI_DISABLE_THINKING) {
    // Gemini 2.x takes thinkingBudget: 0. Gemini 3+ uses thinkingLevel and may not allow turning thinking fully off.
    if (/gemini-2\./.test(model)) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    } else {
      generationConfig.thinkingConfig = { thinkingLevel: 'low' };
      generationConfig.maxOutputTokens = maxTokens + 4096;   // leave room for thinking tokens
    }
  }

  const payload = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: generationConfig };

  let res, code;
  for (let attempt = 0; attempt < 3; attempt++) {
    // If the model rejects our thinking setting, drop it and try again with the model's default.
    if (attempt > 0 && code === 400 && generationConfig.thinkingConfig && /thinking/i.test(res.getContentText())) {
      delete generationConfig.thinkingConfig;
      payload.generationConfig = generationConfig;
    }
    res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': prop_('GEMINI_API_KEY') },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true,
    });
    code = res.getResponseCode();
    if (code === 400 && generationConfig.thinkingConfig && /thinking/i.test(res.getContentText())) continue;   // retry without thinkingConfig
    if (code !== 429 && code !== 503) break;   // free tier rate limit / overloaded: wait and retry
    Utilities.sleep(15000 * (attempt + 1));
  }
  const body = JSON.parse(res.getContentText());
  if (code >= 300) throw new Error('Gemini ' + code + ': ' + ((body.error && body.error.message) || res.getContentText()));

  const cand = (body.candidates || [])[0] || {};
  const parts = (cand.content && cand.content.parts) || [];
  // Keep only real answer text, never "thought" parts.
  const text = parts.filter(p => p.text && !p.thought).map(p => p.text).join('').trim();
  if (!text) throw new Error('Gemini returned no text (finishReason: ' + cand.finishReason + ')');
  if (cand.finishReason === 'MAX_TOKENS') console.warn('Snapshot hit the token limit and may be cut off.');
  return text;
}

// =====================================================================
// Markdown -> Google Doc -> PDF
// =====================================================================

function createSnapshotPdf_(client, markdown) {
  const doc = DocumentApp.create(client.company + ' - Growth Snapshot');
  const body = doc.getBody();
  body.setMarginTop(54).setMarginBottom(54).setMarginLeft(60).setMarginRight(60);

  body.appendParagraph('Growth Snapshot').setHeading(DocumentApp.ParagraphHeading.TITLE);
  body.appendParagraph(client.company + '  |  Prepared by ' + CONFIG.AGENCY_NAME + '  |  ' +
    Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'MMMM d, yyyy'))
    .setHeading(DocumentApp.ParagraphHeading.SUBTITLE);

  renderMarkdown_(body, markdown);

  // Remove the empty first paragraph Docs creates by default.
  const firstPara = body.getChild(0);
  if (firstPara.getType() === DocumentApp.ElementType.PARAGRAPH && !firstPara.asParagraph().getText()) {
    firstPara.removeFromParent();
  }
  doc.saveAndClose();

  const docFile = DriveApp.getFileById(doc.getId());
  const pdf = docFile.getAs('application/pdf').setName(client.company + ' - Growth Snapshot.pdf');
  if (client.driveFolderId) {
    const saved = DriveApp.getFolderById(client.driveFolderId).createFile(pdf);
    client.snapshotPdfUrl = saved.getUrl();
  }
  docFile.setTrashed(true);
  return pdf;
}

function renderMarkdown_(body, md) {
  const H = DocumentApp.ParagraphHeading;
  // Split run-on numbered lists ("...done. 2. Next item") back onto their own lines.
  const lines = md.replace(/\r/g, '')
    .replace(/([.!?)])[ \t]+(?=\d{1,2}\.\s+\S)/g, '$1\n')
    .split('\n');

  let numberAnchor = null;   // keeps numbering continuous within one ## section
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trim();
    if (!line || /^-{3,}$/.test(line)) continue;

    if (line.startsWith('|')) {
      const block = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) { block.push(lines[i].trim()); i++; }
      i--;
      appendTable_(body, block);
      continue;
    }

    let m;
    if ((m = line.match(/^#{1,2}\s+(.*)/))) {
      numberAnchor = null;
      addText_(body.appendParagraph(''), m[1]).setHeading(H.HEADING1);
    } else if ((m = line.match(/^#{3,}\s+(.*)/))) {
      addText_(body.appendParagraph(''), m[1]).setHeading(H.HEADING2);
    } else if ((m = line.match(/^[-*]\s+(.*)/))) {
      addText_(body.appendListItem(''), m[1]).setGlyphType(DocumentApp.GlyphType.BULLET);
    } else if ((m = line.match(/^\d+[.)]\s+(.*)/))) {
      const item = addText_(body.appendListItem(''), m[1]).setGlyphType(DocumentApp.GlyphType.NUMBER);
      if (numberAnchor) item.setListId(numberAnchor); else numberAnchor = item;
    } else if ((m = line.match(/^>\s?(.*)/))) {
      const p = addText_(body.appendParagraph(''), m[1]);
      p.setIndentStart(24).setIndentFirstLine(24);
      if (p.getText()) p.editAsText().setItalic(true);
    } else {
      addText_(body.appendParagraph(''), line);
    }
  }
}

function appendTable_(body, block) {
  const rows = block
    .filter(r => !/^\|[\s:|-]+\|?$/.test(r))   // drop the |---|---| separator row
    .map(r => r.replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim()));
  if (!rows.length) return;
  const width = Math.max.apply(null, rows.map(r => r.length));
  const parsed = rows.map(r => {
    while (r.length < width) r.push('');
    return r.map(parseBold_);
  });

  const table = body.appendTable(parsed.map(r => r.map(c => c.text)));
  table.setBorderColor('#cccccc');
  parsed.forEach((r, ri) => r.forEach((c, ci) => {
    const cell = table.getCell(ri, ci);
    if (ri === 0) { cell.setBackgroundColor('#f1f3f4'); if (c.text) cell.editAsText().setBold(true); }
    else applyBold_(cell, c.ranges);
  }));
  body.appendParagraph('');
}

function addText_(el, text) {
  const p = parseBold_(text);
  el.setText(p.text);
  applyBold_(el, p.ranges);
  return el;
}

function parseBold_(s) {
  const ranges = [];
  let out = '', last = 0, m;
  const re = /\*\*(.+?)\*\*/g;
  while ((m = re.exec(s))) {
    out += s.slice(last, m.index);
    const start = out.length;
    out += m[1];
    ranges.push([start, out.length - 1]);
    last = re.lastIndex;
  }
  out += s.slice(last);
  return { text: out.replace(/\*\*/g, ''), ranges: ranges };
}

function applyBold_(el, ranges) {
  if (!ranges.length) return;
  const t = el.editAsText();
  ranges.forEach(r => { if (r[1] >= r[0]) t.setBold(r[0], r[1], true); });
}

// =====================================================================
// Lovable "Build with URL" link
// =====================================================================

function buildLovableLink_(client) {
  let prompt = [
    'Build a modern, mobile-first marketing website for ' + client.company + '.',
    client.website ? 'Their current site is ' + client.website + '; improve on it, do not copy it.' : '',
    'Use the intake answers and strategy notes below. Write all copy from this material, in the client\'s voice, no lorem ipsum.',
    'Include: hero with a clear headline and one primary call to action, who it is for, the offer, how it works, proof/trust section (only use real proof from the notes; otherwise leave a clearly marked placeholder), FAQ, and a contact/booking section.',
    'Match the brand feel described in the answers for colours and typography.',
    '',
    '=== INTAKE ANSWERS ===',
    client.qaText,
    client.snapshotText ? '\n=== STRATEGY NOTES (Growth Snapshot) ===\n' + client.snapshotText : '',
  ].filter(Boolean).join('\n');

  if (prompt.length > 45000) prompt = prompt.slice(0, 45000);   // Lovable's prompt limit is 50k
  return 'https://lovable.dev/?autosubmit=true#prompt=' + encodeURIComponent(prompt);
}

// =====================================================================
// Tracker
// =====================================================================

function logToTracker_(client, errors) {
  const ss = SpreadsheetApp.getActive();
  let sheet = ss.getSheetByName(CONFIG.TRACKER_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.TRACKER_SHEET_NAME);
    sheet.appendRow(['Submitted', 'Company', 'Contact', 'Email', 'Slack channel', 'Drive folder',
      'ClickUp list', 'Snapshot PDF', 'Lovable link', 'Status', 'Errors']);
    sheet.setFrozenRows(1);
  }
  sheet.appendRow([
    client.submittedAt, client.company, client.contact, client.email,
    client.slackChannelName ? '#' + client.slackChannelName : '',
    client.driveFolderUrl || '', client.clickUpUrl || '', client.snapshotPdfUrl || '',
    client.lovableLink ? 'In ClickUp task' : '',
    errors.length ? 'PARTIAL' : 'OK',
    errors.join(' | '),
  ]);
}

// =====================================================================
// Setup + test helpers (run these manually from the editor)
// =====================================================================

function checkConfig() {
  const problems = [];
  ['SLACK_BOT_TOKEN', 'CLICKUP_TOKEN'].forEach(k => { if (!propOrNull_(k)) problems.push('Missing Script Property ' + k); });
  if (CONFIG.SNAPSHOT_ENABLED && !propOrNull_('GEMINI_API_KEY')) problems.push('Missing Script Property GEMINI_API_KEY');
  if (!CONFIG.CLIENTS_ROOT_FOLDER_ID) problems.push('CONFIG.CLIENTS_ROOT_FOLDER_ID is empty');
  if (!CONFIG.CLICKUP_FOLDER_ID) problems.push('CONFIG.CLICKUP_FOLDER_ID is empty');
  if (!CONFIG.CLICKUP_TEAM_ID) problems.push('CONFIG.CLICKUP_TEAM_ID is empty');
  if (/YOUR-LINK/.test(CONFIG.BOOKING_LINK)) problems.push('CONFIG.BOOKING_LINK is still the placeholder');

  [['CLIENTS_ROOT_FOLDER_ID', CONFIG.CLIENTS_ROOT_FOLDER_ID], ['TEMPLATE_FOLDER_ID', CONFIG.TEMPLATE_FOLDER_ID]].forEach(([k, id]) => {
    if (!id) return;
    try { DriveApp.getFolderById(id).getName(); } catch (err) { problems.push(k + ' is not a folder you can open'); }
  });
  if (propOrNull_('SLACK_BOT_TOKEN')) {
    try { slack_('auth.test', {}); } catch (err) { problems.push('Slack token rejected: ' + err.message); }
  }
  if (propOrNull_('CLICKUP_TOKEN') && CONFIG.CLICKUP_FOLDER_ID) {
    try { clickup_('get', '/folder/' + CONFIG.CLICKUP_FOLDER_ID); } catch (err) { problems.push('ClickUp check failed: ' + err.message); }
  }
  if (CONFIG.SNAPSHOT_ENABLED && propOrNull_('GEMINI_API_KEY')) {
    // A real (tiny) generation, so retired models and bad keys both show up here.
    try { gemini_('Reply with the single word OK.', 50); } catch (err) { problems.push('Gemini check failed: ' + err.message.slice(0, 300)); }
  }

  const msg = problems.length ? 'Fix these:\n- ' + problems.join('\n- ') : 'Config looks good.';
  console.log(msg);
  return msg;
}

function installTrigger() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'onFormSubmit')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('onFormSubmit').forSpreadsheet(SpreadsheetApp.getActive()).onFormSubmit().create();
  console.log('Trigger installed.');
}

// Full pipeline with a fake client. Emails go to you, not a real person.
function testRun() {
  const client = onFormSubmit(fakeEvent_());
  console.log(JSON.stringify({
    slack: client.slackChannelName, drive: client.driveFolderUrl, clickup: client.clickUpUrl,
    snapshot: client.snapshotPdfUrl,
  }, null, 2));
}

// Just the AI snapshot + PDF, into a "TEST ONLY" folder. Cheapest way to tune the prompt.
function testSnapshotOnly() {
  const client = parseSubmission_(fakeEvent_());
  client.company = 'TEST ONLY - ' + client.company;
  const folder = DriveApp.getFolderById(CONFIG.CLIENTS_ROOT_FOLDER_ID).createFolder(client.company);
  client.driveFolderId = folder.getId();
  const text = generateGrowthSnapshot_(client);
  console.log(text);
  createSnapshotPdf_(client, text);
  console.log('PDF: ' + client.snapshotPdfUrl);
}

function fakeEvent_() {
  const me = CONFIG.INTERNAL_NOTIFY_EMAIL || Session.getEffectiveUser().getEmail();
  const answers = {};
  answers[CONFIG.FIELDS.company] = 'Fieldnote Bookkeeping (TEST)';
  answers[CONFIG.FIELDS.contact] = 'Dana Whitfield';
  answers[CONFIG.FIELDS.email] = me;
  answers[CONFIG.FIELDS.website] = 'https://fieldnote-books.example.com';
  Object.assign(answers, {
    'What does your business do, in a sentence or two?': 'I do monthly bookkeeping and quarterly tax prep handoff for small trades businesses: electricians, plumbers, HVAC, landscapers. Mostly 1 to 10 person crews.',
    'Who is your ideal client?': 'An owner-operator who started as a tradesperson, is great at the work, hates paperwork, and is doing the books at 11pm on Sunday or not at all. Usually $250k to $1.5M revenue.',
    'What do you sell, and what does it cost?': 'Monthly bookkeeping: $350/mo up to 100 transactions, $550/mo up to 300. Catch-up bookkeeping for messy years: one-time, quoted, usually $1,200 to $3,000. I also set up job costing in QuickBooks for $900 one-time.',
    'What problem are clients usually dealing with when they find you?': 'Their accountant yelled at them at tax time, or they got a letter from the tax office, or they genuinely do not know if they are making money on jobs. A lot of them underquote jobs and only find out months later.',
    'Why do clients pick you over other options?': 'I worked in my dad\'s electrical business for 8 years before I did bookkeeping, so I understand progress billing, materials markup, and why the truck is a business expense. Generic bookkeepers do not get trades. I also answer texts, which they love.',
    'Any results or testimonials you\'re proud of?': 'One HVAC client found out two of his service contracts were losing money and repriced them, he says it was worth about $40k a year. A plumber told me "first time in 12 years I wasn\'t scared of tax season." I do not have these written up anywhere.',
    'How do people currently find you and buy from you?': 'Almost all referrals from two accountants I work with and from existing clients. People call or text me, we do a 20 minute chat, I send a quote by email. No real website, just a one-page thing my cousin made.',
    'What\'s your main goal for the next 12 months?': 'Go from 14 clients to 25 without hiring yet. I want people to find me without relying only on referrals, and I want to sell more of the job costing setup because that is where clients see the biggest difference.',
    'How do you want your brand to feel? (colours, words, sites you like)': 'Practical, trustworthy, a bit blue-collar, not corporate. Like a good toolbox. Navy and a safety orange accent maybe. I hate stock photos of people in suits shaking hands.',
    'Who are your main competitors?': 'Big online bookkeeping services, the owner\'s spouse doing it for free, and a couple of local bookkeepers who do everyone (dentists, restaurants, whatever).',
    'Anything else we should know?': 'I am not a CPA and do not file taxes, I hand off clean books to their accountant. I want to make that clear without sounding less qualified.',
  });
  const namedValues = { Timestamp: [new Date().toString()] };
  Object.keys(answers).forEach(k => { namedValues[k] = [answers[k]]; });
  return { namedValues: namedValues };
}

// =====================================================================
// Utilities
// =====================================================================

function prop_(key) {
  const v = propOrNull_(key);
  if (!v) throw new Error('Script Property ' + key + ' is not set');
  return v;
}
function propOrNull_(key) { return PropertiesService.getScriptProperties().getProperty(key); }

function slugify_(s) {
  return s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70) || 'client';
}
function firstName_(full) { return (full || '').trim().split(/\s+/)[0] || ''; }
function esc_(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

// Run once from the editor so Google asks for every permission up front.
function authorizeAll() {
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
}
