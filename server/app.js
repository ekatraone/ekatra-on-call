import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConversation } from './conversation.js';
import { createLimits } from './limits.js';
import { createSarvam, LANGUAGES } from './sarvam.js';
import { createWhatsApp, isFromMeta, readFailures, readMessages, sameText } from './whatsapp.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const SDK_DIR = path.join(ROOT, 'node_modules/@sarvam/voice-agents-sdk/dist');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

// The voice SDK asks for this path when a call starts.
const SIGNED_URL_PATH = /^\/api\/sarvam\/orgs\/[^/]+\/workspaces\/[^/]+\/apps\/[^/]+\/url$/;
// A link that we sent on WhatsApp, and what its page asks for.
const INVITE_PAGE = /^\/c\/[\w-]+$/;
const INVITE_API = /^\/api\/invites\/([\w-]+)$/;
const TRANSCRIPT_API = /^\/api\/invites\/([\w-]+)\/transcript$/;

// What browsers record in: Chrome uses webm, Safari uses mp4, and Firefox can use ogg.
const VOICE_NOTE_TYPES = ['audio/webm', 'audio/mp4', 'audio/ogg'];

const MAX_BODY_BYTES = 1024 * 1024;

const MAX_PROBLEM_LENGTH = 300;
const MAX_NAME_LENGTH = 40;

/** An Indian mobile number, however it was typed, as +91 and ten digits. */
function readMobile(value) {
  const digits = String(value ?? '').replace(/[\s().-]/g, '').replace(/^(\+91|0091|91(?=\d{10}$)|0)/, '');
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'microphone=(self)',
    'Content-Security-Policy': "frame-ancestors 'none'",
    'Cache-Control': 'no-cache',
    ...headers,
  });
  res.end(body);
}

function sendJson(res, status, value) {
  send(res, status, JSON.stringify(value), {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
}

async function readFrom(dir, relativePath) {
  const file = path.join(dir, relativePath);
  if (!file.startsWith(dir + path.sep) || !TYPES[path.extname(file)]) return null;
  try {
    return { body: await readFile(file), type: TYPES[path.extname(file)] };
  } catch (error) {
    if (['ENOENT', 'EISDIR', 'ENOTDIR'].includes(error.code)) return null;
    throw error;
  }
}

async function sendFile(res, dir, relativePath) {
  const file = await readFrom(dir, relativePath);
  if (!file) return sendJson(res, 404, { error: 'Not found.' });
  return send(res, 200, file.body, { 'Content-Type': file.type });
}

/**
 * The SDK's files import each other without file extensions ("./conversation"),
 * which a browser can't follow. Redirect each such import to the real file, so
 * that the page can use the SDK without a build step.
 */
async function sendSdkFile(res, sdkDir, relativePath) {
  if (path.extname(relativePath)) return sendFile(res, sdkDir, relativePath);
  for (const candidate of [`${relativePath}.js`, `${relativePath}/index.js`]) {
    if (await readFrom(sdkDir, candidate)) {
      return send(res, 302, '', { Location: `/sdk/${candidate}` });
    }
  }
  return sendJson(res, 404, { error: 'Not found.' });
}

/**
 * Each proxy adds the address it heard from to the end of the list, so count
 * back from there. Anything further left could be made up by the visitor.
 */
function visitorOf(req, proxyHops) {
  const forwarded = (req.headers['x-forwarded-for'] ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);
  if (!proxyHops || !forwarded.length) return req.socket.remoteAddress;
  return forwarded.at(-proxyHops) ?? forwarded[0];
}

function refuseOtherSites(req) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin') {
    throw new RequestError(403, 'This works only from our own page.');
  }
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new RequestError(413, 'Too much at once.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parseJson(body) {
  try {
    return JSON.parse(body);
  } catch {
    throw new RequestError(400, 'Not valid JSON.');
  }
}

export function createApp(config, { fetch = globalThis.fetch, sdkDir = SDK_DIR, now, log = console } = {}) {
  const sarvam = createSarvam(config, { fetch });
  const whatsappReady = !config.whatsapp.missing.length && !config.missing.length;
  const conversation = createConversation({
    whatsapp: createWhatsApp(config.whatsapp, { fetch }),
    sarvam,
    publicUrl: config.whatsapp.publicUrl,
    now,
    log,
  });
  const callLimits = createLimits({
    perDay: config.maxCallsPerDay,
    perPersonPerHour: config.maxCallsPerVisitorPerHour,
    now,
  });
  const phoneCallsReady = !config.missing.length && !config.phone.missing.length;
  const numberLimits = createLimits({
    perDay: config.maxPhoneCallsPerDay,
    perPersonPerHour: config.maxCallsPerNumberPerHour,
    now,
  });
  const voiceNoteLimits = createLimits({
    perDay: config.maxVoiceNotesPerDay,
    perPersonPerHour: config.maxVoiceNotesPerVisitorPerHour,
    now,
  });

  /** The owner says the problem on the page, and Saaras writes it down. We keep no recording. */
  async function writeDownVoiceNote(req, res) {
    if (!config.modelsApiKey) throw new RequestError(503, 'Voice notes are not set up yet.');
    refuseOtherSites(req);
    const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (!VOICE_NOTE_TYPES.includes(type)) throw new RequestError(415, 'Not a recording we can read.');
    const audio = await readBody(req);
    if (!audio.length) throw new RequestError(400, 'The recording is empty.');
    const use = voiceNoteLimits.take(visitorOf(req, config.trustProxyHops));
    if (!use.ok) throw new RequestError(429, 'Too many voice notes for now.');
    try {
      const { text, language } = await sarvam.transcribe(audio, type);
      return sendJson(res, 200, { text, language: language ?? null });
    } catch (error) {
      log.error(error.message);
      use.release();
      throw new RequestError(error.status === 429 ? 429 : 502, 'Sarvam could not read the recording.');
    }
  }

  /**
   * Asks Sarvam for a single-use call address. The API key and the agent's
   * details are added here, so the browser never sees the key and can't pick
   * another agent. The audio then goes straight from the browser to Sarvam.
   */
  async function sendSignedUrl(req, res) {
    if (config.missing.length) throw new RequestError(503, 'Calls are not set up yet.');
    refuseOtherSites(req);
    const call = callLimits.take(visitorOf(req, config.trustProxyHops));
    if (!call.ok) throw new RequestError(429, 'Too many calls for now.');
    try {
      return sendJson(res, 200, await sarvam.startCall());
    } catch (error) {
      log.error(error.message);
      call.release();
      throw new RequestError(error.status === 429 ? 429 : 502, 'Sarvam could not start the call.');
    }
  }

  /** The owner types their number, and the agent rings it. We don't store or log the number. */
  async function ringPhone(req, res) {
    if (!phoneCallsReady) throw new RequestError(503, 'Phone calls are not set up yet.');
    refuseOtherSites(req);
    const asked = parseJson(await readBody(req)) ?? {};
    const to = readMobile(asked.phone);
    if (!to) throw new RequestError(400, 'Not an Indian mobile number.');
    const problem = String(asked.problem ?? '').trim().slice(0, MAX_PROBLEM_LENGTH);
    if (!problem) throw new RequestError(400, 'The problem is missing.');
    const name = String(asked.name ?? '').trim().slice(0, MAX_NAME_LENGTH);
    const language = LANGUAGES.includes(asked.language) ? asked.language : 'Hindi';

    const call = callLimits.take(visitorOf(req, config.trustProxyHops));
    if (!call.ok) throw new RequestError(429, 'Too many calls for now.');
    const ring = numberLimits.take(to);
    if (!ring.ok) {
      call.release();
      throw new RequestError(429, 'Too many calls for now.');
    }
    try {
      await sarvam.callPhone({ to, problem, name, language });
      return sendJson(res, 200, { calling: true });
    } catch (error) {
      log.error(error.message);
      // After a timeout the phone may still ring, so only a clear "no" gives the use back.
      if (error.status) {
        call.release();
        ring.release();
      }
      throw new RequestError(error.status === 429 ? 429 : 502, 'Sarvam could not start the call.');
    }
  }

  function verifyWebhook(url, res) {
    const token = url.searchParams.get('hub.verify_token') ?? '';
    if (url.searchParams.get('hub.mode') !== 'subscribe' || !sameText(token, config.whatsapp.verifyToken)) {
      throw new RequestError(403, 'Wrong verify token.');
    }
    return send(res, 200, url.searchParams.get('hub.challenge') ?? '', { 'Content-Type': 'text/plain' });
  }

  async function receiveWebhook(req, res) {
    const body = await readBody(req);
    if (!isFromMeta(body, req.headers['x-hub-signature-256'], config.whatsapp.appSecret)) {
      throw new RequestError(401, 'Wrong signature.');
    }
    const payload = parseJson(body);
    const messages = readMessages(payload, config.whatsapp.phoneNumberId);
    // Answer Meta first. It sends the message again if we take too long.
    sendJson(res, 200, {});
    for (const message of messages) conversation.receive(message);
    for (const reason of readFailures(payload, config.whatsapp.phoneNumberId)) {
      log.error(`WhatsApp could not deliver a message: ${reason}`);
    }
  }

  async function receiveTranscript(req, res, token) {
    refuseOtherSites(req);
    const { lines } = parseJson(await readBody(req)) ?? {};
    return sendJson(res, 200, { sent: await conversation.finishCall(token, lines) });
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === '/webhooks/whatsapp') {
      if (!whatsappReady) throw new RequestError(503, 'WhatsApp is not set up yet.');
      if (req.method === 'GET') return verifyWebhook(url, res);
      if (req.method === 'POST') return receiveWebhook(req, res);
    }
    const transcriptOf = pathname.match(TRANSCRIPT_API)?.[1];
    if (transcriptOf && req.method === 'POST') return receiveTranscript(req, res, transcriptOf);
    if (pathname === '/api/voice-note' && req.method === 'POST') return writeDownVoiceNote(req, res);
    if (pathname === '/api/phone-call' && req.method === 'POST') return ringPhone(req, res);
    if (req.method !== 'GET') throw new RequestError(405, 'Not allowed.');

    if (pathname === '/api/status') return sendJson(res, 200, { ready: !config.missing.length, voiceNotes: Boolean(config.modelsApiKey), phoneCalls: phoneCallsReady });
    const inviteToken = pathname.match(INVITE_API)?.[1];
    if (inviteToken) {
      const invite = conversation.invite(inviteToken);
      if (!invite) throw new RequestError(404, 'This link has expired.');
      return sendJson(res, 200, invite);
    }
    if (SIGNED_URL_PATH.test(pathname)) return sendSignedUrl(req, res);
    if (pathname.startsWith('/sdk/')) return sendSdkFile(res, sdkDir, pathname.slice('/sdk/'.length));
    const isPage = pathname === '/' || INVITE_PAGE.test(pathname);
    return sendFile(res, PUBLIC_DIR, isPage ? 'index.html' : pathname.slice(1));
  }

  return createServer((req, res) => {
    handle(req, res).catch((error) => {
      if (error instanceof RequestError) return sendJson(res, error.status, { error: error.message });
      if (error instanceof URIError) return sendJson(res, 400, { error: 'Bad address.' });
      log.error(error);
      return sendJson(res, 500, { error: 'Something went wrong.' });
    });
  });
}
