/* Python läuft in diesem Web Worker, damit die Seite nie einfriert.
   Antworten an das laufende Programm kommen über gemeinsamen Speicher. */
import { loadPyodide } from './vendor/pyodide/pyodide.mjs';

let ctl = null;          // [0] Nachricht liegt bereit, [1] Länge, [2] offene Sendungen
let data = null;
let interrupt = null;
let backend = null;
let pyodide = null;
let gfxOps = [];
let reporter = null;
const inbox = [];        // Ereignisse, die auf das Programm warten
const sleeper = new Int32Array(new SharedArrayBuffer(4));
const decoder = new TextDecoder();

function send(msg) {
  if (ctl) {
    // Bremse, damit Endlosschleifen mit print() die Seite nicht überfluten
    while (Atomics.load(ctl, 2) > 200) {
      Atomics.wait(sleeper, 0, 0, 2);
      pyodide.checkInterrupt();
    }
    Atomics.add(ctl, 2, 1);
  }
  postMessage(msg);
}

function flush() {
  if (!gfxOps.length) return;
  const ops = gfxOps;
  gfxOps = [];
  send({ type: 'gfx', ops });
}

/* Nächste Nachricht von der Seite holen; wartet höchstens timeout ms. */
function receive(timeout) {
  if (!ctl) return null;
  if (Atomics.load(ctl, 0) === 0) {
    if (timeout <= 0) return null;
    Atomics.wait(ctl, 0, 0, timeout);
    if (Atomics.load(ctl, 0) === 0) return null;
  }
  const bytes = data.slice(0, ctl[1]);
  Atomics.store(ctl, 0, 0);
  return JSON.parse(decoder.decode(bytes));
}

function handleStop(msg) {
  if (msg && msg.type === 'stop') {
    interrupt[0] = 2;
    pyodide.checkInterrupt();
  }
}

/* Auf eine bestimmte Antwort warten (input, Debugger, Dialog). */
function waitFor(type) {
  if (!ctl) throw new Error('Eingaben gehen erst, wenn die Seite neu geladen wurde.');
  for (;;) {
    const msg = receive(100);
    pyodide.checkInterrupt();
    if (!msg) continue;
    handleStop(msg);
    if (msg.type === type) return msg;
    inbox.push(msg);
  }
}

const web = {
  gfx(json) {
    gfxOps.push(JSON.parse(json));
    if (gfxOps.length > 3000) flush();
  },
  flush,
  out(stream, text) { flush(); send({ type: stream, text }); },
  poll_event(timeout) {
    pyodide.checkInterrupt();
    if (inbox.length) return JSON.stringify(inbox.shift());
    const msg = receive(Math.min(timeout, 50));
    handleStop(msg);
    pyodide.checkInterrupt();
    return msg ? JSON.stringify(msg) : undefined;
  },
  sleep(seconds) {
    const end = performance.now() + seconds * 1000;
    for (;;) {
      pyodide.checkInterrupt();
      const left = end - performance.now();
      if (left <= 0) return;
      if (ctl) Atomics.wait(sleeper, 0, 0, Math.min(left, 50));
    }
  },
  read_line() {
    send({ type: 'input' });
    const value = waitFor('input').value;
    return value === null ? undefined : value;
  },
  ask(title, prompt) {
    flush();
    send({ type: 'ask', title, prompt });
    const value = waitFor('answer').value;
    return value === null ? undefined : value;
  },
  message(title, text) { send({ type: 'message', title, text }); },
  pause(json) {
    flush();
    send({ type: 'paused', state: JSON.parse(json) });
    return waitFor('debug').command;
  },
  variables(json) { send({ type: 'variables', rows: JSON.parse(json) }); },
  error_line(line) { send({ type: 'errorline', line }); },
  waiting_for_events() { send({ type: 'listening' }); },
  set_reporter(fn) { reporter = fn.copy ? fn.copy() : fn; },
  report_exception(exc) { reporter(exc); },
};

async function init(msg) {
  if (msg.shared) {
    ctl = new Int32Array(msg.shared.ctl);
    data = new Uint8Array(msg.shared.data);
    interrupt = new Uint8Array(msg.shared.interrupt);
  }
  pyodide = await loadPyodide({ indexURL: 'vendor/pyodide/' });
  if (interrupt) pyodide.setInterruptBuffer(interrupt);
  pyodide.FS.mkdirTree('/app');
  pyodide.FS.mkdirTree('/home/pyodide');
  for (const name of ['turtle.py', 'tkinter_shim.py', 'backend.py', 'colors.py']) {
    const res = await fetch('py/' + name);
    if (!res.ok) throw new Error(name + ' konnte nicht geladen werden');
    pyodide.FS.writeFile('/app/' + name, await res.text());
  }
  pyodide.registerJsModule('_web', web);
  pyodide.runPython("import sys; sys.path.insert(0, '/app'); sys.path.insert(0, '/home/pyodide')");
  backend = pyodide.pyimport('backend');
  postMessage({ type: 'ready', version: backend.version() });
}

onmessage = async (event) => {
  const msg = event.data;
  try {
    if (msg.type === 'init') return await init(msg);
    if (msg.type === 'file') {
      pyodide.FS.writeFile('/home/pyodide/' + msg.name, new Uint8Array(msg.bytes));
      return;
    }
    inbox.length = 0;
    gfxOps = [];
    if (msg.type === 'run') backend.run(msg.source, msg.filename, msg.step, JSON.stringify(msg.breakpoints));
    else if (msg.type === 'shell') backend.shell(msg.line);
  } catch (error) {
    const text = String(error && error.message || error);
    postMessage({ type: 'err', text: (text.includes('KeyboardInterrupt') ? 'KeyboardInterrupt' : text) + '\n' });
  }
  flush();
  postMessage({ type: 'done' });
};
