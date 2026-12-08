# Atlas

A browser for your Mac with a personal assistant built in. Dark, compact, in Programs For You colors, running on Apple Intelligence.

- **Atlas side panel** (⌘.): today's briefing, chat, to-dos
- **Chat that does things**: "remind me to email Arjun at 4", "put practice on my calendar Thursday 6pm", "add Maya to the intern pipeline", "remember that…", "summarize this page", "draft a reply"
- **AI summary above every Google search**, with numbered sources, and Google Search restyled in Atlas colors
- **Apple Intelligence** runs everything on your Mac: free and private
- **Bookmarks synced from your personal Chrome profile** every launch and every hour
- **Downloads** with a progress button in the toolbar, a Downloads page (⌥⌘L), Save link and Save page (⌘S), and PDFs that open right in Atlas
- **Link preview**: hover a link to see its full address in the bottom-left corner
- **Built-in ad and tracker blocker** (shield icon shows the count; click it to allow ads on a site)
- **Scouting report**: finds your weak spots from your ratings, log, chats, calendar and which plan tasks you finish, then turns them into goals with week-by-week plans
- **Programs For You apps, built in**:
  - **School Schedule**: "P3 · 12m" countdown in the toolbar, today's classes and homework in the School tab. Set it up at Assistant > Set Up School Schedule by describing your schedule in plain words.
  - **Email Assistant**: once a day, a card in Today sums up your personal Gmail and offers ready-made replies. Nothing is sent until you press Send.
  - **Screen Assistant**: ⌥Space on any page opens Atlas reading that page, with Summarize, Explain, Quiz me, Draft a reply and Make to-dos (turns assignments into homework with due dates).
- **programsforyou.com watch**: checks the site every 3 hours, alerts you if it goes down, notes page changes, and keeps your hiring pipeline
- **Google Calendar**: reads it and adds or changes events when you tap to confirm. Personal Google accounts only; school and work accounts are refused
- **Bookmarks import** from Chrome, Edge and Brave (personal profiles only)

## Install

1. Unzip **Atlas-mac-1.1.zip** (double-click it in Downloads). You get a folder called `Atlas`.
2. Open **Terminal** and paste:

   ```
   bash ~/Downloads/Atlas/install.sh
   ```

   This copies Atlas to Applications and approves it for your Mac. It's needed because Atlas isn't from the App Store. Atlas opens when it's done.

Needs a Mac with Apple silicon (M1 or newer).

## Apple Intelligence

Atlas uses Apple Intelligence automatically. You need macOS 26 Tahoe on an Apple silicon Mac with Apple Intelligence turned on (System Settings > Apple Intelligence & Siri).

The first time it opens, Atlas builds a small bridge to Apple's on-device model, which takes about a minute. That needs Apple's free command line tools. If you don't have them, Atlas shows an **Install Apple's tools** button in Settings > AI. Click it, let Apple's installer finish, then click **Check again**.

Apple's model is small, so Atlas trims long pages, inboxes and reports to fit. If you ever want a bigger model, Settings > AI > Other AI lets you switch to a Claude API key or Ollama.

## Connect Google Calendar and Gmail (about 10 minutes, one time)

This also turns on Email Assistant. Settings > Google Calendar walks you through it: make a free Google Cloud project with your personal Gmail, turn on the Calendar API and the Gmail API, create a **Desktop app** OAuth client, and paste the Client ID and secret into Atlas. Click **Publish app** on the Audience page, or Google signs you out every 7 days. When you connect, Google will warn "Google hasn't verified this app". That's normal for a personal app: click Advanced, then Go to Atlas.

## Get the most out of it

1. **Ratings**: rate the parts of your life 1 to 10, with a note on why.
2. **Log**: one line a day about a win or a struggle, or just tell Atlas in chat.
3. **Scouting report**: run it once you have a week of entries, and add the goals it suggests.
4. On each goal, click **Make a plan**. This week's tasks show up in the panel under Today.

## Shortcuts

| | |
|---|---|
| ⌘T / ⌘W / ⇧⌘T | New tab / close tab / reopen closed tab |
| ⌘L | Address bar |
| ⌘. | Show or hide the Atlas panel |
| ⌘K | Ask Atlas |
| ⌥Space | Screen Assistant: Atlas reads the page you're on |
| ⌘F | Find on page |
| ⌘D | Bookmark this page |
| ⌘S | Save page |
| ⌥⌘L | Downloads |
| ⌘Y | History |
| ⌘1 to ⌘9 | Jump to a tab |
| ⌃Tab | Next tab |

Right-click selected text to **Ask Atlas about it**, or right-click any page to **Summarize this page with Atlas**.

## Good to know

- **Everything stays on your Mac** in `~/Library/Application Support/Atlas`, with a backup copy made each day. Your API key and Google sign-in are encrypted in your Keychain.
- **Google sign-in inside Atlas**: Google sometimes blocks signing in to Gmail or YouTube from browsers that aren't Chrome, Edge, Safari or Firefox. If you see "This browser or app may not be secure", use Chrome for that site.
- **No Chrome Web Store extensions.** Atlas has its own ad blocker and assistant instead.
- **Updates**: Atlas checks `https://programsforyou.com/atlas/latest.json` every 6 hours. When there's a newer version it downloads it, checks it, and installs it the next time you quit (or click Restart now in the panel). Until you publish that file, there's nothing to update to. See "Publishing an update" below.
- Atlas keeps running in the Dock after you close the window, so reminders still go off. Turn on "Open Atlas when I log in" in Settings to keep it that way.

## License

MIT. See LICENSE.

## Build it yourself

You need Node.js 20 or newer.

```
npm install
npm start            # run it
npm run build:mac    # make Atlas.app in dist/
npm test             # run the full check with screenshots (Linux, needs Xvfb)
```

Code map: `main/` is the browser and assistant engine, `ui/shell/` is the frame (tabs, toolbar, panel), `ui/app/` is Atlas's own pages, `lib/` is the AI and coaching logic, and `native/` is the Swift bridge to Apple Intelligence.

## Publishing an update

Every Atlas on every Mac updates itself from programsforyou.com:

1. Change `"version"` in `package.json` (for example to `1.2.0`) and run `npm run build:mac` on a Mac.
2. Zip it: `cd dist/mac-arm64 && ditto -c -k --keepParent Atlas.app Atlas-mac-1.2.0.zip`
3. Upload the zip somewhere public. It's about 120 MB, so a GitHub release on `Programs-For-You/website` works best (that's how the Windows app is hosted). Atlas accepts files from programsforyou.com or that GitHub org.
4. Get its checksum: `shasum -a 256 Atlas-mac-1.2.0.zip`
5. Put this file on the website at `/atlas/latest.json`:

```json
{
  "version": "1.2.0",
  "url": "https://github.com/Programs-For-You/website/releases/download/atlas-1.2.0/Atlas-mac-1.2.0.zip",
  "sha256": "paste the checksum here",
  "notes": "What changed"
}
```

Atlas throws away any download whose checksum doesn't match.
