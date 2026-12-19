/* ============================================================
   GALITOR — Editor Markdown con árbol de documentos
   Sin dependencias externas. Parser Markdown propio.
   ============================================================ */
(function () {
  "use strict";

  /* ==========================================================
     1. PARSER MARKDOWN
     ========================================================== */
  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* Fórmulas LaTeX con KaTeX (vendor/katex). El HTML generado guarda el
     código original en data-latex para poder reconstruir el Markdown exacto. */
  var _mathCache = Object.create(null);
  var _katexCargando = null;

  function _cargarKatexCss() {
    var links = document.querySelectorAll('link[rel="stylesheet"]');
    for (var i = 0; i < links.length; i++) {
      if (/katex(\.min)?\.css/i.test(links[i].getAttribute("href") || "")) return;
    }
    var l = document.createElement("link");
    l.rel = "stylesheet";
    l.href = "vendor/katex/katex.min.css";
    l.onerror = function () {
      l.onerror = null;
      l.href = "https://cdn.jsdelivr.net/npm/katex@0.19.1/dist/katex.min.css";
    };
    document.head.appendChild(l);
  }

  /* Si por caché o por una copia antigua no se cargó KaTeX, se carga aquí
     (primero local y, si falla, desde el CDN) y se repinta la vista. */
  function _cargarKatex() {
    if (window.katex && typeof window.katex.renderToString === "function") {
      return Promise.resolve(true);
    }
    if (_katexCargando) return _katexCargando;
    _cargarKatexCss();
    _katexCargando = new Promise(function (resolve) {
      var fuentes = [
        "vendor/katex/katex.min.js",
        "https://cdn.jsdelivr.net/npm/katex@0.19.1/dist/katex.min.js"
      ];
      function intentar(i) {
        if (i >= fuentes.length) { resolve(false); return; }
        var s = document.createElement("script");
        s.src = fuentes[i];
        s.onload = function () {
          resolve(!!(window.katex && window.katex.renderToString));
        };
        s.onerror = function () {
          if (s.parentNode) s.parentNode.removeChild(s);
          intentar(i + 1);
        };
        document.head.appendChild(s);
      }
      intentar(0);
    }).then(function (ok) {
      if (ok) {
        _mathCache = Object.create(null);
        try { updatePreview(); } catch (e) {}
        try {
          if (editMode === "visual" && els.visualEditor && els.editor) {
            syncVisualToMarkdown();
            syncMarkdownToVisual();
          }
        } catch (e) {}
      }
      return ok;
    });
    return _katexCargando;
  }

  function _mathRender(latex, display) {
    var key = (display ? "D\u0001" : "I\u0001") + latex;
    if (key in _mathCache) return _mathCache[key];
    var html = "";
    try {
      if (!(window.katex && typeof window.katex.renderToString === "function")) {
        _cargarKatex();
        _mathCache[key] = "";
        return "";
      }
      html = window.katex.renderToString(latex, {
        displayMode: !!display,
        throwOnError: false,
        strict: false,
        trust: false,
        output: "html"
      });
    } catch (e) {
      html = "";
    }
    _mathCache[key] = html;
    return html;
  }

  function mathNode(latex, display, wrapInline) {
    latex = String(latex == null ? "" : latex);
    var tex = latex.trim();
    var inner = _mathRender(tex, display);
    if (!inner) {
      inner = '<code class="math-raw">' +
        escapeHtml((display ? "$$" : "$") + latex + (display ? "$$" : "$")) +
        "</code>";
    }
    var attrs = ' class="math-node ' + (display ? "math-display" : "math-inline") + '"' +
      ' data-latex="' + escapeHtml(latex) + '"' +
      (display ? ' data-math-display="1"' : "") +
      ' contenteditable="false"';
    if (display && !wrapInline) return "<div" + attrs + ">" + inner + "</div>";
    return "<span" + attrs + ">" + inner + "</span>";
  }

  /* Texto pegado en el editor visual: convierte las fórmulas en nodos KaTeX. */
  function textWithMathHTML(text) {
    var stash = [];
    function put(html) { stash.push(html); return "\u0000" + (stash.length - 1) + "\u0000"; }
    text = String(text == null ? "" : text);
    text = text.replace(/\$\$([\s\S]+?)\$\$/g, function (m, latex) {
      return put(mathNode(latex, true, true));
    });
    text = text.replace(/(^|[^\\$])\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?!\d)/g, function (m, pre, latex) {
      return pre + put(mathNode(latex, false));
    });
    text = escapeHtml(text).replace(/\n/g, "<br>");
    return text.replace(/\u0000(\d+)\u0000/g, function (m, i) { return stash[+i]; });
  }

  function inline(text) {
    var stash = [];
    function put(html) { stash.push(html); return "\u0000" + (stash.length - 1) + "\u0000"; }

    text = text.replace(/`([^`\n]+)`/g, function (m, code) {
      return put("<code>" + escapeHtml(code) + "</code>");
    });

    text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, function (m, alt, src, title) {
      return put('<img src="' + escapeHtml(src) + '" alt="' + escapeHtml(alt) + '"' +
        (title ? ' title="' + escapeHtml(title) + '"' : "") + '>');
    });

    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, function (m, label, url, title) {
      return put('<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener"' +
        (title ? ' title="' + escapeHtml(title) + '"' : "") + '>' + escapeHtml(label) + '</a>');
    });

    /* Matemáticas de bloque dentro de párrafos, listas, citas o tablas. */
    text = text.replace(/\$\$([\s\S]+?)\$\$/g, function (m, latex) {
      return put(mathNode(latex, true, true));
    });

    /* Matemáticas en línea: $...$ (sin espacios junto a los delimitadores,
       sin confundir precios como "$5 ... $10" y sin tocar \$ escapado). */
    text = text.replace(/(^|[^\\$])\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?!\d)/g, function (m, pre, latex) {
      return pre + put(mathNode(latex, false));
    });

    text = text.replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*)?\/?>/g, function (tag) { return put(tag); });

    text = escapeHtml(text);

    text = text.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
    text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    text = text.replace(/__([^_]+)__/g, "<strong>$1</strong>");
    text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    text = text.replace(/(^|[^_\w])_([^_\n]+)_/g, "$1<em>$2</em>");
    text = text.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    text = text.replace(/==([^=]+)==/g, "<mark>$1</mark>");
    text = text.replace(/\n/g, "<br>");

    return text.replace(/\u0000(\d+)\u0000/g, function (m, i) { return stash[+i]; });
  }

  function splitRow(line) {
    return String(line).trim().replace(/^\|/, "").replace(/\|$/, "")
      .split("|").map(function (c) { return c.trim(); });
  }

  function isTableStart(lines, idx) {
    return idx + 1 < lines.length &&
      /\|/.test(lines[idx]) &&
      /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[idx + 1]) &&
      /---/.test(lines[idx + 1]);
  }

  function parseTable(lines, start) {
    var header = splitRow(lines[start]);
    var aligns = splitRow(lines[start + 1]).map(function (c) {
      var l = c.charAt(0) === ":";
      var r = c.charAt(c.length - 1) === ":";
      if (l && r) return "center";
      if (r) return "right";
      return "left";
    });
    var i = start + 2;
    var rows = [];
    while (i < lines.length && /\|/.test(lines[i]) && lines[i].trim() !== "" && !/^\s*```/.test(lines[i])) {
      rows.push(splitRow(lines[i]));
      i++;
    }
    var html = '<div class="table-wrap"><table><thead><tr>';
    header.forEach(function (h, k) {
      html += '<th style="text-align:' + (aligns[k] || "left") + '">' + inline(h) + "</th>";
    });
    html += "</tr></thead><tbody>";
    rows.forEach(function (row) {
      html += "<tr>";
      for (var k = 0; k < header.length; k++) {
        html += '<td style="text-align:' + (aligns[k] || "left") + '">' + inline(row[k] || "") + "</td>";
      }
      html += "</tr>";
    });
    html += "</tbody></table></div>";
    return { html: html, next: i };
  }

  function renderMarkdown(src) {
    var lines = String(src == null ? "" : src).replace(/\r\n?/g, "\n").split("\n");
    var out = [];
    var i = 0;

    while (i < lines.length) {
      var line = lines[i];

      if (/^\s*```/.test(line)) {
        var lang = line.replace(/^\s*```/, "").trim();
        var buf = [];
        i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) { buf.push(lines[i]); i++; }
        i++;
        out.push('<pre><code' + (lang ? ' class="lang-' + escapeHtml(lang) + '"' : "") + ">" +
          escapeHtml(buf.join("\n")) + "</code></pre>");
        continue;
      }

      /* Matemáticas en bloque: $$...$$ (en una línea o multilínea). */
      var mathLine = line.match(/^\s*\$\$(.*)$/);
      if (mathLine) {
        var latex = mathLine[1];
        var cierre = latex.indexOf("$$");
        if (cierre !== -1) {
          latex = latex.slice(0, cierre);
          i++;
        } else {
          i++;
          var mathCerrada = false;
          while (i < lines.length) {
            var ci = lines[i].indexOf("$$");
            if (ci !== -1) {
              latex += "\n" + lines[i].slice(0, ci);
              i++;
              mathCerrada = true;
              break;
            }
            latex += "\n" + lines[i];
            i++;
          }
          if (!mathCerrada) {
            out.push("<p>" + inline("$$" + latex) + "</p>");
            continue;
          }
        }
        out.push(mathNode(latex, true));
        continue;
      }

      if (isTableStart(lines, i)) {
        var t = parseTable(lines, i);
        out.push(t.html);
        i = t.next;
        continue;
      }

      if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
        out.push("<hr>");
        i++;
        continue;
      }

      var h = line.match(/^(#{1,6})\s+(.*)$/);
      if (h) {
        var level = h[1].length;
        var htext = h[2].replace(/\s+#+\s*$/, "").trim();
        out.push("<h" + level + ">" + inline(htext) + "</h" + level + ">");
        i++;
        continue;
      }

      if (/^\s*>\s?/.test(line)) {
        var qbuf = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          qbuf.push(lines[i].replace(/^\s*>\s?/, ""));
          i++;
        }
        out.push("<blockquote><p>" + inline(qbuf.join("\n")) + "</p></blockquote>");
        continue;
      }

      if (/^\s*[-*+]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
        var ordered = /^\s*\d+\.\s+/.test(line);
        var items = [];
        while (i < lines.length && (/^\s*[-*+]\s+/.test(lines[i]) || /^\s*\d+\.\s+/.test(lines[i]))) {
          items.push(lines[i].replace(/^\s*(?:[-*+]|\d+\.)\s+/, ""));
          i++;
        }
        var tag = ordered ? "ol" : "ul";
        var lhtml = "<" + tag + ">";
        items.forEach(function (it) {
          var chk = it.match(/^\[( |x|X)\]\s+(.*)$/);
          if (chk) {
            lhtml += '<li class="task-item"><input type="checkbox" disabled' +
              (chk[1].toLowerCase() === "x" ? " checked" : "") + "> <span>" +
              inline(chk[2]) + "</span></li>";
          } else {
            lhtml += "<li>" + inline(it) + "</li>";
          }
        });
        lhtml += "</" + tag + ">";
        out.push(lhtml);
        continue;
      }

      if (line.trim() === "") { i++; continue; }

      var pbuf = [];
      while (i < lines.length && lines[i].trim() !== "" &&
             !/^\s*```/.test(lines[i]) &&
             !/^(#{1,6})\s+/.test(lines[i]) &&
             !/^\s*>\s?/.test(lines[i]) &&
             !/^\s*\$\$/.test(lines[i]) &&
             !/^\s*([-*+]\s+|\d+\.\s+)/.test(lines[i]) &&
             !isTableStart(lines, i)) {
        pbuf.push(lines[i]);
        i++;
      }
      if (pbuf.length) out.push("<p>" + inline(pbuf.join("\n")) + "</p>");
    }
    return out.join("\n");
  }

  function slugify(text) {
    return String(text)
      .toLowerCase()
      .replace(/[^\w\u00c0-\u024f\s-]/g, "")
      .trim()
      .replace(/\s+/g, "-") || "seccion";
  }

  function addHeadingIds(root) {
    var hs = root.querySelectorAll("h1, h2, h3, h4, h5, h6");
    var used = {};
    for (var i = 0; i < hs.length; i++) {
      var h = hs[i];
      var base = h.id || slugify(h.textContent);
      var id = base;
      var n = 2;
      while (used[id]) { id = base + "-" + n; n++; }
      used[id] = true;
      h.id = id;
    }
    return hs;
  }

  function addCopyButtons(root) {
    var pres = root.querySelectorAll("pre");
    for (var i = 0; i < pres.length; i++) {
      (function (pre) {
        var btn = document.createElement("button");
        btn.className = "copy-btn";
        btn.type = "button";
        btn.textContent = "Copiar";
        btn.addEventListener("click", function () {
          var code = pre.querySelector("code");
          var text = code ? code.textContent : pre.textContent;
          function done() {
            btn.textContent = "Copiado";
            setTimeout(function () { btn.textContent = "Copiar"; }, 1500);
          }
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done, done);
          } else {
            var ta = document.createElement("textarea");
            ta.value = text;
            document.body.appendChild(ta);
            ta.select();
            try { document.execCommand("copy"); } catch (e) {}
            document.body.removeChild(ta);
            done();
          }
        });
        pre.appendChild(btn);
      })(pres[i]);
    }
  }
  /* ==========================================================
     2. ESTADO, UTILIDADES Y PERSISTENCIA
     ========================================================== */
  var LS_DOCS  = "galitor:biblioteca:v2";
  var LS_THEME = "galitor:tema:v1";
  var LS_VIEW  = "galitor:vista:v1";
  var LS_RUTAS = "galitor:rutas:v1";

  // Rutas configurables (se guardan en localStorage y en config.json).
  // - documentos: subcarpeta del proyecto donde viven los .md
  // - imagenes: FIJA, siempre `imagenes/` junto a index.html (portable)
  var Config = { documentos: "DOCUMENTOS", proyecto: ".", imagenes: "imagenes" };
  var DOCS_BASE = Config.documentos + "/";

  function _normRuta(r) {
    return String(r || "").replace(/\\/g, "/").replace(/^\.?\//, "")
      .replace(/\/+$/, "").trim();
  }

  /* Clave para comparar rutas ignorando acentos (pero conservando la ñ):
     "redes/modos-de-transmisión.md" y "redes/modos-de-transmision.md"
     son el mismo documento y no deben convivir como dos entradas. */
  function _claveRuta(path) {
    return String(path || "").normalize("NFC")
      .replace(/[áàäâã]/gi, "a").replace(/[éèëê]/gi, "e")
      .replace(/[íìïî]/gi, "i").replace(/[óòöôõ]/gi, "o")
      .replace(/[úùüû]/gi, "u").replace(/ç/gi, "c")
      .replace(/\\/g, "/").replace(/^\.?\//, "")
      .replace(/\/+/g, "/").trim().toLowerCase();
  }

  function _acentos(texto) {
    return (String(texto || "").normalize("NFC")
      .match(/[áàäâãéèëêíìïîóòöôõúùüûç]/gi) || []).length;
  }

  function aplicarConfig() {
    Config.documentos = _normRuta(Config.documentos) || "DOCUMENTOS";
    Config.proyecto = Config.proyecto == null ? "." : String(Config.proyecto);
    Config.imagenes = "imagenes";
    DOCS_BASE = Config.documentos + "/";
    if (els.rutaDocs) els.rutaDocs.value = Config.documentos;
    if (els.rutaImgs) els.rutaImgs.value = Config.imagenes;
  }

  function cargarConfigLocal() {
    try {
      var raw = localStorage.getItem(LS_RUTAS);
      if (raw) {
        var d = JSON.parse(raw);
        if (d && typeof d === "object") {
          if (d.documentos) Config.documentos = d.documentos;
          if (d.proyecto != null) Config.proyecto = d.proyecto;
        }
      }
    } catch (e) {}
    aplicarConfig();
    // Best-effort: leer config.json si el navegador lo permite (HTTP).
    try {
      fetch("config.json", { cache: "no-store" }).then(function (r) {
        return r.ok ? r.json() : null;
      }).then(function (d) {
        if (d && typeof d === "object") {
          if (d.documentos) Config.documentos = d.documentos;
          if (d.proyecto != null) Config.proyecto = d.proyecto;
          aplicarConfig();
          guardarConfigLocal();
        }
      }).catch(function () {});
    } catch (e) {}
  }

  function guardarConfigLocal() {
    try { localStorage.setItem(LS_RUTAS, JSON.stringify(Config)); } catch (e) {}
  }

  async function leerConfigDisco(proj) {
    try {
      var fh = await proj.getFileHandle("config.json", { create: false });
      var f = await fh.getFile();
      var d = JSON.parse(await f.text());
      if (d && typeof d === "object") {
        if (d.documentos) Config.documentos = d.documentos;
        if (d.proyecto != null) Config.proyecto = d.proyecto;
        aplicarConfig();
        guardarConfigLocal();
      }
    } catch (e) {}
  }

  async function escribirConfigDisco(proj) {
    try {
      var fh = await proj.getFileHandle("config.json", { create: true });
      var w = await fh.createWritable();
      await w.write(JSON.stringify({
        documentos: Config.documentos,
        proyecto: Config.proyecto,
        imagenes: Config.imagenes
      }, null, 2));
      await w.close();
      return true;
    } catch (e) {
      return false;
    }
  }

  /* Modo servidor: si la app se abrió con «Abrir Editor.bat», existe una API
     local (lectura/escritura/descarga) y NO hace falta ningún permiso. */
  var MODO_SERVIDOR = false;

  function trackWindow() {
    let socket, retry, active = true;
    function connect() {
      if (!active || socket) return;
      const url = new URL("/api/window", location.href);
      url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const current = socket = new WebSocket(url);
      current.onclose = () => {
        if (socket !== current) return;
        socket = null;
        if (active) retry = setTimeout(connect, 750);
      };
    }
    window.addEventListener("pagehide", () => {
      active = false;
      clearTimeout(retry);
      socket?.close();
      socket = null;
    });
    window.addEventListener("pageshow", () => {
      active = true;
      connect();
    });
    connect();
  }

  async function probarServidor() {
    if (!(location.protocol === "http:" || location.protocol === "https:")) {
      return false;
    }
    try {
      var r = await fetch("api/health", { cache: "no-store" });
      if (!r.ok) return false;
      var h = await r.json();
      if (!h || !h.ok) return false;
      if (h.app === "galitor" && h.instance) trackWindow();
      try {
        var rc = await fetch("api/config", { cache: "no-store" });
        if (rc.ok) {
          var d = await rc.json();
          if (d && typeof d === "object") {
            if (d.documentos) Config.documentos = d.documentos;
            if (d.proyecto != null) Config.proyecto = d.proyecto;
          }
        }
      } catch (e) {}
      aplicarConfig();
      guardarConfigLocal();
      MODO_SERVIDOR = true;
      return true;
    } catch (e) {
      return false;
    }
  }

  async function apiPost(ruta, datos) {
    var r = await fetch(ruta, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(datos || {})
    });
    return r.ok ? await r.json() : null;
  }

  var state = { docs: {}, current: null, dirty: false };
  var els = {};

  function $(sel, ctx) { return (ctx || document).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }

  function showToast(msg, kind) {
    var t = els.toast;
    if (!t) return;
    t.textContent = msg;
    t.style.borderLeftColor = kind === "error" ? "var(--danger)" :
                              kind === "warn" ? "var(--accent-2)" : "var(--ok)";
    t.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () { t.classList.remove("show"); }, 2400);
  }

  function baseName(path) {
    var parts = String(path).split("/");
    return parts[parts.length - 1].replace(/\.(md|markdown|txt)$/i, "");
  }
  function folderOf(path) {
    var parts = String(path).split("/");
    parts.pop();
    return parts.join("/");
  }
  function slugName(text) {
    return String(text || "documento").toLowerCase()
      .replace(/[^\w\u00c0-\u024f\s-]/g, "").trim()
      .replace(/\s+/g, "-").slice(0, 60) || "documento";
  }
  function titleFrom(content, fallback) {
    var m = String(content || "").match(/^#\s+(.+)$/m);
    return m ? m[1].replace(/[*_`]/g, "").trim() : fallback;
  }
  function setStatus(msg) { if (els.statusSave) els.statusSave.textContent = msg; }

  function saveLibrary() {
    try {
      var payload = {};
      Object.keys(state.docs).forEach(function (k) {
        var d = state.docs[k];
        payload[k] = { path: d.path, title: d.title, content: d.content, folder: d.folder, draft: d.draft, updated: d.updated };
      });
      localStorage.setItem(LS_DOCS, JSON.stringify(payload));
      return true;
    } catch (e) {
      showToast("Almacenamiento lleno: exporta tu biblioteca", "error");
      return false;
    }
  }

  function loadLibrary() {
    try {
      var raw = localStorage.getItem(LS_DOCS);
      if (!raw) return null;
      var data = JSON.parse(raw);
      return (data && typeof data === "object") ? data : null;
    } catch (e) { return null; }
  }

  /* Limpia la biblioteca guardada: dos rutas equivalentes (con/sin acentos)
     se fusionan en una sola. Se prefiere la variante sin acentos y, si
     empatan, la editada más recientemente. */
  function dedupeLibrary() {
    var porClave = {};
    Object.keys(state.docs).forEach(function (k) {
      var clave = _claveRuta(k);
      var previo = porClave[clave];
      if (!previo) { porClave[clave] = k; return; }
      var gana = previo;
      var na = _acentos(previo), nb = _acentos(k);
      if (nb < na) {
        gana = k;
      } else if (na === nb) {
        var ua = state.docs[previo].updated || 0;
        var ub = state.docs[k].updated || 0;
        if (ub > ua) gana = k;
      }
      var pierde = gana === previo ? k : previo;
      if (state.current === pierde) state.current = gana;
      delete state.docs[pierde];
      porClave[clave] = gana;
    });
  }

  function _rekeyDoc(viejo, nuevo) {
    if (!viejo || !nuevo || viejo === nuevo) return;
    var doc = state.docs[viejo];
    if (!doc) return;
    doc.path = nuevo;
    doc.folder = folderOf(nuevo);
    delete state.docs[viejo];
    state.docs[nuevo] = doc;
    if (state.current === viejo) state.current = nuevo;
  }

  function addDoc(path, content, opts) {
    opts = opts || {};
    path = String(path || "documento.md").replace(/\\/g, "/").replace(/^\/+/, "");

    /* Elige una única ruta canónica para el documento (prefiere la que no
       lleva acentos) y elimina cualquier variante equivalente ya cargada. */
    var clave = _claveRuta(path);
    var destino = path;
    Object.keys(state.docs).forEach(function (k) {
      if (k !== path && _claveRuta(k) === clave && _acentos(k) < _acentos(destino)) {
        destino = k;
      }
    });
    Object.keys(state.docs).forEach(function (k) {
      if (k !== destino && _claveRuta(k) === clave) {
        if (state.current === k) state.current = destino;
        delete state.docs[k];
      }
    });
    path = destino;

    state.docs[path] = {
      path: path,
      title: opts.title || titleFrom(content, baseName(path)),
      content: content,
      folder: folderOf(path),
      updated: Date.now()
    };
    return state.docs[path];
  }

  /* ==========================================================
     3. ÁRBOL DE DOCUMENTOS CON CARPETAS
     ========================================================== */
  let folders = new Set(), selectedFolder = "";
  const collapsed = new Set();
  let visualTimer;

  function buildTreeData() {
    const branch = path => ({ path, folders: Object.create(null), files: [] });
    const root = branch("");
    function ensure(path) {
      let node = root;
      for (const part of path.split("/").filter(Boolean)) {
        const key = node.path ? node.path + "/" + part : part;
        node = node.folders[part] ||= branch(key);
      }
      return node;
    }
    folders.forEach(ensure);
    for (const [path, doc] of Object.entries(state.docs)) {
      ensure(folderOf(path)).files.push({ path, name: baseName(path), doc });
    }
    return root;
  }

  function selectFolder(path) {
    selectedFolder = path;
    $("#rootFolder").textContent = "⌂　Galitor" + (path ? " / " + path : "");
    $$(".tree-folder", els.docTree).forEach(el => el.classList.toggle("selected", el.dataset.folder === path));
  }

  function renderTree(filter) {
    var tree = els.docTree;
    if (!tree) return;
    tree.innerHTML = "";
    var data = buildTreeData();
    var query = String(filter || "").toLowerCase().trim();

    function matches(doc, path) {
      if (!query) return true;
      return (doc.title || "").toLowerCase().indexOf(query) !== -1 ||
             path.toLowerCase().indexOf(query) !== -1 ||
             (doc.content || "").toLowerCase().indexOf(query) !== -1;
    }

    function makeFile(item) {
      if (!matches(item.doc, item.path)) return null;
      var btn = document.createElement("div");
      btn.className = "tree-file" + (state.current === item.path ? " active" : "");
      btn.setAttribute("data-path", item.path);
      btn.title = item.path;

      var icon = document.createElement("span");
      icon.className = "ficon";
      icon.textContent = "MD";

      var name = document.createElement("button");
      name.type = "button";
      name.className = "fname";
      name.textContent = item.doc.title || baseName(item.path);

      var del = document.createElement("button");
      del.className = "fdel";
      del.type = "button";
      del.title = "Eliminar documento";
      del.textContent = "×";
      del.addEventListener("click", function (ev) {
        ev.stopPropagation();
        deleteDoc(item.path);
      });

      btn.appendChild(icon);
      btn.appendChild(name);
      btn.appendChild(del);
      btn.addEventListener("click", function () { openDoc(item.path); });
      return btn;
    }

    function walk(node, container) {
      Object.keys(node.folders).sort().forEach(function (fn) {
        var child = node.folders[fn];
        var folderEl = document.createElement("button");
        folderEl.dataset.folder = child.path;
        folderEl.title = child.path;
        folderEl.type = "button";
        folderEl.className = "tree-folder";

        var chev = document.createElement("span");
        chev.className = "chev";
        chev.textContent = "▾";

        var icon = document.createElement("span");
        icon.className = "ficon";
        icon.setAttribute("aria-hidden", "true");

        var label = document.createElement("span");
        label.className = "folder-name";
        label.textContent = fn;

        folderEl.appendChild(chev);
        folderEl.appendChild(icon);
        folderEl.appendChild(label);

        var kids = document.createElement("div");
        kids.className = "tree-children";

        function expand(open) {
          folderEl.setAttribute("aria-expanded", open);
          folderEl.classList.toggle("collapsed", !open);
          kids.classList.toggle("hidden", !open);
        }
        expand(query || !collapsed.has(child.path));
        folderEl.addEventListener("click", function () {
          selectFolder(child.path);
          if (kids.classList.contains("hidden")) collapsed.delete(child.path);
          else collapsed.add(child.path);
          expand(!collapsed.has(child.path));
        });

        walk(child, kids);
        if (query && !kids.childElementCount && !child.path.toLowerCase().includes(query)) return;
        if (!kids.childElementCount) {
          const add = document.createElement("button");
          add.className = "empty-folder";
          add.textContent = "＋ Crear aquí";
          add.onclick = () => { selectFolder(child.path); newDoc(); };
          kids.append(add);
        }
        container.appendChild(folderEl);
        container.appendChild(kids);
      });

      node.files
        .sort(function (a, b) { return (a.doc.title || a.name).localeCompare(b.doc.title || b.name); })
        .forEach(function (f) {
          var el = makeFile(f);
          if (el) container.appendChild(el);
        });
    }

    walk(data, tree);
    selectFolder(selectedFolder);

    if (tree.children.length === 0) {
      var msg = document.createElement("p");
      msg.className = "sidebar-hint";
      msg.textContent = query
        ? "Sin resultados para «" + filter + "»."
        : "No hay documentos guardados. Pulsa «Nuevo», «Abrir carpeta» o arrastra archivos .md.";
      tree.appendChild(msg);
    }

    var count = Object.keys(state.docs).length;
    if (els.statusDocs) els.statusDocs.textContent = count + (count === 1 ? " documento" : " documentos");
  }

  /* ==========================================================
     4. EDITOR Y VISTA PREVIA
     ========================================================== */
  function updatePreview() {
    if (!els.preview || !els.editor) return;
    els.preview.innerHTML = renderMarkdown(els.editor.value);
    addHeadingIds(els.preview);
    renderOutline();
    addCopyButtons(els.preview);
  }

  function updateWordCount() {
    if (!els.editor || !els.wordCount) return;
    var text = els.editor.value.replace(/```[\s\S]*?```/g, " ");
    var words = text.split(/\s+/).filter(function (w) { return w.length > 1; }).length;
    var lines = els.editor.value.split("\n").length;
    els.wordCount.textContent = words + (words === 1 ? " palabra" : " palabras") + " · " + lines + " líneas";
  }

  function openDoc(path) {
    var doc = state.docs[path];
    if (!doc) { showToast("Documento no encontrado", "error"); return; }
    flushVisual();
    if (state.dirty) saveLibrary();
    state.current = path;
    selectFolder(folderOf(path));
    state.dirty = !!doc.draft;
    $("#imageSize").hidden = true;
    [els.editor, els.preview, els.visualEditor].forEach(el => el.scrollTop = 0);
    if (els.docTitle) els.docTitle.value = doc.title;
    if (els.docPath) els.docPath.textContent = path;
    if (els.editor) els.editor.value = doc.content;
    if (editMode === "visual") syncMarkdownToVisual();
    updatePreview();
    updateWordCount();
    renderTree(els.searchDocs ? els.searchDocs.value : "");
    setStatus(state.dirty ? "Borrador local · " + path : "Abierto: " + path);
  }

  function flushVisual() {
    if (!visualTimer) return;
    clearTimeout(visualTimer);
    visualTimer = null;
    if (editMode === "visual") syncVisualToMarkdown();
  }

  function newDoc(kind) {
    const parent = $("#createParent");
    parent.replaceChildren(new Option("Galitor", ""));
    function collect(node) {
      Object.keys(node.folders).sort().forEach(key => {
        const child = node.folders[key];
        parent.add(new Option("Galitor / " + child.path, child.path));
        collect(child);
      });
    }
    collect(buildTreeData());
    parent.value = selectedFolder;
    if (parent.selectedIndex < 0) parent.selectedIndex = 0;
    $("#createForm").elements.kind.value = kind === "folder" ? "folder" : "doc";
    $("#createName").value = "";
    $("#createName").setCustomValidity("");
    $("#createDialog").showModal();
    $("#createName").focus();
  }

  async function createItem(event) {
    event.preventDefault();
    const form = event.currentTarget, input = $("#createName");
    const folder = form.elements.kind.value === "folder";
    const name = folder ? input.value.trim() : input.value.trim().replace(/\.md$/i, "");
    const parent = $("#createParent").value;
    const path = (parent ? parent + "/" : "") + name + (folder ? "" : ".md");
    const content = "# " + name + "\n\n";
    function fail(message) {
      input.setCustomValidity(message);
      input.reportValidity();
    }
    if (!name || /[\\/:*?"<>|]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ||
        (folder && /^(imagenes|\.git|node_modules|__pycache__|cache)$/i.test(name))) {
      return fail("Elige un nombre válido para Windows.");
    }
    if ([...Object.keys(state.docs), ...Array.from($("#createParent").options, o => o.value)]
        .some(p => _claveRuta(p) === _claveRuta(path))) return fail("Ese nombre ya existe aquí.");
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      if (MODO_SERVIDOR) {
        const result = await apiPost(folder ? "api/folder" : "api/write", { path, content, create: true });
        if (!result?.ok) throw Error();
      } else if (folder) {
        let dir = await ensureProjectDir(false);
        if (dir) {
          for (const part of (Config.documentos + "/" + path).split("/").filter(Boolean)) {
            dir = await dir.getDirectoryHandle(part, {create:true});
          }
        } else {
          localStorage.setItem("galitor.folders", JSON.stringify([...folders, path]));
        }
      }
    } catch {
      return fail("No se pudo crear. Revisa el nombre, los permisos y si ya existe.");
    } finally {
      submit.disabled = false;
    }
    flushVisual();
    $("#createDialog").close();
    $("#documentsTab").click();
    els.searchDocs.value = "";
    for (const key of collapsed) if (path.startsWith(key + "/")) collapsed.delete(key);
    if (folder) {
      folders.add(path);
      selectFolder(path);
      renderTree("");
      els.workspace.classList.remove("sidebar-hidden");
    } else {
      addDoc(path, content);
      saveLibrary();
      openDoc(path);
      if (matchMedia("(max-width:900px)").matches) els.workspace.classList.add("sidebar-hidden");
      if (els.workspace.classList.contains("view-preview")) applyView("split");
      if (editMode === "md") {
        els.editor.focus();
        els.editor.setSelectionRange(content.length, content.length);
      } else els.visualEditor.focus();
    }
    const item = $(folder ? ".tree-folder.selected" : ".tree-file.active", els.docTree);
    item?.classList.add("created");
    item?.scrollIntoView({block:"nearest"});
    showToast(folder ? "Carpeta creada" : "Documento creado");
  }

  function deleteDoc(path) {
    if (!state.docs[path]) return;
    if (!confirm("¿Quitar «" + path + "» de la biblioteca? Se perderán los cambios sin guardar. El archivo en disco se conserva.")) return;
    flushVisual();
    delete state.docs[path];
    if (state.current === path) {
      var keys = Object.keys(state.docs);
      state.current = null;
      if (keys.length) {
        openDoc(keys[0]);
      } else {
        if (els.editor) els.editor.value = "";
        if (els.docTitle) els.docTitle.value = "";
        if (els.docPath) els.docPath.textContent = "—";
        if (els.preview) els.preview.innerHTML = "";
        els.visualEditor.replaceChildren();
        renderOutline();
        updateWordCount();
      }
    }
    saveLibrary();
    renderTree(els.searchDocs ? els.searchDocs.value : "");
    showToast("Documento retirado de la biblioteca", "warn");
  }

  var _guardando = false;
  async function saveCurrent() {
    if (_guardando) return;
    if (!state.current || !state.docs[state.current]) {
      showToast("No hay documento abierto", "warn");
      return;
    }
    _guardando = true;
    try {
      flushVisual();
      var doc = state.docs[state.current];
      doc.content = els.editor ? els.editor.value : doc.content;
      var typed = els.docTitle ? els.docTitle.value.trim() : "";
      doc.title = typed || titleFrom(doc.content, baseName(doc.path));
      doc.updated = Date.now();
      const snapshot = doc.content;
      var ok = saveLibrary();
      renderTree(els.searchDocs ? els.searchDocs.value : "");
      if (ok) setStatus("Guardado " + new Date().toLocaleTimeString());
      var rutaDisco = "";
      try { rutaDisco = await _guardarEnDisco(); } catch (e) {}
      if (rutaDisco && doc.content === snapshot) {
        doc.draft = false;
        saveLibrary();
        if (state.current !== doc.path) return;
        state.dirty = false;
        setStatus("Guardado en disco: " + rutaDisco);
        showToast("Guardado en disco");
      } else if (!rutaDisco && MODO_SERVIDOR) {
        setStatus("No se pudo guardar en disco.");
        showToast("Error de guardado. Exporta el archivo para conservarlo.", "error");
      } else if (!rutaDisco && ok) {
        setStatus("Guardado (navegador). Conecta la carpeta en «⚙ Rutas» para escribir el .md en disco.");
        showToast("Guardado en el navegador");
      }
    } finally {
      _guardando = false;
    }
  }
    /* ==========================================================
     5. COMANDOS DE LA BARRA DE HERRAMIENTAS
     ========================================================== */
    function replaceRange(ta, text, start, end) {
    if (!ta) return;
    var value = String(ta.value == null ? "" : ta.value);
    start = (start == null) ? value.length : start;
    end = (end == null) ? start : end;
    ta.value = value.slice(0, start) + text + value.slice(end);
    var caret = start + String(text).length;
    if (typeof ta.setSelectionRange === "function") {
      try { ta.setSelectionRange(caret, caret); } catch (e) {}
    }
  }

  function wrapSelection(before, after, placeholder) {
    var ta = els.editor;
    if (!ta) return;
    var start = ta.selectionStart, end = ta.selectionEnd;
    var sel = ta.value.slice(start, end) || placeholder || "";
    var text = before + sel + (after == null ? before : after);
    replaceRange(ta, text, start, end);
    if (typeof ta.focus === "function") ta.focus();
    onEditorInput();
  }

  function prefixLines(prefix, numbered) {
    var ta = els.editor;
    if (!ta) return;
    var start = ta.selectionStart, end = ta.selectionEnd;
    var first = ta.value.lastIndexOf("\n", start - 1) + 1;
    var lastNl = ta.value.indexOf("\n", end);
    var last = lastNl === -1 ? ta.value.length : lastNl;
    var block = ta.value.slice(first, last);
    var lines = block.split("\n").map(function (l, idx) {
      var clean = l.replace(/^\s*(?:[-*+]\s+|\d+\.\s+|>\s?)/, "");
      return numbered ? (idx + 1) + ". " + clean : prefix + clean;
    });
    replaceRange(ta, lines.join("\n"), first, last);
    if (typeof ta.focus === "function") ta.focus();
    onEditorInput();
  }

  function applyInlineStyle(styleProp, value, placeholder) {
    var ta = els.editor;
    if (!ta) return;
    var start = ta.selectionStart, end = ta.selectionEnd;
    var sel = ta.value.slice(start, end) || placeholder || "texto";
    var tag = '<span style="' + styleProp + ':' + value + '">' + sel + "</span>";
    ta.setRangeText(tag, start, end, "end");
    ta.focus();
    onEditorInput();
  }

  function runCommand(cmd) {
    var ta = els.editor;
    if (!ta) return;
    if (editMode === "visual" && els.visualEditor) { runVisualCommand(cmd); return; }
    switch (cmd) {
      case "bold": wrapSelection("**", "**", "negrita"); break;
      case "italic": wrapSelection("*", "*", "cursiva"); break;
      case "strike": wrapSelection("~~", "~~", "tachado"); break;
      case "code": wrapSelection("`", "`", "código"); break;
      case "ul": prefixLines("- ", false); break;
      case "ol": prefixLines("", true); break;
      case "task": prefixLines("- [ ] ", false); break;
      case "quote": prefixLines("> ", false); break;
      case "align-left": applyInlineStyle("text-align", "left", "texto"); break;
      case "align-center": applyInlineStyle("text-align", "center", "texto"); break;
      case "align-right": applyInlineStyle("text-align", "right", "texto"); break;
      case "align-justify": applyInlineStyle("text-align", "justify", "texto"); break;
      case "link": wrapSelection("[", "](https://)", "texto del enlace"); break;
      case "image": wrapSelection("![", "](ruta/o/url.png)", "descripción"); break;
      case "codeblock": wrapSelection("\n```\n", "\n```\n", "código"); break;
      case "hr": wrapSelection("\n---\n", "", ""); break;
      case "table":
        wrapSelection("\n| Columna 1 | Columna 2 | Columna 3 |\n| --- | :---: | ---: |\n| a | b | c |\n| d | e | f |\n", "", "");
        break;
      default: break;
    }
  }

  function onEditorInput() {
    if (!state.current || !state.docs[state.current]) return;
    state.docs[state.current].content = els.editor.value;
    state.docs[state.current].draft = state.dirty = true;
    updatePreview();
    updateWordCount();
    setStatus("Editando…");
  }

  /* ==========================================================
     6. CARGA DE DOCUMENTOS DEL DISCO
     ========================================================== */
  function fetchJson(url) {
    return fetch(url, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  function fetchText(url) {
    return fetch(url, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.text();
    });
  }

  function loadFromManifest() {
    return fetchJson(DOCS_BASE + "manifest.json").then(function (manifest) {
      var files = Array.isArray(manifest.archivos) ? manifest.archivos : [];
      if (!files.length) throw new Error("Manifiesto sin archivos");
      return Promise.all(files.map(function (rel) {
        return fetchText(DOCS_BASE + rel).then(function (txt) {
          return { path: rel, content: txt };
        }).catch(function () { return null; });
      }));
    }).then(function (list) {
      var added = 0;
      list.forEach(function (item) {
        if (!item) return;
        if (state.docs[item.path]) return;
        addDoc(item.path, item.content);
        added++;
      });
      if (!added) throw new Error("Nada nuevo");
      return added;
    });
  }

  /* Documentos INCLUIDOS en la app (docs_embedded.js): permiten que el editor
     funcione con doble clic (file://), donde fetch() está bloqueado. */
  function mergeEmbeddedDocs() {
    var emb = window.__DOCS_EMBEDDED__;
    if (!emb || typeof emb !== "object") return 0;
    var added = 0;
    Object.keys(emb).forEach(function (path) {
      if (state.docs[path]) return;
      var contenido = String(emb[path] == null ? "" : emb[path]);
      if (!contenido) return;
      addDoc(path, contenido);
      added++;
    });
    return added;
  }

  function loadFromFileList(files, folderPrefix) {
    var arr = Array.prototype.slice.call(files || []).filter(function (f) {
      return /\.(md|markdown|txt)$/i.test(f.name);
    });
    if (!arr.length) { showToast("No hay archivos .md válidos", "warn"); return Promise.resolve(0); }
    return Promise.all(arr.map(function (f) {
      return new Promise(function (resolve) {
        var reader = new FileReader();
        reader.onload = function () {
          var p = (folderPrefix ? folderPrefix + "/" : "") +
                  (f.webkitRelativePath ? f.webkitRelativePath.replace(/[^/]+\/?$/, "") : "") + f.name;
          p = p.replace(/\/+/g, "/").replace(/^\//, "");
          resolve({ path: p, content: String(reader.result || "") });
        };
        reader.onerror = function () { resolve(null); };
        reader.readAsText(f);
      });
    })).then(function (list) {
      var added = 0;
      list.forEach(function (item) {
        if (!item || state.docs[item.path]) return;
        addDoc(item.path, item.content);
        added++;
      });
      return added;
    });
  }

  function importFiles(files, prefix) {
    loadFromFileList(files, prefix).then(function (added) {
      if (!added) { showToast("No se añadió ningún documento nuevo", "warn"); return; }
      saveLibrary();
      renderTree(els.searchDocs ? els.searchDocs.value : "");
      var primero = Object.keys(state.docs)[0];
      if (!state.current && primero) openDoc(primero);
      showToast(added + (added === 1 ? " documento importado" : " documentos importados"));
    }).catch(function () { showToast("Error al importar", "error"); });
  }

  async function openFolderDialog() {
    if (!window.showDirectoryPicker) {
      var input = document.createElement("input");
      input.type = "file";
      input.setAttribute("webkitdirectory", "");
      input.multiple = true;
      input.addEventListener("change", function () { importFiles(input.files, ""); });
      input.click();
      showToast("Tu navegador no permite leer carpetas directas: selecciona archivos", "warn");
      return;
    }
    try {
      var dir = await window.showDirectoryPicker({ mode: "read" });
      var recogidos = [];
      async function recorrer(handle, prefix) {
        for await (var entry of handle.values()) {
          if (entry.kind === "file" && /\.(md|markdown|txt)$/i.test(entry.name)) {
            var file = await entry.getFile();
            var txt = await file.text();
            recogidos.push({ path: (prefix ? prefix + "/" : "") + entry.name, content: txt });
          } else if (entry.kind === "directory" && prefix.split("/").length < 4) {
            await recorrer(entry, (prefix ? prefix + "/" : "") + entry.name);
          }
        }
      }
      await recorrer(dir, "");
      var added = 0;
      recogidos.forEach(function (item) {
        if (state.docs[item.path]) return;
        addDoc(item.path, item.content);
        added++;
      });
      if (!added) { showToast("Sin documentos nuevos en la carpeta", "warn"); return; }
      saveLibrary();
      renderTree("");
      if (!state.current) openDoc(Object.keys(state.docs)[0]);
      showToast(added + " documentos cargados desde la carpeta");
    } catch (e) {
      if (e && e.name !== "AbortError") showToast("No se pudo abrir la carpeta", "error");
    }
  }

  /* ==========================================================
     7. EXPORTAR
     ========================================================== */
  function descargar(nombre, contenido, tipo) {
    var blob = new Blob([contenido], { type: tipo || "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1200);
  }

  function docHtml(title, body) {
    return '<!DOCTYPE html>\n<html lang="es"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">' +
      "<title>" + escapeHtml(title) + "</title>" +
      '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.19.1/dist/katex.min.css">' +
      "<style>" +
      "body{font-family:Inter,system-ui,sans-serif;max-width:820px;margin:48px auto;padding:0 24px;" +
      "line-height:1.75;color:#1a2230;background:#fff}" +
      "h1,h2,h3{font-family:'Space Grotesk',Inter,sans-serif;color:#0d1220}" +
      "pre{background:#0d1220;color:#e6edf8;padding:16px;border-radius:10px;overflow:auto}" +
      "code{font-family:'JetBrains Mono',monospace}table{border-collapse:collapse;width:100%}" +
      "th,td{border:1px solid #d8e2f1;padding:8px 12px}th{background:#eef2f9}" +
      "blockquote{border-left:4px solid #4f8cff;margin:0;padding:.4em 1em;background:#f5f8ff}" +
      ".math-display{overflow-x:auto;overflow-y:hidden;padding:.2em 0}" +
      "</style></head><body>" + body + "</body></html>";
  }

  function exportAs(kind) {
    flushVisual();
    if (kind === "json") {
      descargar("biblioteca.json", JSON.stringify(state.docs, null, 2), "application/json");
      showToast("Biblioteca exportada"); return;
    }
    if (!state.current || !state.docs[state.current]) { showToast("Abre un documento primero", "warn"); return; }
    var doc = state.docs[state.current];
    var content = els.editor ? els.editor.value : doc.content;
    var name = slugName(doc.title || baseName(doc.path));
    if (kind === "md") descargar(name + ".md", content, "text/markdown;charset=utf-8");
    else if (kind === "txt") descargar(name + ".txt", content.replace(/[*_`#>~]/g, ""), "text/plain;charset=utf-8");
    else descargar(name + ".html", docHtml(doc.title, renderMarkdown(content)), "text/html;charset=utf-8");
    showToast("Exportado como ." + kind);
  }

  /* ==========================================================
     8. TEMAS Y VISTA
     ========================================================== */
  function applyTheme(name) {
    document.body.setAttribute("data-theme", name);
    try { localStorage.setItem(LS_THEME, name); } catch (e) {}
    if (els.themeSelect) els.themeSelect.value = name;
  }

  function applyView(mode, persist) {
    var ws = els.workspace;
    if (ws) {
      ws.classList.remove("view-split", "view-editor", "view-preview");
      ws.classList.add("view-" + mode);
    }
    [els.viewEditor, els.viewSplit, els.viewPreview].forEach(function (b) {
      if (b) b.classList.toggle("active", b.getAttribute("data-view") === mode);
    });
    if (persist !== false) {
      try { localStorage.setItem(LS_VIEW, mode); } catch (e) {}
    }
  }

  /* ==========================================================
     9. ENLACE DE EVENTOS
     ========================================================== */
  function bind() {
    els.editor     = document.getElementById("editor");
    els.preview    = document.getElementById("preview");
    els.docTree    = document.getElementById("docTree");
    els.docTitle   = document.getElementById("docTitle");
    els.docPath    = document.getElementById("docPath");
    els.wordCount  = document.getElementById("wordCount");
    els.searchDocs = document.getElementById("searchDocs");
    els.toast      = document.getElementById("toast");
    els.statusSave = document.getElementById("statusSave");
    els.statusDocs = document.getElementById("statusDocs");
    els.statusCursor = document.getElementById("statusCursor");
    els.workspace  = document.getElementById("workspace");
    els.sidebar    = document.getElementById("sidebar");
    els.themeSelect = document.getElementById("themeSelect");
    els.viewEditor  = document.getElementById("viewEditor");
    els.viewSplit   = document.getElementById("viewSplit");
    els.viewPreview = document.getElementById("viewPreview");
    els.imgModal    = document.getElementById("imgModal");
    els.imgUrl      = document.getElementById("imgUrl");
    els.imgAlt      = document.getElementById("imgAlt");
    els.imgDownload = document.getElementById("imgDownload");
    els.imgStatus   = document.getElementById("imgStatus");
    els.visualEditor = document.getElementById("visualEditor");
    els.rutasModal  = document.getElementById("rutasModal");
    els.rutaDocs    = document.getElementById("rutaDocs");
    els.rutaImgs    = document.getElementById("rutaImgs");
    els.rutasStatus = document.getElementById("rutasStatus");

    if (!els.editor || !els.preview) return;

    els.editor.addEventListener("input", onEditorInput);
    els.editor.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault(); saveCurrent();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault(); runCommand("bold");
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "i") {
        e.preventDefault(); runCommand("italic");
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault(); runCommand("link");
      } else if (e.key === "Tab") {
        e.preventDefault();
        var s = els.editor.selectionStart;
        els.editor.setRangeText("  ", s, els.editor.selectionEnd, "end");
        onEditorInput();
      }
    });

    function updateCursor() {
      if (!els.statusCursor || !els.editor) return;
      var parts = els.editor.value.slice(0, els.editor.selectionStart).split("\n");
      els.statusCursor.textContent = "Línea " + parts.length + ", col " + (parts[parts.length - 1].length + 1);
    }
    ["click", "keyup", "input"].forEach(function (ev) {
      els.editor.addEventListener(ev, updateCursor);
    });

    if (els.docTitle) {
      els.docTitle.addEventListener("input", function () {
        if (!state.current || !state.docs[state.current]) return;
        state.docs[state.current].draft = state.dirty = true;
        state.docs[state.current].title = els.docTitle.value.trim() || baseName(state.current);
        state.docs[state.current].updated = Date.now();
        renderTree(els.searchDocs ? els.searchDocs.value : "");
      });
    }

    $$("#toolbar [data-cmd]").forEach(function (btn) {
      btn.addEventListener("click", function () { runCommand(btn.getAttribute("data-cmd")); });
    });

    /* Conmutador Markdown <-> Visual */
    $$(".edit-mode-switch [data-mode]").forEach(function (b) {
      b.addEventListener("click", function () { setEditMode(b.getAttribute("data-mode")); });
    });
    if (els.visualEditor) {

      els.visualEditor.addEventListener("input", function () {
        clearTimeout(visualTimer);
        visualTimer = setTimeout(function () {
          visualTimer = null;
          try { renderRawMathInVisual(); } catch (e) {}
          syncVisualToMarkdown();
          setStatus("Editando… (visual)");
        }, 350);
      });
      // Pegar: imagen del portapapeles, enlace de imagen, o texto plano.
      els.visualEditor.addEventListener("paste", function (e) {
        var cd = e.clipboardData || window.clipboardData;
        var file = null;
        if (cd && cd.items) {
          for (var i = 0; i < cd.items.length; i++) {
            if (cd.items[i].type && cd.items[i].type.indexOf("image/") === 0) {
              file = cd.items[i].getAsFile();
              break;
            }
          }
        }
        if (file) { e.preventDefault(); procesarImagenPegada(file); return; }
        var texto = cd ? cd.getData("text") : "";
        if (texto && _esUrlImagen(texto.trim())) {
          e.preventDefault();
          _insertarImagenPorUrlRapida(texto.trim());
          return;
        }
        if (texto) {
          e.preventDefault();
          var tieneMath = /\$\$[\s\S]+?\$\$/.test(texto) ||
            /(^|[^\\$])\$[^\s$](?:[^$\n]*?[^\s$])?\$(?!\d)/.test(texto);
          try {
            if (tieneMath) {
              document.execCommand("insertHTML", false, textWithMathHTML(texto));
            } else {
              document.execCommand("insertText", false, texto);
            }
          } catch (err) {
            try { document.execCommand("insertText", false, texto); } catch (err2) {}
          }
        }
      });
    }
    if (els.editor) {
      els.editor.addEventListener("paste", function (e) {
        var cd = e.clipboardData || window.clipboardData;
        var file = null;
        if (cd && cd.items) {
          for (var i = 0; i < cd.items.length; i++) {
            if (cd.items[i].type && cd.items[i].type.indexOf("image/") === 0) {
              file = cd.items[i].getAsFile();
              break;
            }
          }
        }
        if (file) { e.preventDefault(); procesarImagenPegada(file); return; }
        var texto = cd ? cd.getData("text") : "";
        if (texto && _esUrlImagen(texto.trim())) {
          e.preventDefault();
          _insertarImagenPorUrlRapida(texto.trim());
        }
      });
    }

    var blockSelect = document.getElementById("blockSelect");
    if (blockSelect) {
      blockSelect.addEventListener("change", function () {
        var v = blockSelect.value;
        if (editMode === "visual" && els.visualEditor) {
          els.visualEditor.focus();
          try {
            if (v === "quote") document.execCommand("formatBlock", false, "<blockquote>");
            else if (v === "pre") document.execCommand("formatBlock", false, "<pre>");
            else if (/^h[1-4]$/.test(v)) document.execCommand("formatBlock", false, "<" + v + ">");
            else document.execCommand("formatBlock", false, "<p>");
          } catch (e) {}
          syncVisualToMarkdown();
          blockSelect.value = "p";
          return;
        }
        if (v === "quote") runCommand("quote");
        else if (v === "pre") runCommand("codeblock");
        else if (/^h[1-4]$/.test(v)) {
          var ta = els.editor;
          var lineStart = ta.value.lastIndexOf("\n", ta.selectionStart - 1) + 1;
          var old = ta.value.slice(lineStart).match(/^#{1,6}[ \t]+/);
          ta.setRangeText("#".repeat(+v.charAt(1)) + " ", lineStart, lineStart + (old ? old[0].length : 0), "end");
          onEditorInput();
        } else {
          const editor = els.editor;
          const start = editor.value.lastIndexOf("\n", editor.selectionStart - 1) + 1;
          const marker = editor.value.slice(start).match(/^#{1,6}[ \t]+/);
          if (marker) {
            editor.setRangeText("", start, start + marker[0].length, "end");
            onEditorInput();
          }
        }
        blockSelect.value = "p";
      });
    }

    var fg = document.getElementById("fgColor");
    var bg = document.getElementById("bgColor");
    var btnText = document.getElementById("btnTextColor");
    var btnHi = document.getElementById("btnHighlight");
    if (btnText) btnText.addEventListener("click", function () {
      if (editMode === "visual" && els.visualEditor) {
        els.visualEditor.focus();
        try { document.execCommand("styleWithCSS", false, true); } catch (e) {}
        document.execCommand("foreColor", false, fg ? fg.value : "#ffffff");
        syncVisualToMarkdown();
      } else {
        applyInlineStyle("color", fg ? fg.value : "#ffffff", "texto de color");
      }
    });
    if (btnHi) btnHi.addEventListener("click", function () {
      if (editMode === "visual" && els.visualEditor) {
        els.visualEditor.focus();
        try { document.execCommand("styleWithCSS", false, true); } catch (e) {}
        document.execCommand("hiliteColor", false, bg ? bg.value : "#7c3aed");
        syncVisualToMarkdown();
      } else {
        applyInlineStyle("background-color", bg ? bg.value : "#7c3aed", "texto resaltado");
      }
    });

    var fontSelect = document.getElementById("fontSelect");
    if (fontSelect) fontSelect.addEventListener("change", function () {
      if (!fontSelect.value) return;
      if (editMode === "visual" && els.visualEditor) {
        els.visualEditor.focus();
        try { document.execCommand("styleWithCSS", false, true); } catch (e) {}
        document.execCommand("fontName", false, fontSelect.value);
        syncVisualToMarkdown();
      } else {
        applyInlineStyle("font-family", fontSelect.value, "texto");
      }
      fontSelect.value = "";
    });

    var sizeSelect = document.getElementById("sizeSelect");
    if (sizeSelect) sizeSelect.addEventListener("change", function () {
      if (!sizeSelect.value) return;
      if (editMode === "visual" && els.visualEditor) {
        _applyVisualStyle("font-size", sizeSelect.value);
      } else {
        applyInlineStyle("font-size", sizeSelect.value, "texto");
      }
      sizeSelect.value = "";
    });

    if (els.themeSelect) {
      els.themeSelect.addEventListener("change", function () { applyTheme(els.themeSelect.value); });
    }
    [els.viewEditor, els.viewSplit, els.viewPreview].forEach(function (b) {
      if (b) b.addEventListener("click", function () {
        if (editMode === "visual") setEditMode("md");
        applyView(b.getAttribute("data-view"));
      });
    });

    if (els.searchDocs) {
      els.searchDocs.addEventListener("input", function () { renderTree(els.searchDocs.value); });
    }

    var btnNuevo = document.getElementById("btnNuevo");
    if (btnNuevo) btnNuevo.addEventListener("click", newDoc);
    var btnGuardar = document.getElementById("btnGuardar");
    if (btnGuardar) btnGuardar.addEventListener("click", saveCurrent);
    var btnEliminar = document.getElementById("btnEliminar");
    if (btnEliminar) btnEliminar.addEventListener("click", function () {
      if (state.current) deleteDoc(state.current);
      else showToast("Abre un documento primero", "warn");
    });
    var btnAbrir = document.getElementById("btnAbrirCarpeta");
    if (btnAbrir) btnAbrir.addEventListener("click", openFolderDialog);
    var btnRefresh = document.getElementById("btnRefresh");
    if (btnRefresh) btnRefresh.addEventListener("click", async function () {
      var r = await cargarDocsDesdeCarpeta(false);
      if (r.ok) {
        showToast(r.added + " documentos cargados desde " + Config.documentos);
      } else {
        showToast("Conecta la carpeta del proyecto en «⚙ Rutas»", "warn");
      }
    });

    /* Rutas configurables (config.json) */
    var btnRutas = document.getElementById("btnRutas");
    if (btnRutas) btnRutas.addEventListener("click", abrirModalRutas);
    var rutasCancelar = document.getElementById("rutasCancelar");
    if (rutasCancelar) rutasCancelar.addEventListener("click", cerrarModalRutas);
    var rutasGuardar = document.getElementById("rutasGuardar");
    if (rutasGuardar) rutasGuardar.addEventListener("click", guardarRutas);
    var rutasConectar = document.getElementById("rutasConectar");
    if (rutasConectar) rutasConectar.addEventListener("click", conectarCarpetaProyecto);
    var rutasCargar = document.getElementById("rutasCargar");
    if (rutasCargar) rutasCargar.addEventListener("click", async function () {
      var chk = document.getElementById("rutasReemplazar");
      var r = await cargarDocsDesdeCarpeta(!!(chk && chk.checked));
      if (r.ok) {
        _setRutasStatus(r.added + " documentos cargados (total " + r.total + ").",
                        "ok");
      } else {
        _setRutasStatus("Conecta la carpeta del proyecto primero.", "error");
      }
    });
    if (els.rutasModal) {
      els.rutasModal.addEventListener("click", function (e) {
        if (e.target === els.rutasModal) cerrarModalRutas();
      });
    }
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && els.rutasModal &&
          els.rutasModal.classList.contains("open")) {
        cerrarModalRutas();
      }
    });

    var fileImport = document.getElementById("fileImport");
    if (fileImport) {
      fileImport.addEventListener("change", function () {
        importFiles(fileImport.files, "");
        fileImport.value = "";
      });
    }

    /* Imagen desde URL + carpeta imagenes/ */
    var btnImageUrl = document.getElementById("btnImageUrl");
    if (btnImageUrl) btnImageUrl.addEventListener("click", abrirModalImagen);
    var imgCancel = document.getElementById("imgCancel");
    if (imgCancel) imgCancel.addEventListener("click", cerrarModalImagen);
    var imgInsertBtn = document.getElementById("imgInsertBtn");
    if (imgInsertBtn) imgInsertBtn.addEventListener("click", insertarImagenUrl);
    if (els.imgModal) {
      els.imgModal.addEventListener("click", function (e) {
        if (e.target === els.imgModal) cerrarModalImagen();
      });
    }
    if (els.imgUrl) {
      els.imgUrl.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); insertarImagenUrl(); }
      });
    }
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && els.imgModal && els.imgModal.classList.contains("open")) {
        cerrarModalImagen();
      }
    });
    var btnImagesFolder = document.getElementById("btnImagesFolder");
    if (btnImagesFolder) btnImagesFolder.addEventListener("click", async function () {
      if (MODO_SERVIDOR) {
        showToast("Servidor local activo: acceso completo, sin permisos.");
        abrirModalRutas();
        return;
      }
      try {
        var d = await ensureImagesDir(true);
        showToast(d ? "Carpeta del proyecto autorizada (guardado en disco activado)"
                    : "No se eligió la carpeta (debe contener index.html)",
                  d ? "ok" : "warn");
      } catch (e) {
        showToast("No se pudo autorizar la carpeta", "error");
      }
    });

    var btnSidebar = document.getElementById("btnSidebar");
    if (btnSidebar) btnSidebar.addEventListener("click", function () {
      if (els.workspace) {
        var oculta = els.workspace.classList.toggle("sidebar-hidden");
        btnSidebar.classList.toggle("active", oculta);
      }
    });

    var exportMenu = document.getElementById("exportMenu");
    var btnExport = document.getElementById("btnExport");
    var dropdownExport = btnExport ? btnExport.closest(".dropdown") : null;
    if (btnExport && exportMenu && dropdownExport) {
      btnExport.addEventListener("click", function (e) {
        e.stopPropagation();
        dropdownExport.classList.toggle("open");
      });
      exportMenu.addEventListener("click", function (e) {
        var b = e.target.closest ? e.target.closest("[data-export]") : null;
        if (!b) return;
        exportAs(b.getAttribute("data-export"));
        dropdownExport.classList.remove("open");
      });
      document.addEventListener("click", function () {
        dropdownExport.classList.remove("open");
      });
    }

    document.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault(); saveCurrent();
      }
    });

    window.addEventListener("beforeunload", function () {
      flushVisual();
      if (state.dirty) saveLibrary();
    });

    /* Arrastrar y soltar archivos */
    ["dragenter", "dragover"].forEach(function (ev) {
      document.addEventListener(ev, function (e) {
        e.preventDefault();
        document.body.classList.add("drag-over");
      });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      document.addEventListener(ev, function (e) {
        e.preventDefault();
        if (ev === "drop" || e.target === document.body) document.body.classList.remove("drag-over");
      });
    });
    document.addEventListener("drop", function (e) {
      if (!e.dataTransfer || document.body.classList.contains("presenting")) return;
      var archivos = Array.prototype.slice.call(e.dataTransfer.files || []);
      if (!archivos.length) return;
      var imagenes = archivos.filter(function (f) {
        return /^image\//i.test(f.type || "");
      });
      var documentos = archivos.filter(function (f) {
        return !/^image\//i.test(f.type || "");
      });
      if (imagenes.length) {
        e.preventDefault();
        imagenes.forEach(function (f) { procesarImagenPegada(f); });
      }
      if (documentos.length) importFiles(documentos, "");
    });
  }

  /* ==========================================================
     10. INICIALIZACIÓN
     ========================================================== */
  /* ---- Barra de herramientas plegable ---- */
  var LS_TOOLS = "galitor:tools:v1";
  function renderOutline() {
    const nav = $("#outline");
    if (nav.hidden) return;
    nav.replaceChildren();
    const headings = $$("h1,h2,h3,h4,h5,h6", els.preview);
    if (!headings.length) nav.textContent = "Añade un título con # para verlo aquí.";
    headings.forEach((heading, index) => {
      const button = document.createElement("button");
      button.textContent = heading.textContent;
      button.style.paddingLeft = (12 * Number(heading.tagName[1])) + "px";
      button.onclick = () => {
        if (matchMedia("(max-width:900px)").matches) els.workspace.classList.add("sidebar-hidden");
        if (editMode === "visual") {
          $$("h1,h2,h3,h4,h5,h6", els.visualEditor)[index]?.scrollIntoView({block:"start"});
        } else {
          if (els.workspace.classList.contains("view-editor")) applyView("split");
          heading.scrollIntoView({block:"start"});
        }
        $$(".active", nav).forEach(el => el.classList.remove("active"));
        button.classList.add("active");
      };
      nav.append(button);
    });
  }

  function imageMarkup(img) {
    const src = img.getAttribute("src") || "";
    const alt = img.alt.replace(/[\[\]]/g, "");
    const width = img.getAttribute("width");
    if (width || /[\s)]/.test(src)) {
      const clean = document.createElement("img");
      clean.setAttribute("src", src);
      clean.alt = alt;
      if (img.title) clean.title = img.title;
      if (width) clean.setAttribute("width", width);
      return clean.outerHTML;
    }
    return "![" + alt + "](" + src + (img.title ? ' "' + img.title + '"' : "") + ")";
  }

  function setupImageSize() {
    const bar = $("#imageSize"), slider = $("input", bar), output = $("output", bar);
    let target, source, match;
    function close() {
      bar.hidden = true;
      target?.classList.remove("sizing");
      target = null;
    }
    function resize(value) {
      if (!target?.isConnected) return close();
      if (value) target.setAttribute("width", value);
      else target.removeAttribute("width");
      output.value = value || "Auto";
    }
    function commit() {
      if (!target?.isConnected) return close();
      if (els.visualEditor.contains(target)) {
        syncVisualToMarkdown();
      } else {
        if (els.editor.value !== source) return close();
        const next = imageMarkup(target);
        els.editor.setRangeText(next, match.index, match.index + match[0].length, "preserve");
        const index = $$("img", els.preview).indexOf(target);
        onEditorInput();
        target = $$("img", els.preview)[index];
        target?.classList.add("sizing");
        match[0] = next;
        source = els.editor.value;
      }
    }
    document.addEventListener("click", e => {
      if (bar.contains(e.target)) return;
      close();
      const img = e.target.closest("#visualEditor img, #preview img");
      if (!img || document.body.classList.contains("presenting")) return;
      e.preventDefault();
      if (els.preview.contains(img)) {
        // Conserva el Markdown circundante, incluso si hay imágenes repetidas.
        source = els.editor.value;
        const tokens = source.matchAll(/^\s*\x60{3}[\s\S]*?^\s*\x60{3}|\x60[^\x60\n]+\x60|!\[[^\]\n]*\]\([^\s)]+(?:\s+"[^"]*")?\)|<img\b[^>]*>/gim);
        const images = Array.from(tokens).filter(m => /^[!<]/.test(m[0]));
        match = images[$$("img", els.preview).indexOf(img)];
        if (!match || images.length !== $$("img", els.preview).length ||
            !match[0].includes(img.getAttribute("src")) && !match[0].includes(escapeHtml(img.getAttribute("src")))) {
          return showToast("Usa el modo Visual para ajustar esta imagen.");
        }
      }
      target = img;
      target.classList.add("sizing");
      slider.value = Math.round(100 * img.clientWidth / img.parentElement.clientWidth);
      output.value = img.getAttribute("width") || "Auto";
      bar.hidden = false;
    });
    slider.oninput = () => resize(slider.value + "%");
    slider.onchange = commit;
    $("#naturalSize").onclick = () => { resize(""); commit(); close(); };
    $("#finishSize").onclick = close;
    document.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
    $("#imageFileBtn").onclick = () => $("#imageFile").click();
    $("#imageFile").onchange = e => {
      if (e.target.files[0]) procesarImagenPegada(e.target.files[0]);
      e.target.value = "";
    };
  }

  function setupPresentation() {
    const page = els.preview;
    const button = $("#present");
    const active = () => document.body.classList.contains("presenting");

    function display(enabled) {
      // Mantén el mismo bloque visible aunque cambie el ancho de la página.
      const top = page.getBoundingClientRect().top;
      const anchor = page.scrollTop > 0 && Array.from(page.children)
        .find(block => block.getBoundingClientRect().bottom > top);
      const offset = anchor && anchor.getBoundingClientRect().top - top;
      document.body.classList.toggle("presenting", enabled);
      if (anchor) {
        const delta = anchor.getBoundingClientRect().top - page.getBoundingClientRect().top - offset;
        page.scrollBy({top: delta, behavior: "instant"});
      }
      (enabled ? page : button).focus({preventScroll:true});
    }

    button.onclick = async () => {
      display(true);
      try {
        await page.requestFullscreen({navigationUI:"hide"});
      } catch {
        // Si el navegador bloquea la pantalla completa, conserva la lectura sin paneles.
      }
    };
    function exit() {
      if (document.fullscreenElement === page) document.exitFullscreen();
      else display(false);
    }
    document.addEventListener("fullscreenchange", () => {
      if (active() && document.fullscreenElement !== page) display(false);
    });
    document.addEventListener("keydown", event => {
      if (!active()) return;
      if (event.key === "Escape") {
        event.stopImmediatePropagation();
        exit();
      }
    }, true);
    page.addEventListener("dblclick", () => { if (active()) exit(); });
  }

  function setupStudio() {
    setupPresentation();
    setupImageSize();
    $("#createForm").onsubmit = createItem;
    $("#cancelCreate").onclick = () => $("#createDialog").close();
    $("#createForm").oninput = () => $("#createName").setCustomValidity("");
    $("#newFolder").onclick = () => newDoc("folder");
    $("#rootFolder").onclick = () => selectFolder("");
    function sidebar(index) {
      $("#documentsTab").classList.toggle("active", !index);
      $("#outlineTab").classList.toggle("active", index);
      els.docTree.hidden = els.searchDocs.hidden = $("#rootFolder").hidden = index;
      $("#outline").hidden = !index;
      renderOutline();
    }
    $("#outlineTab").onclick = () => sidebar(true);
    $("#documentsTab").onclick = () => sidebar(false);
    $("#focusMode").onclick = () => document.body.classList.toggle("focus-mode");
    document.addEventListener("keydown", e => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) document.body.classList.remove("focus-mode");
    });
    const compact = matchMedia("(max-width:900px)");
    const adaptSidebar = () => els.workspace.classList.toggle("sidebar-hidden", compact.matches);
    adaptSidebar();
    compact.addEventListener("change", adaptSidebar);
    els.docTree.addEventListener("click", e => {
      if (compact.matches && e.target.closest(".tree-file")) els.workspace.classList.add("sidebar-hidden");
    });
    const tabs = $$("[data-tools]");
    function showTools(tab) {
      tabs.forEach(b => b.classList.toggle("active", b === tab));
      $$(".tool-group").forEach(group => {
        const category = group.querySelector("#fgColor,#fontSelect,[data-cmd=align-left]") ? "style"
          : group.querySelector("#btnImageUrl") ? "insert" : "format";
        group.hidden = tab.dataset.tools !== category;
      });
    }
    tabs.forEach(tab => tab.onclick = () => showTools(tab));
    showTools(tabs[0]);
  }

  function setupToolbarToggle() {
    var tb = document.getElementById("toolbar");
    var btn = document.getElementById("btnToolbarToggle");
    if (!tb || !btn) return;
    function aplicar(plegada) {
      tb.classList.toggle("collapsed", !!plegada);
      btn.textContent = plegada ? "Herramientas ▸" : "⌃";
      btn.setAttribute("aria-expanded", !plegada);
    }
    var plegada = false;
    try { plegada = localStorage.getItem(LS_TOOLS) === "0"; } catch (e) {}
    aplicar(plegada);
    btn.addEventListener("click", function () {
      var nueva = !tb.classList.contains("collapsed");
      aplicar(nueva);
      try { localStorage.setItem(LS_TOOLS, nueva ? "0" : "1"); } catch (e) {}
    });
  }

  /* ---- Imágenes desde URL -> carpeta imagenes/ ---- */
  function _idb() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open("galitor-fs", 1);
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains("handles")) {
          req.result.createObjectStore("handles");
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }
  function _idbGet(key) {
    return _idb().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction("handles", "readonly");
        var r = tx.objectStore("handles").get(key);
        r.onsuccess = function () { resolve(r.result || null); };
        r.onerror = function () { resolve(null); };
      });
    }).catch(function () { return null; });
  }
  function _idbSet(key, val) {
    return _idb().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction("handles", "readwrite");
        tx.objectStore("handles").put(val, key);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(false); };
      });
    }).catch(function () { return false; });
  }

  var _proyectoCache = null;
  var _migracionHecha = false;
  var _proyectoConcedido = false;   // permiso concedido en esta sesión

  async function _dirTieneApp(dir) {
    try {
      await dir.getFileHandle("index.html", { create: false });
      return true;
    } catch (e) {
      return false;
    }
  }

  async function _copiarImagenesRec(sub, dest, depth) {
    if (depth > 3) return;
    try {
      var imgs = await sub.getDirectoryHandle("imagenes", { create: false });
      for await (var entry of imgs.values()) {
        if (entry.kind !== "file") continue;
        var existe = false;
        try { await dest.getFileHandle(entry.name, { create: false }); existe = true; } catch (e) {}
        if (existe) continue;
        try {
          var f = await entry.getFile();
          var fh = await dest.getFileHandle(entry.name, { create: true });
          var w = await fh.createWritable();
          await w.write(f);
          await w.close();
        } catch (e) {}
      }
    } catch (e) {}
    try {
      for await (var e2 of sub.values()) {
        if (e2.kind !== "directory") continue;
        if (e2.name === "imagenes" || e2.name === ".git" ||
            e2.name === "node_modules" || e2.name === "cache" ||
            e2.name === "dist" || e2.name === "build" || e2.name === ".venv") {
          continue;
        }
        await _copiarImagenesRec(e2, dest, depth + 1);
      }
    } catch (e) {}
  }

  /* Copia imágenes que quedaron en subcarpetas (DOCUMENTOS/x/imagenes) a
     imagenes/ en la raíz del editor, que es donde el Markdown las espera. */
  async function _migrarImagenes(proj) {
    try {
      var dest = await proj.getDirectoryHandle("imagenes", { create: true });
      await _copiarImagenesRec(proj, dest, 0);
    } catch (e) {}
  }

  var _permisoPromesa = null;

  async function ensureProjectDir(forzar) {
    if (!window.showDirectoryPicker) return null;

    // Si ya se concedió en esta sesión, usar directamente (sin preguntas).
    if (_proyectoCache && _proyectoConcedido) return _proyectoCache;

    if (!forzar) {
      // Serializar: varias operaciones a la vez comparten UNA sola petición.
      if (_permisoPromesa) return _permisoPromesa;
      _permisoPromesa = (async function () {
        var guardado = _proyectoCache || await _idbGet("proyecto");
        if (!guardado || !guardado.queryPermission) return null;
        var perm = "prompt";
        try { perm = await guardado.queryPermission({ mode: "readwrite" }); } catch (e) {}
        if (perm !== "granted") {
          try { perm = await guardado.requestPermission({ mode: "readwrite" }); } catch (e) {}
        }
        if (perm !== "granted") return null;
        // Si la carpeta recordada NO es la del editor, se descarta para no
        // volver a pedir permiso por ella en cada operación.
        if (!(await _dirTieneApp(guardado))) {
          try { await _idbSet("proyecto", null); } catch (e) {}
          try { await _idbSet("imagenes", null); } catch (e) {}
          _proyectoCache = null;
          return null;
        }
        _proyectoCache = guardado;
        _proyectoConcedido = true;
        _discoDeclinado = false;
        if (!_migracionHecha) { _migracionHecha = true; _migrarImagenes(guardado); }
        return guardado;
      })();
      try {
        return await _permisoPromesa;
      } finally {
        _permisoPromesa = null;
      }
    }

    // "Conectar carpeta" (gesto explícito del usuario).
    try {
      var dir = await window.showDirectoryPicker({ mode: "readwrite" });
      if (!(await _dirTieneApp(dir))) {
        showToast("Elige la carpeta del editor (la que contiene index.html)", "warn");
        return null;
      }
      await _idbSet("proyecto", dir);
      _proyectoCache = dir;
      _proyectoConcedido = true;
      _discoDeclinado = false;
      if (!_migracionHecha) { _migracionHecha = true; _migrarImagenes(dir); }
      return dir;
    } catch (e) {
      return null;
    }
  }

  async function ensureImagesDir(forzar) {
    var proj = await ensureProjectDir(forzar);
    if (!proj) return null;
    try {
      return await proj.getDirectoryHandle("imagenes", { create: true });
    } catch (e) {
      return null;
    }
  }

  async function _descargarBlob(url) {
    try {
      var r = await fetch(url, { mode: "cors", cache: "no-store" });
      if (r.ok) return await r.blob();
    } catch (e) {}
    try {
      var limpia = url.replace(/^https?:\/\//i, "");
      var proxy = "https://images.weserv.nl/?url=" + encodeURIComponent(limpia);
      var r2 = await fetch(proxy, { cache: "no-store" });
      if (r2.ok) return await r2.blob();
    } catch (e) {}
    return null;
  }

  function _extDeTipo(tipo, url) {
    tipo = String(tipo || "").toLowerCase();
    if (/jpeg|jpg/.test(tipo)) return ".jpg";
    if (/webp/.test(tipo)) return ".webp";
    if (/gif/.test(tipo)) return ".gif";
    if (/svg/.test(tipo)) return ".svg";
    if (/png/.test(tipo)) return ".png";
    if (/bmp/.test(tipo)) return ".bmp";
    if (url) {
      var m = /\.(png|jpe?g|webp|gif|svg|bmp)(?:[?#]|$)/i.exec(String(url));
      if (m) return "." + m[1].toLowerCase().replace("jpeg", "jpg");
    }
    return ".png";
  }

  function _nombreDeArchivo(base, blob, url) {
    var nombre = slugName(String(base || "imagen").replace(/\.[a-z0-9]+$/i, "")) || "imagen";
    return nombre + "-" + Date.now().toString(36) + _extDeTipo(blob && blob.type, url);
  }

  function _nombreImagen(url, blob) {
    var base = "imagen";
    try {
      var u = new URL(url, location.href);
      base = decodeURIComponent(u.pathname.split("/").pop() || "imagen");
    } catch (e) {}
    return _nombreDeArchivo(base, blob, url);
  }

  function _blobADataURL(blob) {
    return new Promise(function (resolve) {
      try {
        var r = new FileReader();
        r.onload = function () { resolve(String(r.result || "")); };
        r.onerror = function () { resolve(""); };
        r.readAsDataURL(blob);
      } catch (e) { resolve(""); }
    });
  }

  function _esUrlImagen(t) {
    if (!t || !/^https?:\/\/\S+$/i.test(t)) return false;
    if (/\.(png|jpe?g|gif|webp|bmp|svg)(\?[^\s]*)?(#.*)?$/i.test(t)) return true;
    return /(th\.bing\.com|googleusercontent|imgur\.com|i\.redd\.it|pinimg\.com|unsplash\.com|staticflickr|images?\.|\/image\/)/i.test(t);
  }

  async function _guardarImagenDesdeUrl(url) {
    if (MODO_SERVIDOR) {
      try {
        var d = await apiPost("api/image", { url: url });
        if (d && d.ok && d.path) {
          return { src: d.path, md: d.path, guardada: true };
        }
      } catch (e) {}
      return { src: url, md: url, guardada: false, motivo: "error" };
    }
    var dir = null;
    try { dir = await ensureImagesDir(false); } catch (e) { dir = null; }
    var blob = await _descargarBlob(url);
    if (!blob) return { src: url, md: url, guardada: false, motivo: "cors" };
    if (!dir) return { src: url, md: url, guardada: false, motivo: "sin_carpeta" };
    try {
      var nombre = _nombreImagen(url, blob);
      var fh = await dir.getFileHandle(nombre, { create: true });
      var w = await fh.createWritable();
      await w.write(blob);
      await w.close();
      return { src: "imagenes/" + nombre, md: "imagenes/" + nombre, guardada: true };
    } catch (e) {
      return { src: url, md: url, guardada: false, motivo: "error" };
    }
  }

  function _insertarImagenEnEditor(src, mdRuta, alt) {
    alt = alt || "imagen";
    if (MODO_SERVIDOR && Config.documentos === "DOCUMENTOS" && mdRuta.startsWith("imagenes/")) {
      // La imagen también debe abrirse fuera de Galitor desde un .md anidado.
      src = mdRuta = "../".repeat(state.current.split("/").length - 1) + mdRuta;
    }
    if (editMode === "visual" && els.visualEditor) {
      els.visualEditor.focus();
      try {
        document.execCommand("insertHTML", false,
          '<img src="' + String(src).replace(/"/g, "&quot;") + '" alt="' +
          String(alt).replace(/"/g, "&quot;") + '">');
      } catch (e) {}
      syncVisualToMarkdown();
    } else if (els.editor) {
      const image = document.createElement("img");
      image.setAttribute("src", mdRuta);
      image.alt = alt;
      var md = imageMarkup(image);
      var pos = els.editor.selectionStart;
      els.editor.setRangeText(md, pos, els.editor.selectionEnd, "end");
      els.editor.focus();
      onEditorInput();
    }
  }

  async function _insertarImagenPorUrlRapida(url) {
    if (!state.current || !state.docs[state.current]) {
      showToast("Abre o crea un documento primero.", "warn");
      return;
    }
    showToast("Descargando imagen…");
    var res = await _guardarImagenDesdeUrl(url);
    _insertarImagenEnEditor(res.src, res.md, "imagen");
    if (res.guardada) showToast("Imagen descargada en imagenes/");
    else showToast("Imagen insertada por enlace (no se pudo descargar)", "warn");
  }

  async function procesarImagenPegada(file) {
    if (!file) return;
    if (!state.current || !state.docs[state.current]) {
      showToast("Abre o crea un documento primero.", "warn");
      return;
    }
    showToast("Guardando imagen…");

    if (MODO_SERVIDOR) {
      var dataUrlSrv = await _blobADataURL(file);
      try {
        var d = await apiPost("api/image/upload", {
          nombre: file.name || "pegada", data: dataUrlSrv
        });
        if (d && d.ok && d.path) {
          _insertarImagenEnEditor(d.path, d.path, "imagen");
          showToast("Imagen guardada en imagenes/");
          return;
        }
      } catch (e) {}
      if (dataUrlSrv) {
        _insertarImagenEnEditor(dataUrlSrv, dataUrlSrv, "imagen");
        showToast("Imagen incrustada en el .md", "warn");
      } else {
        showToast("No se pudo procesar la imagen", "error");
      }
      return;
    }

    var dir = null;
    try { dir = await ensureImagesDir(false); } catch (e) { dir = null; }
    if (dir) {
      try {
        var nombre = _nombreDeArchivo(file.name || "pegada", file, "");
        var fh = await dir.getFileHandle(nombre, { create: true });
        var w = await fh.createWritable();
        await w.write(file);
        await w.close();
        _insertarImagenEnEditor("imagenes/" + nombre, "imagenes/" + nombre, "imagen");
        showToast("Imagen guardada en imagenes/");
        return;
      } catch (e) {}
    }
    var dataUrl = await _blobADataURL(file);
    if (dataUrl) {
      _insertarImagenEnEditor(dataUrl, dataUrl, "imagen");
      showToast("Imagen incrustada en el .md (conecta la carpeta para guardarla en imagenes/)", "warn");
    } else {
      showToast("No se pudo procesar la imagen", "error");
    }
  }

  var _discoDeclinado = false;
  async function _guardarEnDisco() {
    if (!state.current || !state.docs[state.current]) return "";
    var doc = state.docs[state.current];
    var base = _normRuta(Config.documentos);
    var rel = (base ? base + "/" : "") +
      String(doc.path || "documento.md").replace(/^\/+/, "");
    var contenido = els.editor ? els.editor.value : doc.content;

    if (MODO_SERVIDOR) {
      try {
        var d = await apiPost("api/write", { path: doc.path, content: contenido });
        if (!d || !d.ok) return "";
        var real = String(d.path || "").replace(/\\/g, "/");
        if (real && real !== doc.path && state.current === doc.path) {
          _rekeyDoc(state.current, real);
          doc.path = real;
          doc.folder = folderOf(real);
          saveLibrary();
          renderTree(els.searchDocs ? els.searchDocs.value : "");
          if (els.docPath) els.docPath.textContent = real;
        }
        return real || rel;
      } catch (e) {
        return "";
      }
    }

    var proj = await ensureProjectDir(false);
    if (!proj) return "";
    try {
      var partes = rel.split("/").filter(Boolean);
      var archivo = partes.pop() || "documento.md";
      if (!/\.(md|markdown|txt)$/i.test(archivo)) archivo += ".md";
      var dir = proj;
      for (var i = 0; i < partes.length; i++) {
        dir = await dir.getDirectoryHandle(partes[i], { create: true });
      }
      /* Reutiliza el nombre real que ya existe en disco aunque difiera en
         acentos; así se sobrescribe el archivo en vez de crear otro. */
      archivo = await _nombreEnCarpeta(dir, archivo);
      var fh = await dir.getFileHandle(archivo, { create: true });
      var w = await fh.createWritable();
      await w.write(contenido);
      await w.close();
      var relDocs = String(doc.path || "documento.md").split("/").filter(Boolean);
      relDocs.pop();
      relDocs.push(archivo);
      relDocs = relDocs.join("/");
      if (relDocs !== doc.path) {
        _rekeyDoc(state.current, relDocs);
        doc.path = relDocs;
        doc.folder = folderOf(relDocs);
        saveLibrary();
        renderTree(els.searchDocs ? els.searchDocs.value : "");
        if (els.docPath) els.docPath.textContent = relDocs;
      }
      return (base ? base + "/" : "") + relDocs;
    } catch (e) {
      return "";
    }
  }

  async function _nombreEnCarpeta(dir, nombre) {
    var objetivo = _claveRuta(nombre);
    try {
      for await (var e of dir.values()) {
        if (e.kind === "file" && _claveRuta(e.name) === objetivo) return e.name;
      }
    } catch (err) {}
    return nombre;
  }

  function _setImgStatus(txt, cls) {
    var s = els.imgStatus;
    if (!s) return;
    s.textContent = txt || "";
    s.className = "modal-status" + (cls ? " " + cls : "");
  }

  function abrirModalImagen() {
    if (!els.imgModal) return;
    if (els.imgUrl) els.imgUrl.value = "";
    if (els.imgAlt) els.imgAlt.value = "";
    _setImgStatus("");
    els.imgModal.classList.add("open");
    els.imgModal.setAttribute("aria-hidden", "false");
    setTimeout(function () { if (els.imgUrl) els.imgUrl.focus(); }, 40);
  }
  function cerrarModalImagen() {
    if (!els.imgModal) return;
    els.imgModal.classList.remove("open");
    els.imgModal.setAttribute("aria-hidden", "true");
  }

  /* ==========================================================
     RUTAS DEL PROYECTO (config.json)
     ========================================================== */
  function _setRutasStatus(txt, cls) {
    var s = els.rutasStatus;
    if (!s) return;
    s.textContent = txt || "";
    s.className = "modal-status" + (cls ? " " + cls : "");
  }

  function abrirModalRutas() {
    if (!els.rutasModal) return;
    aplicarConfig();
    _setRutasStatus("");
    els.rutasModal.classList.add("open");
    els.rutasModal.setAttribute("aria-hidden", "false");
    setTimeout(function () { if (els.rutaDocs) els.rutaDocs.focus(); }, 40);
  }
  function cerrarModalRutas() {
    if (!els.rutasModal) return;
    els.rutasModal.classList.remove("open");
    els.rutasModal.setAttribute("aria-hidden", "true");
  }

  async function conectarCarpetaProyecto() {
    if (MODO_SERVIDOR) {
      _setRutasStatus("Ya tienes acceso mediante el lanzador (servidor local): no hace falta conectar carpeta ni dar permisos.", "ok");
      return;
    }
    _setRutasStatus("Elige la carpeta que contiene index.html…");
    var d = await ensureProjectDir(true);
    if (!d) {
      _setRutasStatus("No se conectó la carpeta (debe contener index.html).", "error");
      return;
    }
    await leerConfigDisco(d);
    aplicarConfig();
    _setRutasStatus("Carpeta conectada. Documentos e imágenes listos.", "ok");
  }

  async function cargarDocsDesdeCarpeta(reemplazar) {
    const foundFolders = new Set();
    var recogidos = [];
    if (MODO_SERVIDOR) {
      try {
        var r = await fetch("api/list", { cache: "no-store" });
        var d = r.ok ? await r.json() : null;
        if (!d?.ok) throw Error("No se pudo leer la biblioteca");
        (d.folders || []).forEach(path => foundFolders.add(path));
        recogidos = d.docs;
      } catch (e) {
        return { ok: false, motivo: e.message };
      }
    } else {
      var proj = await ensureProjectDir(false);
      if (!proj) return { ok: false, motivo: "sin_carpeta" };
      try {
        var dir = proj;
        var partes = _normRuta(Config.documentos).split("/").filter(Boolean);
        for (var i = 0; i < partes.length; i++) {
          dir = await dir.getDirectoryHandle(partes[i], { create: false });
        }
        async function rec(handle, prefix, depth) {
          if (prefix) foundFolders.add(prefix);
          if (depth > 32) return;
          for await (var e of handle.values()) {
            if (e.kind === "file" && /\.(md|markdown|txt)$/i.test(e.name)) {
              try {
                var f = await e.getFile();
                var txt = await f.text();
                recogidos.push({
                  path: (prefix ? prefix + "/" : "") + e.name,
                  content: txt
                });
              } catch (err) {}
            } else if (e.kind === "directory" && e.name !== "imagenes" &&
                       e.name !== ".git" && e.name !== "node_modules") {
              await rec(e, (prefix ? prefix + "/" : "") + e.name, depth + 1);
            }
          }
        }
        await rec(dir, "", 0);
      } catch (e) {
        return { ok: false, motivo: e.message };
      }
    }

    folders = foundFolders;
    flushVisual();
    if (reemplazar) {
      state.docs = {};
      state.current = null;
    }

    /* Un mismo archivo puede existir en disco con y sin acentos (por ejemplo
       "transmision" y "transmisión"). Nos quedamos con una sola variante,
       prefiriendo la que no lleva acentos, para no mostrar/duplicar dos. */
    var porClave = {};
    recogidos.forEach(function (item) {
      var clave = _claveRuta(item.path);
      var previo = porClave[clave];
      if (!previo || _acentos(item.path) < _acentos(previo.path)) {
        porClave[clave] = item;
      }
    });
    recogidos = Object.keys(porClave).map(function (k) { return porClave[k]; });

    const drafts = new Set(Object.keys(state.docs).filter(k => state.docs[k].draft).map(_claveRuta));
    var added = 0;
    recogidos.forEach(function (item) {
      var clave = _claveRuta(item.path);
      if (drafts.has(clave)) return;
      Object.keys(state.docs).forEach(function (k) {
        if (k !== item.path && _claveRuta(k) === clave) {
          if (state.current === k) state.current = item.path;
          delete state.docs[k];
        }
      });
      var nuevo = !state.docs[item.path];
      addDoc(item.path, item.content);
      if (nuevo) added++;
    });
    saveLibrary();
    renderTree(els.searchDocs ? els.searchDocs.value : "");
    if (!state.current && Object.keys(state.docs).length) {
      openDoc(Object.keys(state.docs)[0]);
    } else if (state.current && state.docs[state.current] && !state.dirty) {
      openDoc(state.current);
    } else if (state.current && els.docPath) {
      els.docPath.textContent = state.current;
    }
    return { ok: true, added: added, total: recogidos.length };
  }

  async function guardarRutas() {
    var docs = els.rutaDocs ? els.rutaDocs.value.trim() : "";
    Config.documentos = _normRuta(docs) || "DOCUMENTOS";
    Config.proyecto = ".";
    Config.imagenes = "imagenes";
    aplicarConfig();
    guardarConfigLocal();
    if (MODO_SERVIDOR) {
      try {
        var d = await apiPost("api/config", Config);
        var ok = !!(d && d.ok);
        _setRutasStatus(ok ? "Rutas guardadas (servidor local)." :
                            "No se pudieron guardar las rutas.", ok ? "ok" : "error");
      } catch (e) {
        _setRutasStatus("No se pudo contactar el servidor local.", "error");
      }
      showToast("Rutas guardadas");
      return;
    }
    var proj = await ensureProjectDir(false);
    var enDisco = proj ? await escribirConfigDisco(proj) : false;
    _setRutasStatus(enDisco
      ? "Rutas guardadas en config.json y en el navegador."
      : "Rutas guardadas en el navegador (conecta la carpeta para guardarlas en config.json).",
      enDisco ? "ok" : "");
    showToast("Rutas guardadas");
  }

  async function insertarImagenUrl() {
    var url = (els.imgUrl ? els.imgUrl.value : "").trim();
    var alt = (els.imgAlt ? els.imgAlt.value : "").trim() || "imagen";
    var descargar = els.imgDownload ? els.imgDownload.checked : true;
    if (!url) { _setImgStatus("Pega un enlace de imagen.", "error"); return; }
    if (!state.current || !state.docs[state.current]) {
      _setImgStatus("Abre o crea un documento primero.", "error"); return;
    }
    var res = { src: url, md: url, guardada: false };
    if (descargar) {
      _setImgStatus("Descargando imagen…");
      res = await _guardarImagenDesdeUrl(url);
      if (res.guardada) {
        _setImgStatus("Guardada en " + res.md, "ok");
      } else if (res.motivo === "cors") {
        _setImgStatus("No se pudo descargar (CORS). Se insertará el enlace externo.", "");
      } else {
        _setImgStatus("Sin carpeta autorizada: se insertó el enlace externo. Usa «📁 Carpeta del proyecto» para autorizarla.", "");
      }
    }
    _insertarImagenEnEditor(res.src, res.md, alt);
    showToast("Imagen insertada");
    cerrarModalImagen();
  }

  /* ==========================================================
     EDITOR VISUAL (WYSIWYG) <-> MARKDOWN
     ========================================================== */
  var LS_EDITMODE = "galitor:editmode:v1";
  var editMode = "md";
  var vistaAntesVisual = "split";

  function htmlToMarkdown(html) {
    var cont = document.createElement("div");
    cont.innerHTML = html || "";

    function inline(node) {
      var s = "";
      var hijos = node.childNodes || [];
      for (var i = 0; i < hijos.length; i++) {
        var n = hijos[i];
        if (n.nodeType === 3) {
          s += String(n.nodeValue || "").replace(/\u00a0/g, " ");
          continue;
        }
        if (n.nodeType !== 1) continue;
        if (n.getAttribute && n.hasAttribute("data-latex")) {
          var texInline = n.getAttribute("data-latex");
          s += (n.getAttribute("data-math-display") === "1" ? "$$" : "$") +
            texInline +
            (n.getAttribute("data-math-display") === "1" ? "$$" : "$");
          continue;
        }
        var tag = n.tagName.toLowerCase();
        var inner = inline(n);
        if (tag === "strong" || tag === "b") s += "**" + inner + "**";
        else if (tag === "em" || tag === "i") s += "*" + inner + "*";
        else if (tag === "del" || tag === "s" || tag === "strike") s += "~~" + inner + "~~";
        else if (tag === "code") s += "`" + inner + "`";
        else if (tag === "a") s += "[" + inner + "](" + (n.getAttribute("href") || "") + ")";
        else if (tag === "img") s += imageMarkup(n);
        else if (tag === "br") s += "\n";
        else if (tag === "span") {
          var st = n.getAttribute("style");
          s += st ? '<span style="' + st + '">' + inner + "</span>" : inner;
        } else s += inner;
      }
      return s;
    }

    function tableToMd(tbl) {
      var filas = [];
      var aligns = [];
      var maxCols = 0;
      var trs = tbl.querySelectorAll("tr");
      for (var r = 0; r < trs.length; r++) {
        var celdas = [];
        var cs = trs[r].querySelectorAll("th,td");
        for (var c = 0; c < cs.length; c++) {
          var celda = inline(cs[c]).trim()
            .replace(/\|/g, "\\|")
            .replace(/\n+/g, "<br>");
          celdas.push(celda);
          if (r === 0) {
            var al = "";
            try { al = (cs[c].style && cs[c].style.textAlign) || ""; }
            catch (e) { al = ""; }
            if (al === "center") aligns.push(":---:");
            else if (al === "right") aligns.push("---:");
            else aligns.push("---");
          }
        }
        maxCols = Math.max(maxCols, celdas.length);
        filas.push(celdas);
      }
      if (!filas.length) return "";
      var lines = [];
      for (var f = 0; f < filas.length; f++) {
        var fila = filas[f].slice();
        while (fila.length < maxCols) fila.push("");
        lines.push("| " + fila.join(" | ") + " |");
        if (f === 0) {
          var sep = [];
          for (var k = 0; k < maxCols; k++) sep.push(aligns[k] || "---");
          lines.push("| " + sep.join(" | ") + " |");
        }
      }
      return lines.join("\n");
    }

    function block(node) {
      var partes = [];
      var hijos = node.childNodes || [];
      for (var i = 0; i < hijos.length; i++) {
        var n = hijos[i];
        if (n.nodeType === 3) {
          var t = String(n.nodeValue || "").replace(/\u00a0/g, " ").trim();
          if (t) partes.push(t);
          continue;
        }
        if (n.nodeType !== 1) continue;
        if (n.getAttribute && n.hasAttribute("data-latex")) {
          var texBlock = n.getAttribute("data-latex");
          if (n.getAttribute("data-math-display") === "1") {
            partes.push("$$" + texBlock + "$$");
          } else {
            partes.push("$" + texBlock + "$");
          }
          continue;
        }
        var tag = n.tagName.toLowerCase();
        if (/^h[1-6]$/.test(tag)) {
          partes.push("#".repeat(+tag.charAt(1)) + " " + inline(n).trim());
        } else if (tag === "p") {
          // Un <p> normal es texto en línea; si el navegador metió dentro
          // bloques (tabla/código/lista), hay que recorrerlos como bloques.
          if (n.querySelector("table, pre, ul, ol, blockquote, div, h1, h2, h3, h4, h5, h6, hr")) {
            var subp = block(n);
            if (subp) partes.push(subp);
          } else {
            var tp = inline(n).trim();
            if (tp) partes.push(tp);
          }
        } else if (tag === "div") {
          // Las tablas de la vista previa viven dentro de
          // <div class="table-wrap">. Si se usa inline() aquí, se pierden
          // los pipes y las filas de la tabla. Recorremos el div como bloque.
          if (n.classList.contains("table-wrap") ||
              n.querySelector("table, pre, ul, ol, blockquote, p, div, h1, h2, h3, h4, h5, h6, hr")) {
            var subd = block(n);
            if (subd) partes.push(subd);
          } else {
            var td = inline(n).trim();
            if (td) partes.push(td);
          }
        } else if (tag === "blockquote") {
          var tb = block(n);
          var bl = [];
          tb.split("\n").forEach(function (l) { bl.push("> " + l); });
          partes.push(bl.join("\n"));
        } else if (tag === "pre") {
          var code = n.textContent.replace(/\n+$/, "");
          partes.push("```\n" + code + "\n```");
        } else if (tag === "ul" || tag === "ol") {
          var idx = 1;
          var listLines = [];
          var lis = [];
          for (var ci = 0; ci < (n.children || []).length; ci++) {
            if (String(n.children[ci].tagName || "").toLowerCase() === "li") {
              lis.push(n.children[ci]);
            }
          }
          for (var li = 0; li < lis.length; li++) {
            var tt = inline(lis[li]).trim();
            const task = lis[li].querySelector("input[type=checkbox]");
            if (task) tt = (task.checked ? "[x] " : "[ ] ") + tt;
            listLines.push((tag === "ol" ? (idx++) + ". " : "- ") + tt);
          }
          if (listLines.length) partes.push(listLines.join("\n"));
        } else if (tag === "img") {
          partes.push(imageMarkup(n));
        } else if (tag === "hr") {
          partes.push("---");
        } else if (tag === "table") {
          partes.push(tableToMd(n));
        } else if (tag === "br") {
          /* ignorar */
        } else {
          var tx = inline(n).trim();
          if (tx) partes.push(tx);
        }
      }
      return partes.join("\n\n");
    }

    var md = block(cont).replace(/\n{3,}/g, "\n\n").trim();
    return md ? md + "\n" : "";
  }

  function syncVisualToMarkdown() {
    if (!els.visualEditor || !els.editor) return;
    var md = htmlToMarkdown(els.visualEditor.innerHTML);
    // Seguro anti-pérdida: si hay tablas en la vista visual, el Markdown
    // resultante debe tener al menos una fila separadora por tabla.
    var tablasDom = els.visualEditor.querySelectorAll("table").length;
    var separadores = (md.match(
      /^\s*\|?\s*:?-{3,}\s*\|\s*:?-{3,}/gm) || []).length;
    if (tablasDom && separadores < tablasDom) {
      console.error("[editor] conversión visual perdió tablas", {
        tablasDom: tablasDom, separadores: separadores
      });
      setStatus("No se guardó: la conversión perdió tablas.");
      if (typeof showToast === "function") {
        showToast("No se guardó para no perder las tablas. Corrige el modo Visual e inténtalo de nuevo.", "error");
      }
      return els.editor.value;
    }
    els.editor.value = md;
    if (state.current && state.docs[state.current]) {
      state.docs[state.current].content = md;
      state.docs[state.current].draft = state.dirty = true;
    }
    updateWordCount();
    updatePreview();
    return md;
  }

  function syncMarkdownToVisual() {
    if (!els.visualEditor || !els.editor) return;
    els.visualEditor.innerHTML = renderMarkdown(els.editor.value || "");
  }

  /* Convierte en fórmulas las expresiones LaTeX que el usuario escriba o
     pegue como texto plano dentro del editor visual. */
  function renderRawMathInVisual() {
    var ed = els.visualEditor;
    if (!ed || !document.createTreeWalker || !document.createDocumentFragment) return false;
    var sel = window.getSelection ? window.getSelection() : null;
    var rango = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    var walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        var p = n.parentNode;
        while (p && p !== ed) {
          if (p.nodeType === 1) {
            var tag = p.tagName.toLowerCase();
            if (tag === "pre" || tag === "code" ||
                (p.classList && p.classList.contains("math-node")) ||
                p.getAttribute("contenteditable") === "false") {
              return NodeFilter.FILTER_REJECT;
            }
          }
          p = p.parentNode;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var textos = [];
    while (walker.nextNode()) textos.push(walker.currentNode);
    var cambio = false;
    for (var i = 0; i < textos.length; i++) {
      var n = textos[i];
      var texto = n.nodeValue || "";
      if (!/\$/.test(texto)) continue;
      var tiene = /\$\$[\s\S]+?\$\$/.test(texto) ||
        /(^|[^\\$])\$[^\s$](?:[^$\n]*?[^\s$])?\$(?!\d)/.test(texto);
      if (!tiene) continue;
      var cont = document.createElement("div");
      cont.innerHTML = textWithMathHTML(texto);
      var padre = n.parentNode;
      var siguiente = n.nextSibling;
      var eraCaret = rango && rango.startContainer === n;
      var frag = document.createDocumentFragment();
      while (cont.firstChild) frag.appendChild(cont.firstChild);
      padre.replaceChild(frag, n);
      if (eraCaret && sel) {
        var r = document.createRange();
        if (siguiente && siguiente.parentNode === padre) {
          r.setStartBefore(siguiente);
        } else {
          r.selectNodeContents(padre);
          r.collapse(false);
        }
        sel.removeAllRanges();
        sel.addRange(r);
      }
      cambio = true;
    }
    return cambio;
  }

  function setEditMode(mode, inicial) {
    mode = (mode === "visual") ? "visual" : "md";
    if (!inicial && mode === editMode) return;
    var ws = els.workspace;
    $("#imageSize").hidden = true;
    if (mode === "visual") {
      if (inicial) {
        if (ws && ws.classList.contains("view-preview")) vistaAntesVisual = "preview";
        else if (ws && ws.classList.contains("view-editor")) vistaAntesVisual = "editor";
        else vistaAntesVisual = "split";
      } else {
        if (ws && ws.classList.contains("view-preview")) vistaAntesVisual = "preview";
        else if (ws && ws.classList.contains("view-editor")) vistaAntesVisual = "editor";
        else vistaAntesVisual = "split";
      }
      syncMarkdownToVisual();
      if (els.editor) els.editor.style.display = "none";
      if (els.visualEditor) els.visualEditor.style.display = "block";
      applyView("editor", false);
    } else {
      if (editMode === "visual" && !inicial) flushVisual();
      if (els.visualEditor) els.visualEditor.style.display = "none";
      if (els.editor) els.editor.style.display = "";
      if (!inicial) applyView(vistaAntesVisual || "split");
    }
    editMode = mode;
    $$(".edit-mode-switch [data-mode]").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-mode") === mode);
    });
    try { localStorage.setItem(LS_EDITMODE, mode); } catch (e) {}
    if (mode === "visual" && els.visualEditor) {
      setTimeout(function () { els.visualEditor.focus(); }, 30);
    }
  }

  function _wrapVisual(open, close, placeholder) {
    var sel = "";
    try { sel = String(window.getSelection().toString() || ""); } catch (e) {}
    if (!sel) sel = placeholder || "texto";
    try { document.execCommand("insertHTML", false, open + sel + close); } catch (e) {}
  }

  function _applyVisualStyle(prop, value) {
    var ed = els.visualEditor;
    if (!ed) return;
    ed.focus();
    var sel = "";
    try { sel = String(window.getSelection().toString() || ""); } catch (e) {}
    if (!sel) sel = "texto";
    try {
      document.execCommand("insertHTML", false,
        '<span style="' + prop + ":" + value + '">' + sel + "</span>");
    } catch (e) {}
    syncVisualToMarkdown();
  }

  function runVisualCommand(cmd) {
    var ed = els.visualEditor;
    if (!ed) return;
    ed.focus();
    try { document.execCommand("styleWithCSS", false, true); } catch (e) {}
    switch (cmd) {
      case "bold": document.execCommand("bold"); break;
      case "italic": document.execCommand("italic"); break;
      case "strike": document.execCommand("strikeThrough"); break;
      case "code": _wrapVisual("<code>", "</code>", "código"); break;
      case "ul": document.execCommand("insertUnorderedList"); break;
      case "ol": document.execCommand("insertOrderedList"); break;
      case "task": _wrapVisual("☐ ", "", "tarea"); break;
      case "quote": document.execCommand("formatBlock", false, "<blockquote>"); break;
      case "align-left": document.execCommand("justifyLeft"); break;
      case "align-center": document.execCommand("justifyCenter"); break;
      case "align-right": document.execCommand("justifyRight"); break;
      case "align-justify": document.execCommand("justifyFull"); break;
      case "link": {
        var u = window.prompt("URL del enlace:", "https://");
        if (u) document.execCommand("createLink", false, u);
        break;
      }
      case "image": abrirModalImagen(); return;
      case "codeblock": document.execCommand("formatBlock", false, "<pre>"); break;
      case "hr": document.execCommand("insertHorizontalRule"); break;
      case "table":
        document.execCommand("insertHTML", false,
          "<table><thead><tr><th>Columna 1</th><th>Columna 2</th><th>Columna 3</th></tr></thead>" +
          "<tbody><tr><td>a</td><td>b</td><td>c</td></tr>" +
          "<tr><td>d</td><td>e</td><td>f</td></tr></tbody></table><p><br></p>");
        break;
      default: break;
    }
    syncVisualToMarkdown();
  }

  function seedDemo() {
    addDoc("bienvenida.md",
      "# Bienvenido a Galitor\n\n" +
      "Editor **Markdown** con árbol de carpetas, vista previa en vivo y temas.\n\n" +
      "## Primeros pasos\n\n" +
      "1. Escribe en el panel izquierdo.\n" +
      "2. Pulsa **Guardar** o `Ctrl + S`.\n" +
      "3. Abre una carpeta real con **📂 Abrir carpeta**.\n\n" +
      "> Los documentos se guardan en el navegador y puedes exportarlos a `.md`, `.html` o `.txt`.\n\n" +
      "| Función | Atajo |\n| --- | --- |\n| Negrita | Ctrl + B |\n| Cursiva | Ctrl + I |\n| Enlace | Ctrl + K |\n| Guardar | Ctrl + S |\n");
  }

  /* Redimensionar paneles con divisores arrastrables (sidebar / editor /
     vista previa). Doble clic en un divisor lo restablece. */
  function setupSplitters() {
    var ws = els.workspace || document.getElementById("workspace");
    var panes = document.querySelector(".panes");
    var spSide = document.getElementById("splitSidebar");
    var spEdit = document.getElementById("splitEditor");
    var LS_SIDE = "galitor:sidebar-w";
    var LS_EDIT = "galitor:editor-w";

    function clamp(v, lo, hi) { return Math.max(lo, Math.min(v, hi)); }

    function setSidebar(px) {
      if (!ws || isNaN(px)) return;
      var max = Math.max(220, ws.clientWidth - 360);
      ws.style.setProperty("--sidebar-w", Math.round(clamp(px, 170, max)) + "px");
    }
    function setEditor(px) {
      if (!panes || isNaN(px)) return;
      var max = Math.max(240, panes.clientWidth - 220);
      panes.style.setProperty("--editor-w", Math.round(clamp(px, 200, max)) + "px");
    }

    function drag(handle, onMove, onSave, onReset) {
      if (!handle) return;
      handle.addEventListener("mousedown", function (e) {
        if (e.button !== 0) return;
        e.preventDefault();
        handle.classList.add("active");
        document.body.classList.add("resizing");
        function move(ev) { onMove(ev); }
        function up() {
          handle.classList.remove("active");
          document.body.classList.remove("resizing");
          document.removeEventListener("mousemove", move);
          document.removeEventListener("mouseup", up);
          try { onSave(); } catch (err) {}
        }
        document.addEventListener("mousemove", move);
        document.addEventListener("mouseup", up);
      });
      handle.addEventListener("dblclick", function (e) {
        e.preventDefault();
        try { onReset(); } catch (err) {}
      });
    }

    drag(spSide,
      function (ev) {
        setSidebar(ev.clientX - ws.getBoundingClientRect().left);
      },
      function () {
        var v = parseFloat(ws.style.getPropertyValue("--sidebar-w"));
        if (!isNaN(v)) { try { localStorage.setItem(LS_SIDE, String(v)); } catch (e) {} }
      },
      function () {
        try { localStorage.removeItem(LS_SIDE); } catch (e) {}
        ws.style.removeProperty("--sidebar-w");
      });

    drag(spEdit,
      function (ev) {
        setEditor(ev.clientX - panes.getBoundingClientRect().left);
      },
      function () {
        var v = parseFloat(panes.style.getPropertyValue("--editor-w"));
        if (!isNaN(v)) { try { localStorage.setItem(LS_EDIT, String(v)); } catch (e) {} }
      },
      function () {
        try { localStorage.removeItem(LS_EDIT); } catch (e) {}
        panes.style.removeProperty("--editor-w");
      });

    /* Restaurar tamaños guardados */
    try {
      var sw = parseFloat(localStorage.getItem(LS_SIDE) || "");
      if (!isNaN(sw)) setSidebar(sw);
      var ew = parseFloat(localStorage.getItem(LS_EDIT) || "");
      if (!isNaN(ew)) setEditor(ew);
    } catch (e) {}

    /* Reajustar al cambiar el tamaño de la ventana */
    window.addEventListener("resize", function () {
      try {
        var sv = parseFloat(ws.style.getPropertyValue("--sidebar-w"));
        if (!isNaN(sv)) setSidebar(sv);
        var ev = parseFloat(panes.style.getPropertyValue("--editor-w"));
        if (!isNaN(ev)) setEditor(ev);
      } catch (e) {}
    });
  }

  // Aplica el tema antes de pintar la cabecera, incluso con el servidor ocupado.
  try { document.body.dataset.theme = localStorage.getItem(LS_THEME) || "hielo"; } catch {}
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  if (!motion.matches && Element.prototype.animate) document.body.classList.add("opening");

  function animateBrand() {
    if (!document.body.classList.contains("opening")) return;
    const brand = $(".brand"), mark = $(".brand-mark"), word = $(".brand-text");
    const curtain = document.createElement("div");
    curtain.className = "intro-curtain";
    curtain.setAttribute("aria-hidden", "true");
    brand.before(curtain);

    const box = brand.getBoundingClientRect();
    const scale = Math.min(2.45, innerWidth * .78 / box.width);
    const x = (innerWidth - box.width) / 2 - box.left;
    const y = (innerHeight - box.height) / 2 - box.top;
    const center = "translate(" + x + "px," + y + "px) scale(" + scale + ")";
    const shift = (box.width - mark.offsetWidth) / 2;
    const ease = "cubic-bezier(.22,.85,.25,1)";
    const travel = "cubic-bezier(.67,.02,.24,1)";
    const animations = [];
    function play(element, frames) {
      animations.push(element.animate(frames, {duration:1750, fill:"both"}));
    }
    const events = new AbortController();
    function finish() {
      events.abort();
      animations.forEach(animation => animation.cancel());
      curtain.remove();
      document.body.classList.remove("opening");
    }
    play(brand, [
      {transform:center}, {offset:.59, transform:center, easing:travel},
      {transform:"translate(0,0) scale(1)"}
    ]);
    play(mark, [
      {opacity:0, transform:"translateX(" + shift + "px) scale(.55)", easing:ease},
      {offset:.22, opacity:1, transform:"translateX(" + shift + "px) scale(1.08)", easing:ease},
      {offset:.28, transform:"translateX(" + shift + "px)", easing:ease},
      {offset:.54, transform:"translateX(0)"}, {opacity:1, transform:"translateX(0)"}
    ]);
    play(word, [
      {opacity:0, transform:"translateX(-85%)", clipPath:"inset(0 0 0 100%)"},
      {offset:.27, opacity:0, transform:"translateX(-85%)", clipPath:"inset(0 0 0 100%)", easing:ease},
      {offset:.55, opacity:1, transform:"translateX(0)", clipPath:"inset(0)"},
      {opacity:1, transform:"translateX(0)", clipPath:"inset(0)"}
    ]);
    play(curtain, [{opacity:1}, {offset:.6, opacity:1, easing:travel}, {opacity:0}]);
    animations[0].onfinish = finish;
    for (const type of ["pointerdown", "keydown", "resize"]) {
      window.addEventListener(type, finish, {capture:true, signal:events.signal});
    }
    motion.addEventListener("change", finish, {signal:events.signal});
  }

  async function init() {
    // Pestañas que conservan el HTML de una versión previa en el mismo puerto.
    if (!$(".brand-mark img") || !$("#present")) {
      document.body.classList.remove("opening");
      if (location.protocol === "http:" && !location.search.includes("recargar=")) {
        location.replace("index.html?recargar=" + Date.now());
      }
      return;
    }
    animateBrand();
    bind();
    cargarConfigLocal();
    try { await probarServidor(); } catch (e) {}
    setupSplitters();
    setupToolbarToggle();
    setupStudio();

    if (!MODO_SERVIDOR) {
      // Migración silenciosa: traer imágenes de subcarpetas a imagenes/ (raíz).
      try {
        _idbGet("proyecto").then(function (h) {
          if (!h || !h.queryPermission) return;
          h.queryPermission({ mode: "readwrite" }).then(function (p) {
            if (p === "granted" && !_migracionHecha) {
              _migracionHecha = true;
              _migrarImagenes(h);
            }
          }).catch(function () {});
        }).catch(function () {});
      } catch (e) {}
    }

    if (!MODO_SERVIDOR) {
      try { folders = new Set(JSON.parse(localStorage.getItem("galitor.folders") || "[]")); } catch {}
    } else $("#btnImagesFolder").hidden = true;
    var saved = loadLibrary();
    if (saved) {
      Object.keys(saved).forEach(function (k) {
        var d = saved[k];
        if (!d || typeof d !== "object") return;
        state.docs[k] = {
          path: d.path || k,
          title: d.title || baseName(k),
          content: d.content || "",
          folder: d.folder || folderOf(k),
          draft: !!d.draft,
          updated: d.updated || Date.now()
        };
      });
    }
    // Fusiona duplicados guardados con/sin acentos antes de mostrar el árbol.
    dedupeLibrary();
    // Sin documentos incrustados: la biblioteca viene del navegador o de la
    // carpeta configurada (⚙ Rutas). Si no hay nada, se crea la bienvenida.
    if (Object.keys(state.docs).length === 0 && !MODO_SERVIDOR) seedDemo();

    var thema = "hielo", vista = "split";
    try {
      thema = localStorage.getItem(LS_THEME) || "hielo";
      vista = localStorage.getItem(LS_VIEW) || "split";
    } catch (e) {}
    applyTheme(thema);
    applyView(vista);
    var modoEd = "md";
    try { modoEd = localStorage.getItem(LS_EDITMODE) || "md"; } catch (e) {}
    setEditMode(modoEd, true);

    renderTree("");
    var primero = Object.keys(state.docs)[0];
    if (primero) openDoc(primero);
    saveLibrary();

    if (MODO_SERVIDOR) {
      // El lanzador ya da acceso total: cargar documentos sin permisos.
      try {
        var r = await cargarDocsDesdeCarpeta(false);
        if (r.ok && !state.dirty) setStatus(Config.documentos === "DOCUMENTOS" ? "Documentos / Galitor" : Config.documentos);
      } catch (e) {}
    } else {
      // Doble clic (file://): reconectar sola la carpeta recordada (1 permiso
      // como máximo por sesión, sin abrir ⚙ Rutas).
      ensureProjectDir(false).then(function (d) {
        if (d) {
          cargarDocsDesdeCarpeta(false).then(function (r) {
            if (r && r.ok) setStatus("Carpeta reconectada · " + Config.documentos);
          }).catch(function () {});
        }
      }).catch(function () {});
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();