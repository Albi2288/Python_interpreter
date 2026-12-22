"""Ersatz für tkinter im Browser.

Enthält genau so viel von tkinter, wie das Original-Modul ``turtle`` braucht.
Gezeichnet wird auf der Webseite: jede Änderung geht als kleiner Befehl an
JavaScript (``_web.gfx``).
"""
import heapq
import json
import sys
import time
import types

import _web
from colors import COLORS

ROUND = "round"
SUNKEN = "sunken"
HORIZONTAL = "horizontal"
VERTICAL = "vertical"
END = "end"
BOTH = "both"
LEFT = "left"
RIGHT = "right"
TOP = "top"
BOTTOM = "bottom"
X = "x"
Y = "y"


class TclError(Exception):
    pass


def _emit(*op):
    _web.gfx(json.dumps(op))


def color_to_hex(color):
    if not isinstance(color, str):
        raise TclError("unknown color name %r" % (color,))
    if color == "":
        return ""
    if color.startswith("#"):
        digits = color[1:]
        n = len(digits) // 3
        if len(digits) in (3, 6, 9, 12) and all(c in "0123456789abcdefABCDEF" for c in digits):
            return "#" + "".join((digits[i * n:(i + 1) * n] * 2)[:2] for i in range(3))
        raise TclError('unknown color name "%s"' % color)
    name = color.lower().replace(" ", "")
    if name in COLORS:
        return COLORS[name]
    base = name.rstrip("0123456789")
    number = name[len(base):]
    if number:
        n = int(number)
        if base in ("gray", "grey") and n <= 100:
            v = round(n * 2.55)
            return "#%02x%02x%02x" % (v, v, v)
        if base in COLORS and 1 <= n <= 4:
            f = (1.0, 0.93, 0.80, 0.55)[n - 1]
            rgb = COLORS[base]
            return "#" + "".join("%02x" % int(int(rgb[i:i + 2], 16) * f) for i in (1, 3, 5))
    raise TclError('unknown color name "%s"' % color)


# --------------------------------------------------------------- Ereignisse

_timers = []       # (Zeitpunkt, Nummer, Funktion, Argumente)
_timer_no = 0
_dispatching = False
_root = None


def _report(exc):
    _web.report_exception(exc)


def _call(fun, *args):
    try:
        fun(*args)
    except KeyboardInterrupt:
        raise
    except Exception as exc:  # wie Tk: Fehler anzeigen, weiterlaufen
        if type(exc).__name__ != "Terminator":
            _report(exc)


def _run_timers():
    now = time.monotonic()
    due = []
    while _timers and _timers[0][0] <= now:
        due.append(heapq.heappop(_timers))
    for _, _, fun, args in due:
        _call(fun, *args)


def _dispatch(msg):
    if _root is None or _root.canvas is None:
        return
    _root.canvas._event(msg)


def process_events():
    """Alle wartenden Ereignisse abarbeiten (ohne zu warten)."""
    global _dispatching
    if _dispatching:
        return
    _dispatching = True
    try:
        for _ in range(100):
            raw = _web.poll_event(0)
            if raw is None:
                break
            _dispatch(json.loads(raw))
        _run_timers()
    finally:
        _dispatching = False


def wants_events():
    """Gibt es etwas, worauf das Fenster noch wartet?"""
    if _root is None or _root.canvas is None:
        return False
    c = _root.canvas
    return bool(_timers or c.bindings or c.tag_bindings)


def mainloop(n=0):
    global _dispatching
    if _root is None:
        return
    outer, _dispatching = _dispatching, False
    _web.flush()
    _web.waiting_for_events()
    try:
        while _root is not None and not _root.destroyed:
            wait = 1000
            if _timers:
                wait = max(0, min(wait, (_timers[0][0] - time.monotonic()) * 1000))
            raw = _web.poll_event(wait)
            if raw is not None:
                _dispatch(json.loads(raw))
            _run_timers()
    except KeyboardInterrupt:
        raise SystemExit  # Stop beim offenen Fenster: still beenden
    finally:
        _dispatching = outer


done = mainloop


# ----------------------------------------------------------------- Widgets

class Misc:
    def __init__(self, *args, **kwargs):
        pass

    @property
    def tk(self):
        return self

    def pack(self, *args, **kwargs):
        pass

    grid = grid_forget = rowconfigure = columnconfigure = pack

    # wie in echtem tkinter gehören diese Methoden zu jedem Fensterelement
    def bind(self, *args, **kwargs):
        pass

    def unbind(self, *args, **kwargs):
        pass

    def winfo_rgb(self, color):
        h = color_to_hex(color) or "#000000"
        return tuple(int(h[i:i + 2], 16) * 257 for i in (1, 3, 5))

    def winfo_width(self):
        return _root.width if _root else 0

    def winfo_height(self):
        return _root.height if _root else 0

    def winfo_toplevel(self):
        return _root

    def update(self):
        _web.flush()
        process_events()

    def after(self, ms, func=None, *args):
        global _timer_no
        if func is None:
            _web.flush()
            _web.sleep(ms / 1000)
            return
        _timer_no += 1
        heapq.heappush(_timers, (time.monotonic() + ms / 1000, _timer_no, func, args))
        return _timer_no

    def after_idle(self, func, *args):
        return self.after(0, func, *args)


    def mainloop(self, n=0):
        mainloop(n)


class Frame(Misc):
    pass


class Scrollbar(Misc):
    def set(self, *args):
        pass


class Tk(Misc):
    def __init__(self, *args, **kwargs):
        global _root
        _root = self
        self.canvas = None
        self.destroyed = False
        self.width, self.height = 640, 600
        _emit("win", self.width, self.height)

    def title(self, text=None):
        if text is not None:
            _emit("title", str(text))

    def geometry(self, spec=None):
        if spec:
            size = spec.replace("-", "+").split("+")[0]
            w, h = size.split("x")
            self.width, self.height = int(float(w)), int(float(h))
            _emit("win", self.width, self.height)

    def wm_protocol(self, *args):
        pass

    protocol = wm_protocol

    def winfo_screenwidth(self):
        return 1280

    def winfo_screenheight(self):
        return 800

    def destroy(self):
        global _root
        self.destroyed = True
        _timers.clear()
        if self.canvas is not None:
            self.canvas.bindings.clear()
            self.canvas.tag_bindings.clear()
        if _root is self:
            _root = None
        _emit("bye")
        _web.flush()


class PhotoImage:
    _no = 0

    def __init__(self, name=None, cnf=None, master=None, width=None, height=None, file=None, **kw):
        PhotoImage._no += 1
        self.name = "img%d" % PhotoImage._no
        self.url = ""
        if file is not None:
            import base64
            try:
                with open(file, "rb") as fh:
                    data = fh.read()
            except OSError as exc:
                raise TclError(str(exc))
            self.url = "data:image/%s;base64,%s" % (
                str(file).rsplit(".", 1)[-1].lower(), base64.b64encode(data).decode())

    def blank(self):
        self.url = ""


class Canvas(Misc):
    def __init__(self, master=None, width=600, height=500, bg=None, **kw):
        bg = bg or "white"
        self.items = {}            # id -> [art, koordinaten, optionen]
        self.next_id = 0
        self.bindings = {}         # Ereignis -> [Funktionen]
        self.tag_bindings = {}     # (id, Ereignis) -> [Funktionen]
        self.options = {"width": width, "height": height, "bg": bg}
        if isinstance(master, Tk):
            master.canvas = self
        _emit("d", "all")
        _emit("bg", color_to_hex(bg) or "#ffffff")

    # -- Objekte
    def _create(self, kind, coords, opts):
        if len(coords) == 1 and isinstance(coords[0], (tuple, list)):
            coords = coords[0]
        self.next_id += 1
        item = self.next_id
        self.items[item] = [kind, list(coords), {}]
        _emit("c", item, kind, list(coords))
        if opts:
            self.itemconfigure(item, **opts)
        return item

    def create_line(self, *coords, **opts):
        return self._create("line", coords, opts)

    def create_polygon(self, *coords, **opts):
        return self._create("polygon", coords, opts)

    def create_text(self, *coords, **opts):
        return self._create("text", coords, opts)

    def create_image(self, *coords, **opts):
        return self._create("image", coords, opts)

    def coords(self, item, *args):
        if item not in self.items:
            return []
        if not args:
            return list(self.items[item][1])
        if len(args) == 1 and isinstance(args[0], (tuple, list)):
            args = args[0]
        new = [float(a) for a in args]
        if new != self.items[item][1]:
            self.items[item][1] = new
            _emit("k", item, new)

    def itemconfigure(self, item, **opts):
        if item not in self.items:
            return
        send = {}
        for key, value in opts.items():
            if key in ("fill", "outline"):
                value = color_to_hex(value)
            elif key == "image":
                value = getattr(value, "url", "")
            elif key == "font":
                font = value if isinstance(value, (tuple, list)) else (value,)
                value = [str(font[0]), font[1] if len(font) > 1 else 8,
                         " ".join(map(str, font[2:]))]
            elif key == "text":
                value = str(value)
            if self.items[item][2].get(key) != value:
                self.items[item][2][key] = value
                send[key] = value
        if send:
            _emit("o", item, send)

    itemconfig = itemconfigure

    def delete(self, *items):
        for item in items:
            if item == "all":
                self.items.clear()
                self.tag_bindings.clear()
            else:
                self.items.pop(item, None)
                for key in [k for k in self.tag_bindings if k[0] == item]:
                    del self.tag_bindings[key]
            _emit("d", item)

    def tag_raise(self, item, above=None):
        if item in self.items and next(reversed(self.items)) != item:
            self.items[item] = self.items.pop(item)
            _emit("r", item)

    def tag_lower(self, item, below=None):
        if item in self.items:
            rest = self.items
            first = {item: rest.pop(item)}
            first.update(rest)
            self.items = first
            _emit("l", item)

    def find_all(self):
        return tuple(self.items)

    def type(self, item):
        return self.items[item][0] if item in self.items else None

    def bbox(self, item, *args):
        kind, coords, opts = self.items[item]
        x, y = coords[0], coords[1]
        _, size, style = opts.get("font", ["Arial", 8, ""])
        size = int(size)
        px = abs(size) * (1 if size < 0 else 4 / 3)
        lines = opts.get("text", "").split("\n")
        width = max(len(line) for line in lines) * px * (0.62 if "bold" in style else 0.55)
        anchor = opts.get("anchor", "center")
        left = x if anchor == "sw" else x - width if anchor == "se" else x - width / 2
        return (int(left), int(y - px * len(lines) * 1.2), int(left + width), int(y))

    # -- Fenster
    def cget(self, key):
        return self.options.get(key, "")

    def config(self, cnf=None, **kw):
        kw.update(cnf or {})
        for key, value in kw.items():
            if value is None:
                continue
            self.options[key] = value
            if key == "bg":
                _emit("bg", color_to_hex(value) or "#ffffff")
            elif key == "scrollregion":
                x1, y1, x2, y2 = value
                _emit("view", (x1 + x2) / 2, (y1 + y2) / 2)

    configure = config

    def canvasx(self, x):
        return x

    def canvasy(self, y):
        return y

    def xview_moveto(self, *args):
        pass

    xview = yview = yview_moveto = focus_force = adjustScrolls = xview_moveto

    # -- Ereignisse
    def bind(self, sequence, func=None, add=None):
        if not add:
            self.bindings[sequence] = []
        self.bindings.setdefault(sequence, []).append(func)

    def unbind(self, sequence, funcid=None):
        self.bindings.pop(sequence, None)

    def tag_bind(self, item, sequence, func=None, add=None):
        if not add:
            self.tag_bindings[(item, sequence)] = []
        self.tag_bindings.setdefault((item, sequence), []).append(func)

    def tag_unbind(self, item, sequence, funcid=None):
        self.tag_bindings.pop((item, sequence), None)

    def _event(self, msg):
        event = types.SimpleNamespace(x=msg.get("x", 0), y=msg.get("y", 0),
                                      keysym=msg.get("key", ""))
        kind = msg["type"]
        if kind in ("keydown", "keyup"):
            word = "KeyPress" if kind == "keydown" else "KeyRelease"
            funcs = self.bindings.get("<%s-%s>" % (word, event.keysym))
            if funcs is None:
                funcs = self.bindings.get("<%s>" % word, [])
            for fun in list(funcs):
                _call(fun, event)
            return
        num = msg.get("button", 1)
        sequence = {"down": "<Button-%s>", "up": "<Button%s-ButtonRelease>",
                    "drag": "<Button%s-Motion>"}[kind] % num
        for item in msg.get("items", []):
            for fun in list(self.tag_bindings.get((item, sequence), [])):
                _call(fun, event)
        for fun in list(self.bindings.get(sequence, [])):
            _call(fun, event)


# ----------------------------------------------------------------- Dialoge

def _askstring(title, prompt, **kw):
    return _web.ask(str(title), str(prompt))


def _askfloat(title, prompt, initialvalue=None, minvalue=None, maxvalue=None, **kw):
    hint = str(prompt)
    while True:
        answer = _web.ask(str(title), hint)
        if answer is None:
            return None
        if answer.strip() == "" and initialvalue is not None:
            return float(initialvalue)
        try:
            value = float(answer.replace(",", "."))
        except ValueError:
            hint = "%s\n(Bitte eine Zahl eingeben)" % prompt
            continue
        if minvalue is not None and value < minvalue:
            hint = "%s\n(Mindestens %s)" % (prompt, minvalue)
        elif maxvalue is not None and value > maxvalue:
            hint = "%s\n(Höchstens %s)" % (prompt, maxvalue)
        else:
            return value


def _show(title=None, message=None, **kw):
    _web.message(str(title or ""), str(message or ""))
    return "ok"


simpledialog = types.ModuleType("tkinter.simpledialog")
simpledialog.askstring = _askstring
simpledialog.askfloat = _askfloat
simpledialog.askinteger = lambda *a, **k: (lambda v: None if v is None else int(v))(_askfloat(*a, **k))

messagebox = types.ModuleType("tkinter.messagebox")
messagebox.showinfo = messagebox.showwarning = messagebox.showerror = _show

sys.modules["tkinter.simpledialog"] = simpledialog
sys.modules["tkinter.messagebox"] = messagebox


def reset():
    """Vor jedem neuen Programmlauf."""
    global _root, _dispatching
    _root = None
    _dispatching = False
    _timers.clear()
