"""Führt das Programm aus: Ausführen, Shell, input() und Debugger."""
import builtins
import codeop
import io
import json
import linecache
import os
import reprlib
import sys
import time
import traceback
import types

import _web

MAIN = "<Programm>"
SHELL = "<Shell>"

sys.modules["tkinter"] = __import__("tkinter_shim")
tk = sys.modules["tkinter"]

_repr = reprlib.Repr()
_repr.maxstring = _repr.maxother = 120
_repr.maxlist = _repr.maxtuple = _repr.maxset = _repr.maxdict = 20

namespace = {}
breakpoints = set()
debug = {"mode": "run", "depth": 0}


class Output(io.TextIOBase):
    def __init__(self, stream):
        self.stream = stream

    def writable(self):
        return True

    def write(self, text):
        if not isinstance(text, str):
            raise TypeError("write() argument must be str, not " + type(text).__name__)
        for i in range(0, len(text), 5000):
            _web.out(self.stream, text[i:i + 5000])
        return len(text)


class Input(io.TextIOBase):
    def readable(self):
        return True

    def readline(self, size=-1):
        _web.flush()
        line = _web.read_line()
        return "" if line is None else line + "\n"


def web_input(prompt=""):
    sys.stdout.write(str(prompt))
    _web.flush()
    line = _web.read_line()
    if line is None:
        raise EOFError
    return line


def web_sleep(seconds):
    if seconds < 0:
        raise ValueError("sleep length must be non-negative")
    _web.flush()
    _web.sleep(seconds)


sys.stdout = Output("out")
sys.stderr = Output("err")
sys.stdin = Input()
builtins.input = web_input
time.sleep = web_sleep


def format_error(exc):
    """Traceback nur mit den Zeilen aus dem eigenen Programm (wie in Thonny)."""
    if isinstance(exc, SyntaxError):
        return "".join(traceback.format_exception_only(type(exc), exc))
    frames = traceback.extract_tb(exc.__traceback__)
    start = next((i for i, f in enumerate(frames) if f.filename in (MAIN, SHELL)), None)
    text = []
    if start is not None:
        # Interna des Interpreters ausblenden
        frames = [f for f in frames[start:] if f.filename in (MAIN, SHELL)]
        text = ["Traceback (most recent call last):\n"] + traceback.format_list(frames)
    return "".join(text + traceback.format_exception_only(type(exc), exc))


def report_exception(exc):
    sys.stderr.write(format_error(exc))
    lines = [f.lineno for f in traceback.extract_tb(exc.__traceback__) if f.filename == MAIN]
    if isinstance(exc, SyntaxError) and exc.filename == MAIN:
        lines = [exc.lineno]
    if lines:
        _web.error_line(lines[-1])


_web.set_reporter(report_exception)


def variables(mapping):
    rows = []
    for name, value in list(mapping.items()):
        if name.startswith("__") or isinstance(value, types.ModuleType):
            continue
        if callable(value) and getattr(value, "__module__", None) not in ("__main__", None):
            continue  # z. B. alles aus "from turtle import *"
        try:
            if isinstance(value, types.FunctionType):
                shown = "<function %s>" % value.__name__
            elif isinstance(value, type):
                shown = "<class %s>" % value.__name__
            else:
                shown = _repr.repr(value)
        except Exception as exc:
            shown = "<%s>" % type(exc).__name__
        rows.append([str(name), shown])
    return rows


# ------------------------------------------------------------------ Debugger

def _depth(frame):
    depth = 0
    while frame is not None:
        if frame.f_code.co_filename == MAIN:
            depth += 1
        frame = frame.f_back
    return depth


def _stop_here(frame):
    stack = []
    f = frame
    while f is not None:
        if f.f_code.co_filename == MAIN:
            name = f.f_code.co_name
            stack.append("%s (Zeile %d)" % ("Hauptprogramm" if name == "<module>" else name + "()", f.f_lineno))
        f = f.f_back
    state = {
        "line": frame.f_lineno,
        "stack": stack[::-1],
        "globals": variables(frame.f_globals),
        "locals": None if frame.f_code.co_name == "<module>" else variables(frame.f_locals),
    }
    command = _web.pause(json.dumps(state))
    debug["mode"] = command
    debug["depth"] = _depth(frame)


def _trace_line(frame, event, arg):
    if event == "line":
        mode = debug["mode"]
        if (mode == "into"
                or (mode == "over" and _depth(frame) <= debug["depth"])
                or (mode == "out" and _depth(frame) < debug["depth"])
                or frame.f_lineno in breakpoints):
            _stop_here(frame)
    return _trace_line


def _trace(frame, event, arg):
    return _trace_line if frame.f_code.co_filename == MAIN else None


# ---------------------------------------------------------------- Ausführen

def run(source, filename, step, points):
    """Ein Programm ausführen (wie F5 in Thonny)."""
    breakpoints.clear()
    breakpoints.update(json.loads(points))
    debug["mode"] = "into" if step else "run"
    tk.reset()
    sys.modules.pop("turtle", None)
    module = types.ModuleType("__main__")
    sys.modules["__main__"] = module
    namespace.clear()
    namespace.update(module.__dict__)
    module.__dict__.update(namespace)
    g = module.__dict__
    g["__builtins__"] = builtins
    namespace["globals"] = g
    sys.argv = [filename]
    linecache.cache[MAIN] = (len(source), None, source.splitlines(True), MAIN)
    try:
        code = compile(source, MAIN, "exec")
        if step or breakpoints:
            sys.settrace(_trace)
        try:
            exec(code, g)
        finally:
            sys.settrace(None)
        # Fenster offen lassen, damit onkey/onclick/ontimer auch ohne done() gehen
        _web.variables(json.dumps(variables(g)))
        if tk.wants_events():
            tk.mainloop()
    except SystemExit:
        pass
    except BaseException as exc:
        if type(exc).__name__ != "Terminator":
            report_exception(exc)
    finally:
        sys.settrace(None)
        _web.flush()
        _web.variables(json.dumps(variables(g)))


def shell(line):
    """Eine Eingabe in der Shell (>>>)."""
    g = sys.modules["__main__"].__dict__
    g.setdefault("__builtins__", builtins)
    try:
        try:
            code = codeop.compile_command(line, SHELL, "single")
        except SyntaxError:
            code = compile(line, SHELL, "exec")  # mehrere Anweisungen
        if code is None:
            code = compile(line + "\n", SHELL, "single")
        linecache.cache[SHELL] = (len(line), None, line.splitlines(True), SHELL)
        sys.displayhook = _display
        exec(code, g)
        if tk.wants_events():
            tk.mainloop()
    except SystemExit:
        pass
    except BaseException as exc:
        if type(exc).__name__ != "Terminator":
            report_exception(exc)
    finally:
        _web.flush()
        _web.variables(json.dumps(variables(g)))


def _display(value):
    if value is not None:
        builtins._ = value
        sys.stdout.write(repr(value) + "\n")


def version():
    return "Python " + sys.version.split()[0]
