#!/usr/bin/env python3
"""Servidor local de Galitor.

Sirve la app en http://127.0.0.1:8756 y expone una API mínima para leer/escribir
archivos y descargar imágenes sin los diálogos de permiso del navegador.

Uso: ejecuta Galitor.exe o `python editor.py`.
"""
import base64
import json
import mimetypes
import os
import re
import sys
import threading
import time
import urllib.parse
import urllib.request
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

APP_NOMBRE = "Galitor"
APP_VERSION = "1.0.0"
FROZEN = bool(getattr(sys, "frozen", False))
RAIZ = (os.path.dirname(sys.executable) if FROZEN
        else os.path.dirname(os.path.abspath(__file__)))


def _elegir_datos():
    if not FROZEN:
        return RAIZ
    base = Path(os.environ.get("APPDATA") or Path.home())
    return str(base / APP_NOMBRE)


DATOS = _elegir_datos()
HOST = "127.0.0.1"
PUERTO_INICIAL = 8756

CONFIG_DEF = {"documentos": "DOCUMENTOS", "proyecto": ".", "imagenes": "imagenes"}

_BIENVENIDA = """# Bienvenido a Galitor

Galitor es un editor y visualizador Markdown pensado para escribir cómodo,
organizar tus documentos por carpetas y ver el resultado al instante.

## Primeros pasos

1. Escribe en el panel izquierdo o usa la barra de herramientas.
2. Cambia entre **Markdown** y **Visual** cuando quieras.
3. Usa **Exportar** para guardar el documento como `.md`, `.html` o `.txt`.

## Atajos

| Acción | Atajo |
| --- | --- |
| Negrita | Ctrl + B |
| Cursiva | Ctrl + I |
| Enlace | Ctrl + K |
| Guardar | Ctrl + S |

> Los documentos viven en `DOCUMENTOS/`. Puedes crear subcarpetas para organizarlos.
"""


def _asegurar_datos():
    docs = os.path.join(DATOS, "DOCUMENTOS")
    imgs = os.path.join(DATOS, "imagenes")
    os.makedirs(docs, exist_ok=True)
    os.makedirs(imgs, exist_ok=True)
    cfg = os.path.join(DATOS, "config.json")
    if not os.path.isfile(cfg):
        try:
            with open(cfg, "w", encoding="utf-8") as f:
                json.dump(CONFIG_DEF, f, ensure_ascii=False, indent=2)
        except OSError:
            pass
    try:
        hay_docs = any(
            nombre.lower().endswith((".md", ".markdown", ".txt"))
            for _, _, files in os.walk(docs) for nombre in files)
    except OSError:
        hay_docs = False
    if not hay_docs:
        try:
            with open(os.path.join(docs, "bienvenida.md"), "w",
                      encoding="utf-8", newline="\n") as f:
                f.write(_BIENVENIDA)
        except OSError:
            pass

EXT_POR_MIME = {
    "image/png": ".png", "image/jpeg": ".jpg", "image/jpg": ".jpg",
    "image/webp": ".webp", "image/gif": ".gif", "image/svg+xml": ".svg",
    "image/bmp": ".bmp",
}

# Para comparar nombres ignorando acentos sin confundir la ñ con la n.
_ACENTOS = str.maketrans(
    "áàäâãéèëêíìïîóòöôõúùüûçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÇ",
    "aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC",
)


def _normalizar_nombre(nombre):
    return str(nombre or "").translate(_ACENTOS).casefold()


def _resolver_ruta_existente(ruta):
    """Si la ruta exacta no existe, reutiliza un archivo equivalente de la misma
    carpeta (ignorando acentos/mayúsculas) en vez de crear un duplicado."""
    if os.path.exists(ruta):
        return ruta
    carpeta, nombre = os.path.split(ruta)
    if not carpeta or not os.path.isdir(carpeta):
        return ruta
    objetivo = _normalizar_nombre(nombre)
    try:
        candidatos = [
            n for n in os.listdir(carpeta)
            if os.path.isfile(os.path.join(carpeta, n))
            and _normalizar_nombre(n) == objetivo
        ]
    except OSError:
        return ruta
    if not candidatos:
        return ruta
    if len(candidatos) > 1:
        candidatos.sort(
            key=lambda n: os.path.getmtime(os.path.join(carpeta, n)),
            reverse=True)
    return os.path.join(carpeta, candidatos[0])


def _ruta_segura(rel):
    """Resuelve una ruta relativa dentro de DATOS (rechaza traversal)."""
    rel = str(rel or "").replace("\\", "/").lstrip("/")
    ruta = os.path.abspath(os.path.join(DATOS, rel))
    try:
        if os.path.commonpath([os.path.abspath(DATOS), ruta]) != os.path.abspath(DATOS):
            return None
    except ValueError:
        return None
    return ruta


def _leer_config():
    _asegurar_datos()
    ruta = os.path.join(DATOS, "config.json")
    try:
        with open(ruta, "r", encoding="utf-8") as f:
            datos = json.load(f)
        if isinstance(datos, dict):
            cfg = dict(CONFIG_DEF)
            cfg.update(datos)
            return cfg
    except Exception:
        pass
    return dict(CONFIG_DEF)


def _guardar_config(datos):
    cfg = _leer_config()
    if isinstance(datos, dict):
        for k in ("documentos", "proyecto", "imagenes"):
            if datos.get(k):
                cfg[k] = datos[k]
    cfg["imagenes"] = "imagenes"
    _asegurar_datos()
    with open(os.path.join(DATOS, "config.json"), "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)
    return cfg


def _docs_dir(cfg):
    rel = str(cfg.get("documentos") or "DOCUMENTOS").replace("\\", "/").strip("/")
    return _ruta_segura(rel)


def _listar_docs(cfg):
    base = _docs_dir(cfg)
    if not base or not os.path.isdir(base):
        return []
    salida = []
    for root, dirs, files in os.walk(base):
        dirs[:] = [d for d in dirs if d not in (
            "imagenes", ".git", "node_modules", "__pycache__", "cache")]
        for nombre in files:
            if not nombre.lower().endswith((".md", ".markdown", ".txt")):
                continue
            completo = os.path.join(root, nombre)
            rel = os.path.relpath(completo, base).replace("\\", "/")
            try:
                with open(completo, "r", encoding="utf-8", errors="ignore") as f:
                    texto = f.read()
            except Exception:
                texto = ""
            salida.append({"path": rel, "content": texto})
    salida.sort(key=lambda d: d["path"].lower())
    return salida


def _nombre_imagen(base, ext):
    limpio = re.sub(r"[^a-zA-Z0-9_-]+", "-", str(base or "imagen")).strip("-")
    limpio = (limpio or "imagen")[:40]
    return "%s-%s%s" % (limpio, format(int(time.time() * 1000), "x"), ext)


def _guardar_bytes_imagen(datos, mime, base):
    ext = EXT_POR_MIME.get((mime or "").split(";")[0].strip().lower(), ".png")
    carpeta = os.path.join(DATOS, "imagenes")
    os.makedirs(carpeta, exist_ok=True)
    nombre = _nombre_imagen(base, ext)
    with open(os.path.join(carpeta, nombre), "wb") as f:
        f.write(datos)
    return {"ok": True, "path": "imagenes/" + nombre}


def _descargar_imagen(url):
    if not url:
        return {"ok": False, "error": "Falta la URL"}
    headers = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}
    candidatos = [url]
    try:
        limpia = re.sub(r"^https?://", "", url)
        candidatos.append("https://images.weserv.nl/?url=" +
                          urllib.parse.quote(limpia, safe=""))
    except Exception:
        pass
    for intento in candidatos:
        try:
            req = urllib.request.Request(intento, headers=headers)
            with urllib.request.urlopen(req, timeout=25) as r:
                datos = r.read()
                tipo = r.headers.get("Content-Type", "")
            if not datos:
                continue
            base = ""
            try:
                base = os.path.splitext(
                    urllib.parse.urlparse(url).path.split("/")[-1])[0]
            except Exception:
                base = "imagen"
            return _guardar_bytes_imagen(datos, tipo, base or "imagen")
        except Exception:
            continue
    return {"ok": False, "error": "No pude descargar la imagen (red/CORS)"}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        _asegurar_datos()
        super().__init__(*args, directory=RAIZ, **kwargs)

    def log_message(self, fmt, *args):
        pass

    def translate_path(self, path):
        parsed = urllib.parse.urlparse(path)
        ruta = parsed.path
        if ruta == "/config.json":
            return os.path.join(DATOS, "config.json")
        if ruta.startswith("/imagenes/"):
            rel = "imagenes/" + urllib.parse.unquote(ruta[len("/imagenes/"):])
            destino = _ruta_segura(rel)
            return destino or os.path.join(DATOS, "__no_encontrado__")
        return super().translate_path(path)

    def end_headers(self):
        # HTML/JS/CSS siempre frescos: evita que el navegador siga usando una
        # versión antigua del editor (y de KaTeX) tras actualizar los archivos.
        try:
            ruta = urllib.parse.urlparse(self.path).path.lower()
            if ruta.endswith((".html", ".js", ".css")):
                self.send_header("Cache-Control",
                                 "no-cache, no-store, must-revalidate")
                self.send_header("Pragma", "no-cache")
                self.send_header("Expires", "0")
        except Exception:
            pass
        super().end_headers()

    def _json(self, codigo, obj):
        datos = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(codigo)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(datos)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(datos)

    def _leer_json(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
            crudo = self.rfile.read(n) if n else b"{}"
            return json.loads(crudo.decode("utf-8") or "{}")
        except Exception:
            return None

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/health":
            return self._json(200, {"ok": True, "app": "galitor",
                                    "version": APP_VERSION})
        if parsed.path == "/api/config":
            return self._json(200, _leer_config())
        if parsed.path == "/api/list":
            cfg = _leer_config()
            return self._json(200, {"ok": True, "docs": _listar_docs(cfg)})
        return super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        datos = self._leer_json()
        if datos is None:
            return self._json(400, {"ok": False, "error": "JSON inválido"})

        if parsed.path == "/api/config":
            cfg = _guardar_config(datos)
            return self._json(200, {"ok": True, "config": cfg})

        if parsed.path == "/api/write":
            ruta = _ruta_segura(datos.get("path"))
            if not ruta:
                return self._json(400, {"ok": False, "error": "Ruta no permitida"})
            ruta = _resolver_ruta_existente(ruta)
            try:
                carpeta = os.path.dirname(ruta)
                if carpeta:
                    os.makedirs(carpeta, exist_ok=True)
                with open(ruta, "w", encoding="utf-8", newline="\n") as f:
                    f.write(datos.get("content") or "")
                rel = os.path.relpath(ruta, DATOS).replace("\\", "/")
                return self._json(200, {"ok": True, "path": rel})
            except Exception as e:
                return self._json(500, {"ok": False, "error": str(e)})

        if parsed.path == "/api/image":
            return self._json(200, _descargar_imagen(datos.get("url")))

        if parsed.path == "/api/image/upload":
            data_url = datos.get("data") or ""
            m = re.match(r"data:([^;]+);base64,(.*)", data_url, re.S)
            if not m:
                return self._json(400, {"ok": False, "error": "data URL inválida"})
            try:
                crudo = base64.b64decode(m.group(2))
            except Exception as e:
                return self._json(400, {"ok": False, "error": str(e)})
            base = os.path.splitext(str(datos.get("nombre") or "pegada"))[0]
            return self._json(200, _guardar_bytes_imagen(crudo, m.group(1), base))

        return self._json(404, {"ok": False, "error": "No encontrado"})


def _elegir_puerto():
    for puerto in range(PUERTO_INICIAL, PUERTO_INICIAL + 20):
        try:
            servidor = ThreadingHTTPServer((HOST, puerto), Handler)
            return puerto, servidor
        except OSError:
            continue
    raise RuntimeError("No hay puerto libre para el editor")


def _configurar_salida():
    for nombre in ("stdout", "stderr"):
        if getattr(sys, nombre) is None:
            try:
                setattr(sys, nombre, open(os.devnull, "w", encoding="utf-8"))
            except OSError:
                pass


def main():
    _configurar_salida()
    _asegurar_datos()
    puerto, servidor = _elegir_puerto()
    url = "http://%s:%d/" % (HOST, puerto)
    try:
        print("=" * 58)
        print("  Galitor - servidor local")
        print("  %s" % url)
        print("  Documentos: %s" % os.path.join(DATOS, "DOCUMENTOS"))
        print("=" * 58)
    except Exception:
        pass
    if os.environ.get("GALITOR_NO_BROWSER") != "1":
        threading.Timer(0.7, lambda: webbrowser.open(url)).start()
    try:
        servidor.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        servidor.server_close()


if __name__ == "__main__":
    main()
