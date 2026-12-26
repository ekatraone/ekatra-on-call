import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { mount } from '../public/page.js';
import { recordVoiceNote } from '../public/voice-note.js';

console.error = () => {};

/** Just enough of a page for the voice note button. It doesn't replace a real phone. */
function fakePage() {
  const make = () => ({
    classList: { add() {} }, dataset: {}, listeners: {}, elements: { language: {} }, textContent: '', value: '', hidden: false,
    append() {}, replaceChildren() {}, focus() {},
    addEventListener(type, listener) { this.listeners[type] = listener; },
  });
  const elements = {};
  const document = { createElement: make, getElementById: (id) => (elements[id] ??= make()) };
  document.getElementById('speak').hidden = true;
  for (const id of ['problem', 'phone']) document.getElementById(id);
  return { window: { document, location: { pathname: '/' }, addEventListener() {} }, elements };
}

function fakeMicrophone() {
  const tracks = [];
  const getUserMedia = async () => {
    const track = { live: true, stop() { this.live = false; } };
    tracks.push(track);
    return { getTracks: () => [track] };
  };
  return { mediaDevices: { getUserMedia }, tracks };
}

class FakeRecorder {
  static isTypeSupported = (type) => type === 'audio/mp4';
  state = 'inactive';
  constructor(stream, { mimeType }) { this.mimeType = mimeType; }
  start() { this.state = 'recording'; }
  stop() {
    this.state = 'inactive';
    this.ondataavailable({ data: new Blob(['sound']) });
    this.onstop();
  }
}

async function open({ status = { ready: false, voiceNotes: true }, answer } = {}) {
  const { window, elements } = fakePage();
  const { mediaDevices, tracks } = fakeMicrophone();
  const sent = [];
  await mount({
    window, mediaDevices, Recorder: FakeRecorder, loadSdk: async () => ({}),
    fetch: async (url, options) => {
      if (url === '/api/status') return Response.json(status);
      sent.push({ url, type: options.headers['Content-Type'], size: options.body.size ?? JSON.parse(options.body) });
      return answer();
    },
  });
  return { elements, tracks, sent };
}

test('speaking fills in the problem and the language', async () => {
  const { elements, tracks, sent } = await open({
    answer: () => Response.json({ text: 'गिऱ्हाईक दर विचारतोय', language: 'Marathi' }),
  });
  assert.equal(elements.speak.hidden, false);
  elements.speak.listeners.click();
  await wait(5);
  assert.equal(elements.speak.textContent, 'Stop');
  await elements.speak.listeners.click();
  await wait(5);
  assert.deepEqual(sent, [{ url: '/api/voice-note', type: 'audio/mp4', size: 5 }]);
  assert.equal(elements.problem.value, 'गिऱ्हाईक दर विचारतोय');
  assert.equal(elements.start.elements.language.value, 'Marathi');
  assert.match(elements.heard.textContent, /We heard Marathi/);
  assert.equal(elements.speak.textContent, 'Say it instead');
  assert.ok(tracks.every((track) => !track.live));
});

test('a refused voice note keeps what was typed and says what to do', async () => {
  const { elements } = await open({ answer: () => new Response('', { status: 502 }) });
  elements.problem.value = 'typed';
  elements.speak.listeners.click();
  await wait(5);
  elements.speak.listeners.click();
  await wait(5);
  assert.equal(elements.problem.value, 'typed');
  assert.match(elements.message.textContent, /Try again, or type it/);
  assert.equal(elements.speak.disabled, false);
});

test('the button stays hidden without a key', async () => {
  const { elements } = await open({ status: { ready: false, voiceNotes: false } });
  assert.equal(elements.speak.hidden, true);
});

test('a recording stops by itself before Saaras’s limit', async () => {
  const { mediaDevices, tracks } = fakeMicrophone();
  const { done } = await recordVoiceNote({ mediaDevices, Recorder: FakeRecorder, maxMs: 5 });
  assert.equal((await done).size, 5);
  assert.ok(tracks.every((track) => !track.live));
});

test('“Call my phone” sends the number and says that Mira is calling', async () => {
  const statuses = [200, 400];
  const { elements, sent } = await open({
    status: { ready: true, voiceNotes: true, phoneCalls: true },
    answer: () => new Response('{}', { status: statuses.shift() }),
  });
  assert.equal(elements['phone-call'].hidden, false);
  await elements['call-phone'].listeners.click();
  assert.match(elements.message.textContent, /problem first/);
  elements.problem.value = 'Price?';
  elements.phone.value = '9876543210';
  elements.start.elements.language.value = 'Hindi';
  await elements['call-phone'].listeners.click();
  assert.deepEqual(sent, [{
    url: '/api/phone-call', type: 'application/json',
    size: { phone: '9876543210', problem: 'Price?', name: '', language: 'Hindi' },
  }]);
  assert.match(elements['phone-note'].textContent, /calling you now/);
  await elements['call-phone'].listeners.click();
  assert.match(elements.message.textContent, /Indian mobile number/);
  assert.equal(elements['call-phone'].disabled, false);
});
