/* Oberfläche: Editor, Shell, Debugger und die Verbindung zum Python-Worker. */
const $ = (id) => document.getElementById(id);

const EXAMPLES = {
  'Hallo Welt': 'name = input("Wie heißt du? ")\nprint("Hallo", name)\n',
  'Turtle: Stern': 'from turtle import *\n\ncolor("red", "yellow")\nbegin_fill()\nfor i in range(36):\n    forward(200)\n    left(170)\nend_fill()\ndone()\n',
  'Turtle: Spirale': 'from turtle import *\n\nbgcolor("black")\nspeed(0)\nfarben = ["red", "orange", "yellow", "green", "cyan", "violet"]\nfor i in range(180):\n    pencolor(farben[i % 6])\n    width(i / 60 + 1)\n    forward(i)\n    left(59)\ndone()\n',
  'Turtle: Steuern mit Pfeiltasten': 'from turtle import *\n\nshape("turtle")\nwrite("Klick hier, dann Pfeiltasten!", align="center")\n\ndef hoch():\n    setheading(90)\n    forward(20)\n\ndef runter():\n    setheading(270)\n    forward(20)\n\ndef links():\n    setheading(180)\n    forward(20)\n\ndef rechts():\n    setheading(0)\n    forward(20)\n\nonkey(hoch, "Up")\nonkey(runter, "Down")\nonkey(links, "Left")\nonkey(rechts, "Right")\nonscreenclick(goto)\nlisten()\ndone()\n',
  'Debuggen: Summe': 'def summe(zahlen):\n    ergebnis = 0\n    for z in zahlen:\n        ergebnis += z\n    return ergebnis\n\nwerte = [3, 5, 8]\nprint(summe(werte))\n',
};

function load(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function store(key, value) {
  try { localStorage.setItem(key, value); } catch { /* privates Fenster */ }
}

/* ---------------- Editor ---------------- */
const editor = CodeMirror.fromTextArea($('code'), {
  mode: 'python', lineNumbers: true, indentUnit: 4, matchBrackets: true, autoCloseBrackets: true,
  gutters: ['breakpoints', 'CodeMirror-linenumbers'],
  extraKeys: {
    Tab: (cm) => cm.somethingSelected() ? cm.indentSelection('add') : cm.replaceSelection(' '.repeat(4 - cm.getCursor().ch % 4)),
    'Shift-Tab': (cm) => cm.indentSelection('subtract'),
    'Ctrl-/': 'toggleComment', 'Cmd-/': 'toggleComment',
  },
});
editor.setValue(load('code', EXAMPLES['Turtle: Stern']));
let filename = load('filename', 'unbenannt.py');
$('filename').textContent = filename;

let activeLine = null, errorLine = null;
function mark(which, line) {
  const cls = which === 'active' ? 'cm-active' : 'cm-error';
  const old = which === 'active' ? activeLine : errorLine;
  if (old) editor.removeLineClass(old, 'background', cls);
  const handle = line ? editor.addLineClass(line - 1, 'background', cls) : null;
  if (line) editor.scrollIntoView({ line: line - 1, ch: 0 }, 60);
  if (which === 'active') activeLine = handle; else errorLine = handle;
}

editor.on('change', () => { store('code', editor.getValue()); mark('error', null); });
editor.on('gutterClick', (cm, line) => {
  const has = cm.lineInfo(line).gutterMarkers?.breakpoints;
  const dot = has ? null : Object.assign(document.createElement('div'), { className: 'bp', textContent: '●' });
  cm.setGutterMarker(line, 'breakpoints', dot);
});
function breakpoints() {
  const lines = [];
  editor.eachLine((h) => { if (h.gutterMarkers?.breakpoints) lines.push(editor.getLineNumber(h) + 1); });
  return lines;
}

/* ---------------- Shell ---------------- */
const shell = $('shell'), output = $('output'), input = $('shellinput');
/* Ausgaben sammeln und höchstens einmal pro Bild zeichnen */
let pendingText = [], printQueued = false;
function print(text, cls) {
  const last = pendingText.at(-1);
  if (last && last[1] === cls && last[0].length < 4000) last[0] += text;
  else pendingText.push([text, cls]);
  if (pendingText.length > 60) pendingText.shift();
  if (!printQueued) { printQueued = true; setTimeout(renderOutput, 16); }
}
function renderOutput() {
  printQueued = false;
  if (!pendingText.length) return;
  const atEnd = shell.scrollHeight - shell.scrollTop - shell.clientHeight < 40;
  for (const [text, cls] of pendingText) {
    let last = output.lastElementChild;
    if (!last || last.dataset.cls !== (cls || '') || last.textContent.length > 4000) {
      last = document.createElement('span');
      last.dataset.cls = last.className = cls || '';
      output.append(last);
    }
    last.append(text);
  }
  pendingText = [];
  while (output.childNodes.length > 60) output.firstChild.remove();
  if (atEnd) shell.scrollTop = shell.scrollHeight;
}
function freshLine() {
  renderOutput();
  const text = output.textContent;
  if (text && !text.endsWith('\n')) print('\n');
}

const history_ = JSON.parse(load('history', '[]'));
let historyPos = history_.length;

/* ---------------- Verbindung zu Python ---------------- */
let worker, shared, state = 'loading', queue = [], files = [];

const turtleView = createTurtleView({
  panel: $('turtlepanel'), stage: $('stage'), canvas: $('canvas'), title: $('turtletitle'),
  sendEvent: (event) => { if (state === 'running' || state === 'listening') push(event); },
});

/* Nachrichten an ein laufendes Programm (über gemeinsamen Speicher) */
let pumping = false;
function push(msg) {
  if (!shared) return;
  // viele Mausbewegungen zusammenfassen
  if (msg.type === 'drag' && queue.at(-1)?.type === 'drag') queue.pop();
  queue.push(msg);
  pump();
}
function pump() {
  if (pumping || !queue.length) return;
  const ctl = new Int32Array(shared.ctl);
  if (Atomics.load(ctl, 0) === 0) {
    let bytes = new TextEncoder().encode(JSON.stringify(queue.shift()));
    if (bytes.length > shared.data.byteLength) bytes = new TextEncoder().encode('{"type":"input","value":""}');
    new Uint8Array(shared.data).set(bytes);
    ctl[1] = bytes.length;
    Atomics.store(ctl, 0, 1);
    Atomics.notify(ctl, 0);
  }
  if (queue.length) {
    pumping = true;
    setTimeout(() => { pumping = false; pump(); }, 4);
  }
}

const STATUS = {
  loading: 'Python wird geladen …', ready: 'Bereit', running: 'Programm läuft …',
  listening: 'Turtle-Fenster wartet auf Eingaben (Stop oder ✕ beendet)', input: 'Wartet auf deine Eingabe in der Shell',
  paused: 'Angehalten – F6 Über, F7 Hinein, F8 Weiter',
};
function setState(next) {
  state = next;
  $('status').textContent = STATUS[next];
  const idle = next === 'ready', paused = next === 'paused';
  $('run').disabled = $('debug').disabled = next === 'loading';
  for (const id of ['over', 'into', 'out', 'resume']) $(id).disabled = !paused;
  const typing = idle || next === 'input';
  $('prompt').hidden = !idle;
  input.hidden = !typing;
  if (next === 'input') { input.focus(); shell.scrollTop = shell.scrollHeight; }
}

function startWorker() {
  queue = [];
  shared = null;
  if (window.crossOriginIsolated) {
    shared = { ctl: new SharedArrayBuffer(16), data: new SharedArrayBuffer(1 << 20), interrupt: new SharedArrayBuffer(1) };
  }
  worker = new Worker('worker.js', { type: 'module' });
  worker.onmessage = onMessage;
  worker.onerror = (e) => print('Python konnte nicht gestartet werden: ' + e.message + '\n', 'err');
  worker.postMessage({ type: 'init', shared });
  setState('loading');
}

let pending = null;                  // Lauf, der nach dem Neustart starten soll
let stopTimer = null;

function onMessage(event) {
  if (event.target !== worker) return;
  const msg = event.data;
  if (shared && !['ready', 'done'].includes(msg.type)) {
    Atomics.sub(new Int32Array(shared.ctl), 2, 1);
  }
  switch (msg.type) {
    case 'ready':
      $('version').textContent = msg.version;
      files.forEach((file) => worker.postMessage({ type: 'file', ...file }));
      setState('ready');
      if (pending) { const job = pending; pending = null; job(); }
      break;
    case 'out': print(msg.text); break;
    case 'err': print(msg.text, 'err'); break;
    case 'gfx': turtleView.apply(msg.ops); break;
    case 'input': renderOutput(); setState('input'); break;
    case 'listening': setState('listening'); break;
    case 'ask': ask(msg.title, msg.prompt, true).then((value) => push({ type: 'answer', value })); break;
    case 'message': ask(msg.title, msg.text, false); break;
    case 'variables': showVariables(msg.rows); break;
    case 'errorline': mark('error', msg.line); break;
    case 'paused':
      setState('paused');
      mark('active', msg.state.line);
      showVariables(msg.state.globals, msg.state.locals, msg.state.stack);
      break;
    case 'done':
      clearTimeout(stopTimer);
      mark('active', null);
      if ($('dialog').open) $('dialog').close('cancel');
      freshLine();
      if (shared) new Int32Array(shared.ctl).fill(0);
      queue = [];
      setState('ready');
      if (pending) { const job = pending; pending = null; job(); }
      break;
  }
}

function restart() {
  clearTimeout(stopTimer);
  worker.terminate();
  mark('active', null);
  if ($('dialog').open) $('dialog').close('cancel');
  freshLine();
  print('--- Python wurde neu gestartet ---\n', 'info');
  startWorker();
}

/* Laufendes Programm beenden: erst freundlich (KeyboardInterrupt), dann hart */
function interruptProgram() {
  if (state === 'ready' || state === 'loading') return;
  if (!shared) return restart();
  freshLine();
  new Uint8Array(shared.interrupt)[0] = 2;
  push({ type: 'stop' });
  clearTimeout(stopTimer);
  stopTimer = setTimeout(restart, 1500);
}

function start(step) {
  if (state === 'loading') return;
  if (state !== 'ready') { pending = () => start(step); return interruptProgram(); }
  if (step && !shared) return print('Der Debugger braucht einen Neuladen der Seite.\n', 'err');
  turtleView.reset();
  mark('error', null);
  showVariables([]);
  freshLine();
  print(`>>> %${step ? 'Debug' : 'Run'} ${filename}\n`, 'info');
  if (shared) new Uint8Array(shared.interrupt)[0] = 0;
  setState('running');
  worker.postMessage({ type: 'run', source: editor.getValue(), filename, step, breakpoints: shared ? breakpoints() : [] });
}

function step(command) {
  if (state !== 'paused') return;
  mark('active', null);
  setState('running');
  push({ type: 'debug', command });
}

function submitShell() {
  const line = input.value;
  input.value = '';
  input.rows = 1;
  if (state === 'input') {
    print(line + '\n', 'typed');
    setState('running');
    push({ type: 'input', value: line });
    return;
  }
  if (state !== 'ready') return;
  print('>>> ' + line.replace(/\n/g, '\n... ') + '\n', 'typed');
  if (!line.trim()) return;
  history_.push(line);
  history_.splice(0, history_.length - 100);
  historyPos = history_.length;
  store('history', JSON.stringify(history_));
  if (shared) new Uint8Array(shared.interrupt)[0] = 0;
  setState('running');
  worker.postMessage({ type: 'shell', line });
}

input.addEventListener('keydown', (e) => {
  const text = input.value;
  if (e.key === 'Enter' && !e.shiftKey) {
    // offene Blöcke (z. B. "for …:") gehen in der nächsten Zeile weiter
    const block = state === 'ready' && (/:\s*$/.test(text) || text.includes('\n') && !/\n\s*$/.test(text));
    if (block) {
      e.preventDefault();
      const last = text.split('\n').at(-1);
      const indent = last.match(/^\s*/)[0] + (/:\s*$/.test(last) ? '    ' : '');
      input.setRangeText('\n' + indent, input.selectionStart, input.selectionEnd, 'end');
      input.rows = input.value.split('\n').length;
    } else {
      e.preventDefault();
      submitShell();
    }
  } else if (state === 'ready' && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !text.includes('\n')) {
    e.preventDefault();
    historyPos = Math.max(0, Math.min(history_.length, historyPos + (e.key === 'ArrowUp' ? -1 : 1)));
    input.value = history_[historyPos] || '';
    input.rows = input.value.split('\n').length;
  }
});
input.addEventListener('input', () => { input.rows = input.value.split('\n').length; });
shell.addEventListener('click', () => { if (!getSelection().toString()) input.focus(); });
$('clear').onclick = () => { pendingText = []; output.textContent = ''; };

/* ---------------- Variablen ---------------- */
function showVariables(globals, locals, stack) {
  const box = $('vars');
  box.textContent = '';
  $('stack').textContent = stack ? stack.join(' → ') : '';
  const table = document.createElement('table');
  const section = (heading, rows) => {
    table.insertRow().append(Object.assign(document.createElement('th'), { colSpan: 2, textContent: heading }));
    for (const [name, value] of rows) {
      const row = table.insertRow();
      row.insertCell().textContent = name;
      row.insertCell().textContent = value;
    }
  };
  if (locals) section('Lokale Variablen', locals);
  if (globals.length) section('Globale Variablen', globals);
  box.append(table);
}

/* ---------------- Dialog ---------------- */
function ask(title, text, withInput) {
  const dialog = $('dialog');
  if (dialog.open) dialog.close('cancel');
  $('dialogtitle').textContent = title;
  $('dialogtext').textContent = text;
  $('dialoginput').hidden = $('dialogcancel').hidden = !withInput;
  $('dialoginput').value = '';
  dialog.returnValue = 'cancel';
  dialog.showModal();
  if (withInput) $('dialoginput').focus();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok' ? $('dialoginput').value : null), { once: true });
  });
}
$('dialoginput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); $('dialog').close('ok'); }
});

/* ---------------- Knöpfe und Tasten ---------------- */
function setFile(name, code) {
  filename = name;
  store('filename', name);
  $('filename').textContent = name;
  editor.setValue(code);
  editor.eachLine((h) => editor.setGutterMarker(h, 'breakpoints', null));
}
function mayDiscard() {
  const code = editor.getValue();
  return !code.trim() || Object.values(EXAMPLES).includes(code) || confirm('Aktuellen Code verwerfen? (Vorher ggf. speichern)');
}

async function save() {
  if (window.showSaveFilePicker) {
    try {
      const handle = await showSaveFilePicker({ suggestedName: filename, types: [{ description: 'Python', accept: { 'text/x-python': ['.py'] } }] });
      const writable = await handle.createWritable();
      await writable.write(editor.getValue());
      await writable.close();
      filename = handle.name;
      store('filename', filename);
      $('filename').textContent = filename;
      return;
    } catch (error) {
      if (error.name === 'AbortError') return;
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([editor.getValue()], { type: 'text/x-python' }));
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

$('new').onclick = () => { if (mayDiscard()) setFile('unbenannt.py', ''); };
$('open').onclick = () => $('filepick').click();
$('filepick').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file && mayDiscard()) setFile(file.name, await file.text());
};
$('save').onclick = save;
$('upload').onclick = () => $('datapick').click();
$('datapick').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const entry = { name: file.name, bytes: await file.arrayBuffer() };
  files = files.filter((f) => f.name !== entry.name).concat(entry);
  if (state !== 'loading') worker.postMessage({ type: 'file', ...entry });
  freshLine();
  print(`Datei „${file.name}“ steht deinem Programm zur Verfügung.\n`, 'info');
};
for (const name of Object.keys(EXAMPLES)) $('examples').add(new Option(name, name));
$('examples').onchange = (e) => {
  const name = e.target.value;
  e.target.value = '';
  if (name && mayDiscard()) setFile('unbenannt.py', EXAMPLES[name]);
};

$('run').onclick = () => start(false);
$('debug').onclick = () => start(true);
$('over').onclick = () => step('over');
$('into').onclick = () => step('into');
$('out').onclick = () => step('out');
$('resume').onclick = () => step('run');
$('stop').onclick = () => {
  pending = null;
  if (state === 'ready') { turtleView.reset(); restart(); } else interruptProgram();
};
$('closeturtle').onclick = () => {
  if (state === 'listening') interruptProgram();
  turtleView.reset();
};

window.addEventListener('keydown', (e) => {
  const ctrl = e.ctrlKey || e.metaKey;
  let action = null;
  if (e.key === 'F5') action = () => start(ctrl);
  else if (ctrl && e.key === 'F2') action = () => $('stop').click();
  else if (e.key === 'F6') action = () => step('over');
  else if (e.key === 'F7') action = () => step('into');
  else if (e.key === 'F8') action = () => step('run');
  else if (ctrl && e.key === 's') action = save;
  else if (ctrl && e.key === 'o') action = () => $('open').click();
  else if (ctrl && e.key === 'c' && state !== 'ready' && !getSelection().toString() && !editor.somethingSelected()) action = interruptProgram;
  if (action) { e.preventDefault(); action(); }
}, true);

/* ---------------- Größen verschieben ---------------- */
function splitter(handle, apply) {
  handle.addEventListener('pointerdown', (down) => {
    handle.setPointerCapture(down.pointerId);
    const move = (e) => { apply(e); editor.refresh(); };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', () => handle.removeEventListener('pointermove', move), { once: true });
  });
}
splitter($('split-shell'), (e) => {
  const rect = $('left').getBoundingClientRect();
  $('shellpanel').style.height = Math.max(60, Math.min(rect.height - 80, rect.bottom - e.clientY)) + 'px';
});
splitter($('split-side'), (e) => {
  $('right').style.width = Math.max(200, Math.min(innerWidth - 260, innerWidth - e.clientX - 6)) + 'px';
});

/* ---------------- Start ---------------- */
async function boot() {
  setState('loading');
  if (!window.crossOriginIsolated && 'serviceWorker' in navigator && window.isSecureContext) {
    let reloaded = false;
    try { reloaded = sessionStorage.getItem('isolated') === '1'; } catch { reloaded = true; }
    try {
      await navigator.serviceWorker.register('sw.js');
      await navigator.serviceWorker.ready;
      if (!reloaded) {
        sessionStorage.setItem('isolated', '1');
        location.reload();
        return;
      }
    } catch { /* ohne Service Worker weitermachen */ }
  }
  if (window.crossOriginIsolated) {
    try { sessionStorage.removeItem('isolated'); } catch { /* egal */ }
  } else {
    print('Hinweis: input(), Tasten und Debugger gehen hier nicht. Lade die Seite neu oder nutze Chrome, Edge oder Firefox.\n', 'err');
  }
  startWorker();
}
boot();
