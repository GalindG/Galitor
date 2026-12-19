#!/usr/bin/env python3
"""Servidor local de Galitor.

Sirve la app en http://127.0.0.1:8756 y expone una API mínima para leer/escribir
archivos y descargar imágenes sin los diálogos de permiso del navegador.

Uso: ejecuta Galitor.exe o `python editor.py`.
"""
import base64
import hashlib
import http.client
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
APP_VERSION = "1.1.3"
PAGINA = f"/index.html?v={APP_VERSION}"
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

Organiza tus ideas en carpetas, escribe en **Markdown** y consulta el resultado mientras editas.

## Primeros pasos

1. Pulsa **Nuevo** para crear una carpeta o un documento.
2. Usa **Insertar** para añadir imágenes, enlaces y tablas.
3. Cambia a **Visual** para editar directamente en la página.

> Selecciona una imagen para ajustar su ancho. Galitor conserva las proporciones.

## Atajos

| Acción | Atajo |
| --- | --- |
| Negrita | Ctrl + B |
| Cursiva | Ctrl + I |
| Enlace | Ctrl + K |
| Guardar | Ctrl + S |

## Tu biblioteca

Con el lanzador, tus archivos se guardan en `Documentos/Galitor`. Pulsa **Índice** para navegar por los títulos de la página.
"""


def _biblioteca():
    if os.environ.get("GALITOR_DOCUMENTS"):
        return Path(os.environ["GALITOR_DOCUMENTS"]).resolve()
    # CSIDL_PERSONAL respeta Documentos redirigido, incluso con OneDrive.
    if os.name == "nt":
        import ctypes
        ruta = ctypes.create_unicode_buffer(260)
        if ctypes.windll.shell32.SHGetFolderPathW(None, 5, None, 0, ruta) == 0:
            return Path(ruta.value) / APP_NOMBRE
    return Path.home() / "Documents" / APP_NOMBRE


BIBLIOTECA = _biblioteca()


def _asegurar_datos():
    docs = BIBLIOTECA
    imgs = docs / "imagenes"
    os.makedirs(DATOS, exist_ok=True)
    # Una copia por origen, incluso si ya se usó la versión de desarrollo.
    anterior = Path(DATOS) / "DOCUMENTOS"
    marca = docs / (".importado-app" if FROZEN else ".importado-local")
    if anterior.is_dir() and not marca.exists() and _leer_config()["documentos"] == "DOCUMENTOS":
        import shutil
        for origen, destino, tipos in (
            (anterior, docs, (".md", ".markdown", ".txt")),
            (Path(DATOS) / "imagenes", imgs, tuple(EXT_POR_MIME.values())),
        ):
            for archivo in origen.rglob("*"):
                if archivo.suffix.lower() not in tipos or not archivo.is_file():
                    continue
                final = destino / archivo.relative_to(origen)
                if final.exists() or not _ruta_segura(archivo, origen) or not _ruta_segura(final, docs):
                    continue
                final.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(archivo, final)
        docs.mkdir(parents=True, exist_ok=True)
        marca.touch()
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


def _ruta_segura(rel, raiz=DATOS):
    base = Path(raiz).resolve()
    try:
        ruta = (base / rel).resolve()
        if ruta != base and base in ruta.parents:
            return str(ruta)
    except (ValueError, OSError, RuntimeError):
        pass
    return None


def _leer_config():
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
    with open(os.path.join(DATOS, "config.json"), "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)
    return cfg


def _docs_dir(cfg):
    rel = str(cfg.get("documentos") or "DOCUMENTOS").replace("\\", "/").strip("/")
    return str(BIBLIOTECA) if rel == "DOCUMENTOS" else _ruta_segura(rel)


def _listar_docs(cfg, carpetas):
    base = _docs_dir(cfg)
    if not base or not os.path.isdir(base):
        return []
    salida = []
    for root, dirs, files in os.walk(base):
        dirs[:] = [d for d in dirs if d not in (
            "imagenes", ".git", "node_modules", "__pycache__", "cache")]
        if root != base:
            carpetas.append(Path(root).relative_to(base).as_posix())
        for nombre in files:
            if not nombre.lower().endswith((".md", ".markdown", ".txt")):
                continue
            completo = os.path.join(root, nombre)
            if not _ruta_segura(completo, base):
                continue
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
    carpeta = BIBLIOTECA / "imagenes"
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


# Identifica esta instalación para no mezclar el proyecto y otras versiones.
INSTANCIA = hashlib.sha256(os.fsencode(os.path.normcase(RAIZ))).hexdigest()


class ServidorGalitor(ThreadingHTTPServer):
    allow_reuse_address = os.name != "nt"

    # Cada pestaña conserva una conexión independiente, incluso en segundo plano.
    def __init__(self, direccion, handler):
        super().__init__(direccion, handler)
        self.lock = threading.Lock()
        self.ventanas = 0
        self.limite = None if os.getenv("GALITOR_NO_BROWSER") == "1" else time.monotonic() + 90

    def nueva_apertura(self):
        with self.lock:
            if not self.ventanas:
                self.limite = time.monotonic() + 90

    def conectar(self):
        with self.lock:
            self.ventanas += 1
            self.limite = None

    def desconectar(self):
        with self.lock:
            self.ventanas -= 1
            if not self.ventanas:
                self.limite = time.monotonic() + 4

    def service_actions(self):
        with self.lock:
            if not self.ventanas and self.limite is not None and time.monotonic() >= self.limite:
                self.limite = None
                # shutdown espera al bucle de serve_forever y debe ejecutarse fuera de él.
                threading.Thread(target=self.shutdown, daemon=True).start()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=RAIZ, **kwargs)

    def log_message(self, fmt, *args):
        pass

    def translate_path(self, path):
        parsed = urllib.parse.urlparse(path)
        ruta = parsed.path
        if ruta == "/config.json":
            return os.path.join(DATOS, "config.json")
        if ruta.startswith("/imagenes/"):
            rel = urllib.parse.unquote(ruta[len("/imagenes/"):])
            destino = _ruta_segura(rel, BIBLIOTECA / "imagenes")
            if destino and os.path.isfile(destino):
                return destino
            return _ruta_segura(rel, Path(DATOS) / "imagenes") or os.devnull
        return super().translate_path(path)

    def _interfaz(self):
        ruta = urllib.parse.urlsplit(getattr(self, "path", "")).path.lower()
        return ruta == "/" or ruta.endswith((".html", ".js", ".css", ".ico", "/galitor.png"))

    def send_head(self):
        # No validar una página de otra instalación por su fecha de modificación.
        if self._interfaz():
            del self.headers["If-Modified-Since"]
        return super().send_head()

    def end_headers(self):
        if self._interfaz():
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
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

    def _ventana(self):
        # WebSocket de presencia. No se envían datos de la biblioteca ni se
        # necesitan temporizadores JS, que el navegador suspende al minimizar.
        host = self.headers.get("Host")
        clave = self.headers.get("Sec-WebSocket-Key", "")
        if (host not in (f"{HOST}:{self.server.server_port}", f"localhost:{self.server.server_port}")
                or self.headers.get("Origin") != "http://" + host
                or self.headers.get("Upgrade", "").lower() != "websocket"
                or self.headers.get("Sec-WebSocket-Version") != "13"
                or not re.fullmatch(r"[A-Za-z0-9+/]{22}==", clave)):
            return self.send_error(400)
        # Handshake RFC 6455, sección 4.2.2.
        material = (clave + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode("ascii")
        respuesta = base64.b64encode(hashlib.sha1(material).digest()).decode("ascii")
        self.close_connection = True
        self.server.conectar()
        try:
            self.protocol_version = "HTTP/1.1"
            self.send_response(101)
            self.send_header("Upgrade", "websocket")
            self.send_header("Connection", "Upgrade")
            self.send_header("Sec-WebSocket-Accept", respuesta)
            self.end_headers()
            while True:
                cabecera = self.rfile.read(2)
                if not cabecera:
                    break
                opcode, longitud = cabecera
                if opcode not in (0x88, 0x89, 0x8A) or not 128 <= longitud <= 253:
                    break
                mascara = self.rfile.read(4)
                datos = self.rfile.read(longitud - 128)
                if len(mascara) != 4 or len(datos) != longitud - 128:
                    break
                if opcode == 0x88:
                    self.wfile.write(b"\x88\x00")
                    break
                if opcode == 0x89:
                    pong = bytes(b ^ mascara[i % 4] for i, b in enumerate(datos))
                    self.wfile.write(bytes([0x8A, len(pong)]) + pong)
        except (OSError, ValueError):
            pass
        finally:
            self.server.desconectar()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/window":
            return self._ventana()
        if parsed.path in ("/", "/index.html"):
            self.server.nueva_apertura()
        if parsed.path == "/api/health":
            return self._json(200, {"ok": True, "app": "galitor",
                                    "version": APP_VERSION, "instance": INSTANCIA})
        if parsed.path == "/api/config":
            return self._json(200, _leer_config())
        if parsed.path == "/api/list":
            cfg = _leer_config()
            carpetas = []
            docs = _listar_docs(cfg, carpetas)
            return self._json(200, {"ok": True, "docs": docs, "folders": carpetas})
        return super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        if self.headers.get_content_type() != "application/json":
            return self._json(415, {"ok": False})
        datos = self._leer_json()
        if not isinstance(datos, dict):
            return self._json(400, {"ok": False, "error": "JSON inválido"})

        if parsed.path == "/api/config":
            cfg = _guardar_config(datos)
            return self._json(200, {"ok": True, "config": cfg})

        if parsed.path in ("/api/write", "/api/folder"):
            cfg = _leer_config()
            base = _docs_dir(cfg)
            rel = str(datos.get("path") or "")
            ruta = base and _ruta_segura(rel, base)
            if not ruta:
                return self._json(400, {"ok": False, "error": "Ruta no permitida"})
            if parsed.path == "/api/folder":
                try:
                    os.makedirs(ruta)
                    return self._json(201, {"ok": True})
                except OSError:
                    return self._json(409, {"ok": False})
            if not ruta.lower().endswith((".md", ".markdown", ".txt")):
                return self._json(400, {"ok": False})
            ruta = _resolver_ruta_existente(ruta)
            try:
                carpeta = os.path.dirname(ruta)
                if carpeta:
                    os.makedirs(carpeta, exist_ok=True)
                with open(ruta, "x" if datos.get("create") else "w", encoding="utf-8", newline="\n") as f:
                    f.write(datos.get("content") or "")
                rel = os.path.relpath(ruta, base).replace("\\", "/")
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


def _misma_instancia(puerto):
    conexion = http.client.HTTPConnection(HOST, puerto, timeout=0.5)
    try:
        conexion.request("GET", "/api/health")
        datos = json.loads(conexion.getresponse().read(2048))
        return (isinstance(datos, dict) and datos.get("instance") == INSTANCIA
                and datos.get("version") == APP_VERSION)
    except (OSError, ValueError, http.client.HTTPException):
        return False
    finally:
        conexion.close()


def _elegir_puerto():
    for puerto in range(PUERTO_INICIAL, PUERTO_INICIAL + 20):
        try:
            servidor = ServidorGalitor((HOST, puerto), Handler)
            return puerto, servidor
        except OSError:
            if _misma_instancia(puerto):
                return puerto, None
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
    url = f"http://{HOST}:{puerto}{PAGINA}"
    if servidor is None:
        if os.environ.get("GALITOR_NO_BROWSER") != "1":
            webbrowser.open(url)
        return
    try:
        print("=" * 58)
        print("  Galitor - servidor local")
        print("  %s" % url)
        print("  Documentos: %s" % _docs_dir(_leer_config()))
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
