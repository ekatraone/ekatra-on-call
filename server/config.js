const CALL_SETTINGS = {
  apiKey: 'SARVAM_API_KEY',
  orgId: 'SARVAM_ORG_ID',
  workspaceId: 'SARVAM_WORKSPACE_ID',
  appId: 'SARVAM_APP_ID',
};

// Only for "Call my phone". Sarvam wants an exact, committed agent version here.
const PHONE_SETTINGS = {
  connectionId: 'SARVAM_CONNECTION_ID',
  number: 'SARVAM_PHONE_NUMBER',
  agentVersion: 'SARVAM_PHONE_AGENT_VERSION',
};

const WHATSAPP_SETTINGS = {
  accessToken: 'WHATSAPP_ACCESS_TOKEN',
  phoneNumberId: 'WHATSAPP_PHONE_NUMBER_ID',
  appSecret: 'WHATSAPP_APP_SECRET',
  verifyToken: 'WHATSAPP_VERIFY_TOKEN',
  publicUrl: 'PUBLIC_URL',
};

// Ekatra's course app, when the WhatsApp number belongs to it.
const MICROLEARN_SETTINGS = {
  url: 'MICROLEARN_URL',
  secret: 'MICROLEARN_SECRET',
};

function readGroup(env, settings) {
  const values = Object.fromEntries(
    Object.entries(settings).map(([name, variable]) => [name, (env[variable] ?? '').trim()]),
  );
  const missing = Object.entries(settings)
    .filter(([name]) => !values[name])
    .map(([, variable]) => variable);
  return { ...values, missing };
}

function wholeNumber(value, fallback) {
  const number = Number(value);
  return value !== undefined && value !== '' && Number.isInteger(number) && number >= 0
    ? number
    : fallback;
}

export function readConfig(env) {
  const calls = readGroup(env, CALL_SETTINGS);
  const whatsapp = readGroup(env, WHATSAPP_SETTINGS);
  return {
    ...calls,
    phone: readGroup(env, PHONE_SETTINGS),
    microlearn: readGroup(env, MICROLEARN_SETTINGS),
    publicUrl: whatsapp.publicUrl.replace(/\/+$/, ''),
    lineSecret: (env.SARVAM_LINE_WEBHOOK_SECRET ?? '').trim(),
    dataFile: (env.DATA_FILE ?? '').trim(),
    appVersion: (env.SARVAM_APP_VERSION ?? '').trim(),
    // Sarvam's docs don't say whether a Voice Agents key also works for its
    // speech and text models, so a second key can be set for those.
    modelsApiKey: (env.SARVAM_MODELS_API_KEY ?? '').trim() || calls.apiKey,
    whatsapp,
    port: wholeNumber(env.PORT, 3000),
    maxVoiceNotesPerDay: wholeNumber(env.MAX_VOICE_NOTES_PER_DAY, 200),
    maxVoiceNotesPerVisitorPerHour: wholeNumber(env.MAX_VOICE_NOTES_PER_VISITOR_PER_HOUR, 20),
    maxSummariesPerDay: wholeNumber(env.MAX_SUMMARIES_PER_DAY, 200),
    maxSummariesPerVisitorPerHour: wholeNumber(env.MAX_SUMMARIES_PER_VISITOR_PER_HOUR, 20),
    maxCallsPerDay: wholeNumber(env.MAX_CALLS_PER_DAY, 40),
    maxCallsPerVisitorPerHour: wholeNumber(env.MAX_CALLS_PER_VISITOR_PER_HOUR, 5),
    maxPhoneCallsPerDay: wholeNumber(env.MAX_PHONE_CALLS_PER_DAY, 20),
    maxCallsPerNumberPerHour: wholeNumber(env.MAX_CALLS_PER_NUMBER_PER_HOUR, 2),
    trustProxyHops: wholeNumber(env.TRUST_PROXY_HOPS, 0),
  };
}
