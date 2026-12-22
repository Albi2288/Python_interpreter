# Python Interpreter

**Website:** https://albi2288.github.io/Python_interpreter/

Eine Python-Lernumgebung im Stil von Thonny, die komplett im Browser läuft.

- echtes Python (CPython über [Pyodide](https://pyodide.org)), nichts zu installieren
- `from turtle import *` mit dem Original-Modul `turtle`, inkl. `onkey`, `onclick`, `ontimer`, `done()`
- Shell mit `>>>`, `input()`, Variablen-Ansicht
- Debugger: Schritt für Schritt, Haltepunkte (Klick neben die Zeilennummer)
- Dateien öffnen und speichern

## Tasten

| Taste | Aktion |
|---|---|
| F5 | Ausführen |
| Strg+F5 | Debuggen |
| F6 / F7 / F8 | Über / Hinein / Weiter |
| Strg+F2 | Stop bzw. Neustart |
| Strg+C | Programm abbrechen |
| Strg+S / Strg+O | Speichern / Öffnen |

## Lokal starten

    python -m http.server

Danach `http://localhost:8000` öffnen.

Die Website wird aus dem Branch `gh-pages` veröffentlicht. Nach Änderungen: `git push origin main main:gh-pages`

## Grenzen

Nur die Standardbibliothek; `pip`, `pygame` und eigene `tkinter`-Fenster gehen nicht.

## Fremdbestandteile

Pyodide (MPL 2.0), CodeMirror 5 (MIT), `turtle.py` aus CPython (PSF-Lizenz).
