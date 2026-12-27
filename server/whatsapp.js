import { createHmac, timingSafeEqual } from 'node:crypto';

const GRAPH_URL = 'https://graph.facebook.com/v26.0/';
const MAX_AUDIO_BYTES = 5 * 1024 * 1024;

export function sameText(a, b) {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Meta signs each webhook with the app secret. Without this check, anyone could send us messages. */
export function isFromMeta(rawBody, signature, appSecret) {
  const expected = `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  return typeof signature === 'string' && sameText(signature, expected);
}

/** What one webhook says about our own number. */
function readValues(payload, phoneNumberId) {
  return (payload?.entry ?? [])
    .flatMap((entry) => entry.changes ?? [])
    .map(({ value }) => value)
    .filter((value) => value?.metadata?.phone_number_id === phoneNumberId);
}

export function readMessages(payload, phoneNumberId) {
  return readValues(payload, phoneNumberId)
    .flatMap((value) =>
      (value.messages ?? []).map((message) => ({
        id: message.id,
        from: message.from,
        type: message.type,
        text: message.text?.body ?? '',
        audioId: message.audio?.id,
        buttonId: message.interactive?.button_reply?.id ?? '',
        name: value.contacts?.find((contact) => contact.wa_id === message.from)?.profile?.name ?? '',
      })),
    )
    .filter(({ id, from }) => id && from);
}

/**
 * Why messages that WhatsApp first accepted never arrived. It reports this only
 * here, later. The person's number is left out, because this goes to the log.
 */
export function readFailures(payload, phoneNumberId) {
  return readValues(payload, phoneNumberId)
    .flatMap((value) => value.statuses ?? [])
    .filter(({ status }) => status === 'failed')
    .map(({ errors }) => describeError(errors?.[0]));
}

const describeError = (error) => [error?.code, error?.title ?? error?.message].filter(Boolean).join(' ') || 'no reason given';

export function createWhatsApp({ accessToken, phoneNumberId }, { fetch = globalThis.fetch } = {}) {
  const headers = { Authorization: `Bearer ${accessToken}` };

  async function request(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: { ...headers, ...options.headers },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      const { error } = await response.json().catch(() => ({}));
      throw new Error(`WhatsApp refused a request: HTTP ${response.status}, ${describeError(error)}`);
    }
    return response;
  }

  function send(to, content) {
    return request(new URL(`${encodeURIComponent(phoneNumberId)}/messages`, GRAPH_URL), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, ...content }),
    });
  }

  return {
    voiceNotes: true,

    sendText: (to, body) => send(to, { type: 'text', text: { body, preview_url: false } }),

    /** A question with up to three answers to tap. The tap comes back with the button's id. */
    sendChoices: (to, { body, choices }) =>
      send(to, {
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: body },
          action: { buttons: choices.map(({ id, title }) => ({ type: 'reply', reply: { id, title } })) },
        },
      }),

    sendButton: (to, { body, label, url }) =>
      send(to, {
        type: 'interactive',
        interactive: {
          type: 'cta_url',
          body: { text: body },
          action: { name: 'cta_url', parameters: { display_text: label, url } },
        },
      }),

    async downloadAudio(mediaId) {
      const media = await (await request(new URL(encodeURIComponent(mediaId), GRAPH_URL))).json();
      if (Number(media.file_size) > MAX_AUDIO_BYTES) throw new Error('The voice note is too big');
      const file = await request(media.url);
      return { audio: await file.arrayBuffer(), mimeType: media.mime_type ?? 'audio/ogg' };
    },
  };
}
