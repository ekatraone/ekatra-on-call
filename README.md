# Business Sahayak

A WhatsApp tip after a workshop, and a voice helper for when you're stuck.

**Status:** started on 25 December 2026 for the Sarvam Year-End Hackathon, in the "Learn a New Skill" track. The code for steps 1 to 4 below is written and tested against stand-ins for Sarvam and WhatsApp. It hasn't run against the real services yet, because the voice agent and the WhatsApp test number still have to be set up.

## The problem

A small-business owner goes to a workshop on AI tools, and it all makes sense in the room. Two days later a customer asks for a price on WhatsApp. The owner wants to use what they learned, gets stuck on the second step, and has nobody to ask. So they go back to the old way.

Another video or a long chat reply doesn't help much when your hands are busy and the instructions are in your second language. Talking it through with someone does.

## Who it's for

Owners of small businesses in India who have just learned about an AI tool and want to use it in their own work. They have a phone and WhatsApp, and they would rather talk than type.

## How it works

1. **Tip:** after a session, the owner gets one tip on WhatsApp, and a question: are you stuck on anything?
2. **Problem:** they answer by text or voice note, in their own language.
3. **Call:** they tap a button, and a voice agent walks them through the problem. It gives one step at a time and waits while they try.
4. **Summary:** WhatsApp sends them the steps they took, and asks if it worked. If not, they get another call.
5. **Check-in:** a few days later, WhatsApp asks if they're still using the tool.

The owner always asks for the call. They can talk in the browser, or type their mobile number and Mira, the voice agent, rings them. We don't ring anyone who hasn't asked.

Our first example is the price question above: by the end of the call, the owner has written a clear reply themselves and knows how to do it again.

## What works today, and what's planned

| Part | State |
| --- | --- |
| Page where the owner writes the problem, picks a language and taps "Start call" | Built |
| Server that keeps the Sarvam key private and limits the number of calls | Built |
| "Say it instead" on the page: the owner speaks the problem, and Saaras writes it down. It needs only the key | Built |
| "Call my phone" on the page: the owner types their number, and the agent rings it | Built |
| Live transcript on the page during the call | Built |
| WhatsApp tip, and the owner's problem by text or voice note | Built |
| WhatsApp button that opens the call page with the problem filled in | Built |
| Summary on WhatsApp after the call | Built |
| "Did that sort it out?" with two buttons, and a new call link for "not yet" | Built |
| Voice agent that handles the price question | First draft, ready to [paste into Sarvam](agent/README.md), not set up yet |
| A real call in Hindi | Next |
| A real WhatsApp conversation on Meta's test number | Next |
| Demo video | [Script](DEMO.md) written, not recorded |
| Check-in a few days later | Planned |

"Built" means that the code is here and passes its tests against stand-ins, not that it has met the real service.

## Sarvam products

| Product | What it does here | State |
| --- | --- | --- |
| Voice Agents | Runs the call, started from our own page with Sarvam's web SDK | In the code, waiting for its first real call |
| Saaras | Turns the owner's voice note into text, on the page and on WhatsApp | In the code, waiting for its first real voice note |
| Token Factory, with Gemma 4 | Sums up the problem before the call, and the steps after it | In the code, waiting for its first real message |

## Set it up

You need [Node.js](https://nodejs.org) 20.12 or newer, and a Sarvam account with Voice Agents.

1. Clone this repo and install its one dependency, Sarvam's SDK:

   ```sh
   npm install
   ```

2. Set up the voice agent by following [agent/README.md](agent/README.md).

3. Copy the example settings, then fill in your key and the agent's three ids. The file says where to find each one:

   ```sh
   cp .env.example .env
   ```

4. Start the server and open http://localhost:3000:

   ```sh
   npm start
   ```

5. Write a problem and tap **Start call**. This works without WhatsApp.

With only `SARVAM_API_KEY` set, you can already tap **Say it instead** and see your words written down. That is the quickest way to check the key.

To try it on a phone, the page has to be served over https, because phones allow the microphone only there. When you host it, set `TRUST_PROXY_HOPS` to the number of proxies your provider uses, which is 2 on Railway. Otherwise all visitors share one hourly limit. Run the tests with `npm test`. They need no key and make no calls.

### Let owners ask for a phone call

Connect or rent a number in Sarvam, then fill in the "Call my phone" part of `.env`. The page shows the box only when all three settings are there. Each call costs money and rings a real phone. Nothing checks that a number belongs to the person who typed it, so keep the limits low.

### Add WhatsApp

1. In your Meta app, open **WhatsApp > API Setup**. Use the test number, and add your own phones to its list of recipients.
2. Put this app on an https address, because Meta sends messages only there.
3. Fill in the WhatsApp part of `.env`, and restart the server.
4. In the app's WhatsApp **Configuration**, set the callback URL to `https://your-address/webhooks/whatsapp`, type your verify token, and subscribe to **messages**.
5. Send "hi" from one of the listed phones.

If a message doesn't arrive, the server's log gives WhatsApp's reason. With a test number it's often 131030: that phone isn't on the list from step 1.

We only answer people who write first, so no message template is needed. WhatsApp allows these replies for 24 hours after a person's last message. The later check-in will need an approved template.

## How the call page works

```text
phone browser ── "start a call" ──> our server ── adds the key ──> Sarvam
      │                                                              │
      │ <───────────── a call address that works once ───────────────┘
      │
      └──────────────── the owner's voice, directly ───────────────> Sarvam
```

The browser never gets the key. The server always uses the agent named in its own settings, whatever the browser asks for. It stops handing out calls after a daily limit and an hourly limit per visitor, which you can set in `.env`.

An owner who comes from WhatsApp opens a private link that lasts a day. When their call ends, the page sends the transcript to our server, Gemma turns it into a short list of steps, and WhatsApp delivers it.

## Privacy

- This repo has no real participants' data. We test with our own phones.
- Our server has no database. It keeps an owner's phone number, first name and problem in memory for up to a day, so that it can send the summary. Sending STOP deletes the name and the problem at once, and closes the link. The number stays in the daily message count until the day is over.
- The call transcript is used to write the summary, and our server doesn't keep it.
- Sarvam processes the voice note, the messages and the call, and may keep records of them. For a call in the browser we give it a random id, never the owner's phone number. For "Call my phone" it gets the number, because it has to ring it. Our server keeps that number in memory for up to a day, only to limit calls. WhatsApp messages go through Meta.

## What came before the hackathon

Ekatra already teaches short courses on WhatsApp, and built [Ekatra Offline](https://github.com/ekatraone/ekatra-offline-hackathon) for another hackathon in autumn 2026. We read that code before writing parts of this. The code here was written for this project from 25 December 2026, with Claude Code, except for one adapted file.

| Taken from earlier work | How it's used here |
| --- | --- |
| WhatsApp formatting, from [ekatra-platform-base](https://github.com/ekatraone/ekatra-platform-base) (MIT) | Adapted in `server/format.js` |
| Buttons to answer with, and ignoring a second tap | The idea only, for "Did that sort it out?" |
| Handling one message at a time for each person, and logging why WhatsApp failed | The idea only |
| Railway puts two proxies in front of an app | A lesson from running the earlier project |

The call page, the voice agent, the voice notes and everything that uses Sarvam are new.

## Team

Abheejit Khandagale, [Ekatra](https://github.com/ekatraone). Teammates to be added.
