# Galitor

**Galitor** es un editor y visualizador de Markdown para Windows, ligero y portable, con vista previa en vivo, editor visual, organización por carpetas, temas, matemáticas con KaTeX e inserción de imágenes.

Hecho por **Guillermo Galindo López**.

![Galitor - vista principal](docs/screenshots/01-principal.png)

## Características

- **Markdown + vista previa en vivo** en un diseño dividido.
- **Editor visual** para dar formato sin escribir la sintaxis a mano.
- **Árbol de documentos** con carpetas y búsqueda instantánea.
- **Crear, importar, guardar y eliminar** documentos desde la propia aplicación.
- **Guardado automático** en la biblioteca y guardado en disco al usar el servidor local.
- **Exportar** a:
  - Markdown (`.md`)
  - HTML (`.html`)
  - Texto plano (`.txt`)
  - Biblioteca completa (`.json`)
- **Barra de formato** con:
  - Negrita, cursiva, tachado y código en línea
  - Color de texto y resaltado
  - Tipo y tamaño de letra
  - Alineación, listas, listas de tareas, citas, tablas y líneas separadoras
  - Enlaces, bloque de código y fórmulas
- **Matemáticas con KaTeX**:
  - En línea con `$...$`
  - En bloque con `$$...$$`
- **Imágenes**:
  - Insertar por URL
  - Pegar desde el portapapeles
  - Arrastrar y soltar archivos
  - Descargar automáticamente a `imagenes/`
- **Temas visuales**:
  - Azul hielo
  - Naranja / Negro
  - Morado / Negro
  - Verde / Negro
  - Rojo / Negro
  - Claro
  - Frutiger Aero
- **Atajos de teclado**:
  - `Ctrl + B`: negrita
  - `Ctrl + I`: cursiva
  - `Ctrl + K`: enlace
  - `Ctrl + S`: guardar

## Capturas

### Vista principal

![Vista principal de Galitor](docs/screenshots/01-principal.png)

### Tema naranja

![Galitor con tema naranja](docs/screenshots/02-tema-naranja.png)

### Editor visual y tema Frutiger Aero

![Galitor con editor visual](docs/screenshots/03-editor-visual.png)

### Menú de exportación

![Opciones de exportación de Galitor](docs/screenshots/04-exportar.png)

## Instalación en Windows

1. Descarga **`Galitor-Setup-1.0.0.exe`** desde [Releases](https://github.com/GalindG/Galitor/releases/latest).
2. Ejecuta el instalador.
3. Marca o desmarca **“Crear un acceso directo en el escritorio”** según prefieras.
4. Al terminar, Galitor aparecerá en el menú Inicio y en **Aplicaciones instaladas** de Windows.
5. Para desinstalarlo, ve a **Configuración → Aplicaciones → Aplicaciones instaladas → Galitor → Desinstalar**.

El instalador es por usuario, no necesita permisos de administrador y se instala en:

```text
%LOCALAPPDATA%\Programs\Galitor
```

El desinstalador se registra automáticamente en Windows y también aparece en el menú Inicio.

## Dónde se guardan los documentos

Galitor guarda la biblioteca y la configuración del usuario en:

```text
%APPDATA%\Galitor
```

Dentro encontrarás:

```text
%APPDATA%\Galitor\
├── config.json
├── DOCUMENTOS\
│   └── bienvenida.md
└── imagenes\
```

Los `.md` que agregues a `DOCUMENTOS\` aparecerán en el árbol de la izquierda, incluidas sus subcarpetas. Las imágenes se guardan en `imagenes\` para que los documentos sigan funcionando en otro equipo.

## Cómo se usa

1. Abre Galitor desde el menú Inicio o el acceso directo del escritorio.
2. Escribe en el panel izquierdo o cambia a **Visual** para editar con formato.
3. Usa **Nuevo** para crear un documento, **Abrir carpeta** para cargar una carpeta real del disco o **Importar** para añadir archivos.
4. Pulsa **Guardar** o `Ctrl + S` para guardar el documento actual.
5. Usa **Exportar** para descargar el documento en `.md`, `.html` o `.txt`, o toda la biblioteca en `.json`.
6. Cambia el tema desde el selector de temas de la barra superior.
7. Para insertar una imagen, usa **Imagen URL**, pega una imagen desde el portapapeles o arrástrala sobre la ventana.

### Ejecutar desde el código

También puedes ejecutar Galitor desde el código fuente:

```powershell
python editor.py
```

Se abrirá el servidor local en `http://127.0.0.1:8756/` y el navegador predeterminado.

## Estructura del proyecto

```text
Galitor/
├── assets/
│   └── ICONOMD.ico
├── DOCUMENTOS/
│   ├── bienvenida.md
│   └── manifest.json
├── docs/
│   └── screenshots/
├── installer/
│   ├── Galitor.iss
│   └── ICONOMD.ico
├── vendor/
│   └── katex/
├── app.js
├── editor.py
├── index.html
├── styles.css
├── config.json
├── LICENSE
└── README.md
```

## Compilar el ejecutable y el instalador

Requisitos:

- Python 3.12+
- PyInstaller
- Inno Setup 6

Compilar el ejecutable:

```powershell
pyinstaller --noconfirm --clean --onefile --noconsole ^
  --name Galitor --icon assets\ICONOMD.ico ^
  --distpath dist --workpath build\pyinstaller editor.py
```

Compilar el instalador:

```powershell
# Instalación normal de Inno Setup
& "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" installer\Galitor.iss

# Si Inno Setup se instaló solo para tu usuario
& "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe" installer\Galitor.iss
```

El resultado queda en:

```text
dist\Galitor-Setup-1.0.0.exe
```

## Notas

- Galitor funciona sin conexión para editar y previsualizar. La descarga de imágenes desde URL y las fuentes de Google pueden necesitar internet.
- KaTeX se incluye localmente en `vendor/katex` para que las fórmulas funcionen sin depender de la red.
- Los documentos y las imágenes se conservan al desinstalar el programa.

## Licencia

MIT © 2026 Guillermo Galindo López. Consulta el archivo [LICENSE](LICENSE).

Incluye KaTeX, distribuido bajo licencia MIT; su licencia está en `vendor/katex/LICENSE`.
