import { CallError, LANGUAGES, MAX_PROBLEM_LENGTH, startCall } from './call.js';
import { recordVoiceNote } from './voice-note.js';

const STATUS_TEXT = {
  connecting: 'Connecting…',
  listening: 'Listening. Go ahead and speak.',
  speaking: 'Your helper is speaking.',
  ended: 'The call has ended.',
};

const SPEAK_BUTTON = {
  idle: 'Say it instead',
  starting: 'Opening the microphone…',
  recording: 'Stop',
  writing: 'Writing it down…',
};

function addLanguages(document, holder) {
  LANGUAGES.forEach(({ name, label }, index) => {
    const option = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'language';
    input.value = name;
    input.checked = index === 0;
    option.append(input, label);
    holder.append(option);
  });
}

/** The link that we send on WhatsApp ends in /c/ and a token. */
const tokenIn = (pathname) => pathname.match(/^\/c\/([\w-]+)$/)?.[1];

const MAX_LINES_SENT = 100;

export async function mount({ window, mediaDevices, Recorder, loadSdk, fetch = globalThis.fetch }) {
  const { document } = window;
  const get = (id) => document.getElementById(id);
  const [form, callPanel, lines] = [get('start'), get('call'), get('lines')];
  const showMessage = (text) => (get('message').textContent = text);
  const token = tokenIn(window.location.pathname);
  let call;
  let spoken = [];

  addLanguages(document, get('languages'));

  function showLine({ who, text }) {
    const line = document.createElement('li');
    line.className = who;
    const speaker = document.createElement('span');
    speaker.textContent = who === 'owner' ? 'You' : 'Helper';
    line.append(speaker, text);
    lines.append(line);
    line.scrollIntoView?.({ block: 'nearest' });
    spoken.push({ who, text });
  }

  /** Someone who came from WhatsApp gets the steps there after the call. */
  async function sendTranscript() {
    const lines = spoken.slice(-MAX_LINES_SENT);
    spoken = [];
    if (!token || !lines.some(({ who }) => who === 'owner')) return;
    try {
      const response = await fetch(`/api/invites/${token}/transcript`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lines }),
        keepalive: true, // Still goes out if the page is being closed.
      });
      if (!(await response.json()).sent) throw new Error('The summary was not sent');
      get('after').textContent = 'We’ve sent your steps to you on WhatsApp.';
    } catch (error) {
      console.error(error);
      get('after').textContent = 'We couldn’t send your steps on WhatsApp. The conversation is still on this page.';
    }
  }

  async function fillInFromWhatsApp() {
    const response = await fetch(`/api/invites/${token}`);
    if (!response.ok) {
      showMessage('This link has expired, but you can still write your problem here.');
      return;
    }
    const { problem, name, language } = await response.json();
    get('problem').value = problem;
    get('name').value = name;
    form.elements.language.value = language;
  }

  let recording;

  function showSpeakButton(state) {
    get('speak').dataset.state = state;
    get('speak').disabled = state === 'starting' || state === 'writing';
    get('speak').textContent = SPEAK_BUTTON[state];
  }

  async function writeDown(note) {
    const response = await fetch('/api/voice-note', {
      method: 'POST',
      headers: { 'Content-Type': note.type },
      body: note,
    });
    if (response.status === 429) throw new CallError('We’ve had a lot of voice notes. Please type your problem.');
    if (!response.ok) throw new Error(`The voice note was refused: HTTP ${response.status}`);
    const { text, language } = await response.json();
    if (!text) throw new CallError('We couldn’t hear anything. Try again, closer to the phone.');
    get('problem').value = text.slice(0, MAX_PROBLEM_LENGTH);
    if (language) form.elements.language.value = language;
    get('heard').textContent = `${language ? `We heard ${language}. ` : ''}Check the words above, and fix anything that’s wrong.`;
  }

  /** One button: tap to speak, tap again to stop. */
  async function speak() {
    if (recording) return recording.stop();
    showMessage('');
    get('heard').textContent = '';
    showSpeakButton('starting');
    try {
      recording = await recordVoiceNote({ mediaDevices, Recorder });
      get('heard').textContent = 'Listening. Say it in your own language, in up to 28 seconds.';
      showSpeakButton('recording');
      const note = await recording.done;
      recording = undefined;
      get('heard').textContent = '';
      showSpeakButton('writing');
      await writeDown(note);
    } catch (error) {
      console.error(error);
      get('heard').textContent = '';
      showMessage(error instanceof CallError ? error.message : 'We couldn’t write that down. Try again, or type it.');
    } finally {
      recording = undefined;
      showSpeakButton('idle');
    }
  }

  function showStatus(status) {
    get('status').textContent = STATUS_TEXT[status];
    callPanel.dataset.status = status;
    get('hang-up').hidden = status === 'ended';
    get('again').hidden = status !== 'ended';
    if (status === 'ended') sendTranscript();
  }

  /** Mira rings the owner's phone, so this page needs no microphone. */
  async function callPhone() {
    if (recording) return showMessage('Tap Stop first, then ask for the call.');
    if (!get('problem').value.trim()) return showMessage('Write a line about your problem first.');
    if (!get('phone').value.trim()) return showMessage('Enter your mobile number first.');
    showMessage('');
    get('phone-note').textContent = '';
    get('call-phone').disabled = true;
    get('call-phone').textContent = 'Calling…';
    try {
      const response = await fetch('/api/phone-call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: get('phone').value,
          problem: get('problem').value,
          name: get('name').value,
          language: form.elements.language.value,
        }),
      });
      if (response.status === 400) throw new CallError('That doesn’t look like an Indian mobile number. Please check it.');
      if (response.status === 429) throw new CallError('We’ve had a lot of calls. Please try again in an hour.');
      if (!response.ok) throw new Error(`The phone call was refused: HTTP ${response.status}`);
      get('phone-note').textContent = 'Mira is calling you now. Please pick up.';
    } catch (error) {
      console.error(error);
      showMessage(error instanceof CallError ? error.message : 'We couldn’t place the call. Please try again.');
    } finally {
      get('call-phone').disabled = false;
      get('call-phone').textContent = 'Call my phone';
    }
  }

  // Load the SDK before the button works. Browsers allow sound only right after
  // a tap, and a slow download in between could use that up.
  let sdk;
  try {
    const status = await (await fetch('/api/status')).json();
    if (status.voiceNotes && Recorder && mediaDevices?.getUserMedia) {
      get('speak').hidden = false;
      get('speak').addEventListener('click', speak);
    }
    if (!status.ready) {
      showMessage(
        status.voiceNotes
          ? 'Calls aren’t switched on yet. You can already try saying your problem.'
          : 'Calls aren’t switched on yet. The team still has to add its Sarvam details.',
      );
      return;
    }
    if (status.phoneCalls) {
      get('phone-call').hidden = false;
      get('start-call').classList.add('second');
      get('call-phone').addEventListener('click', callPhone);
    }
    if (token) await fillInFromWhatsApp();
    sdk = await loadSdk();
  } catch (error) {
    console.error(error);
    showMessage('This page didn’t load fully. Please refresh it.');
    return;
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (recording) {
      showMessage('Tap Stop first, then start the call.');
      return;
    }
    if (!get('problem').value.trim()) {
      showMessage('Write a line about your problem first.');
      return;
    }
    showMessage('');
    get('after').textContent = '';
    lines.replaceChildren();
    spoken = [];
    form.hidden = true;
    callPanel.hidden = false;
    call = startCall({
      sdk,
      mediaDevices,
      baseUrl: '/api/sarvam/',
      problem: get('problem').value,
      name: get('name').value,
      language: form.elements.language.value,
      onStatus: showStatus,
      onLine: showLine,
      onError: showMessage,
    });
  });

  window.addEventListener('pagehide', sendTranscript);
  get('hang-up').addEventListener('click', () => call.hangUp());
  get('again').addEventListener('click', () => {
    showMessage('');
    callPanel.hidden = true;
    form.hidden = false;
    get('problem').focus();
  });

  get('start-call').disabled = false;
}
