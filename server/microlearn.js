import { sign } from './signature.js';

/**
 * MicroLearn is Ekatra's course app, and the WhatsApp number belongs to it. It
 * hands us the messages meant for Mira, and sends our answers from that number.
 * This has the same shape as createWhatsApp, so the conversation can use either.
 */
export function createMicroLearn({ url, secret }, { fetch = globalThis.fetch, now = Date.now } = {}) {
  async function send(to, payload, content, { awaitsReply = false } = {}) {
    const body = JSON.stringify({ to, payload, content, awaitsReply });
    const seconds = String(Math.floor(now() / 1000));
    const response = await fetch(new URL('/api/public/sahayak/send', url), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sahayak-Timestamp': seconds,
        'X-Sahayak-Signature': sign(secret, seconds, body),
      },
      body,
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`MicroLearn refused a message: HTTP ${response.status}`);
  }

  return {
    // MicroLearn's connection to WhatsApp has no way for us to fetch a recording.
    voiceNotes: false,

    sendText: (to, body, options) => send(to, { type: 'text', text: { body, preview_url: false } }, body, options),

    sendChoices: (to, { body, choices }, options) =>
      send(
        to,
        {
          type: 'interactive',
          interactive: {
            type: 'button',
            body: { text: body },
            action: { buttons: choices.map(({ id, title }) => ({ type: 'reply', reply: { id, title } })) },
          },
        },
        `${body}\n${choices.map(({ title }) => `[${title}]`).join(' ')}`,
        options,
      ),

    sendButton: (to, { body, label, url: link }, options) =>
      send(
        to,
        {
          type: 'interactive',
          interactive: {
            type: 'cta_url',
            body: { text: body },
            action: { name: 'cta_url', parameters: { display_text: label, url: link } },
          },
        },
        `${body}\n[${label}]`,
        options,
      ),
  };
}

/** One message that MicroLearn handed over, in the shape that the conversation reads. */
export function readHandover(value) {
  const { id, from, type, text, replyId, name } = value ?? {};
  if (typeof id !== 'string' || !id || !/^\d{7,15}$/.test(from ?? '')) return null;
  return {
    id,
    from,
    type: typeof type === 'string' ? type : 'text',
    text: typeof text === 'string' ? text : '',
    buttonId: typeof replyId === 'string' ? replyId : '',
    name: typeof name === 'string' ? name : '',
  };
}
