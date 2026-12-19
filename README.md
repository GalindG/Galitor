# <img src="assets/galitor.png" width="48" alt=""> Galitor

**Galitor** es un editor y visualizador de Markdown para Windows, ligero y portable, con vista previa en vivo, editor visual, organización por carpetas, temas, matemáticas con KaTeX e inserción de imágenes.

Hecho por **Guillermo Galindo López**.

![Galitor - vista principal](docs/screenshots/01-principal.png)

## Características

- **Markdown + vista previa en vivo** en un diseño dividido.
- **Editor visual** para dar formato sin escribir la sintaxis a mano.
- **Árbol de documentos** con búsqueda, carpetas anidadas y animaciones que respetan la preferencia de movimiento reducido.
- **Modo Presentación** en la vista previa para leer a pantalla completa sin controles. Sal con Esc o doble clic.
- **Índice** para saltar a cualquier título del documento y **modo de concentración** con el botón ⛶. Pulsa Esc para salir.
- **Nuevo** crea documentos y carpetas. Puedes importar archivos y quitar documentos de la biblioteca sin borrar los originales del disco.
- **Borradores locales** en el navegador. Pulsa **Guardar** para escribir los cambios en disco.
- **Exportación disponible en varios formatos**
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
  - Insertar desde el equipo o por URL
  - Ajustar el ancho del 10 al 100 % en la vista previa o en Visual y restaurar el tamaño original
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

1. Descarga el instalador de la última versión publicada desde [Releases](https://github.com/GalindG/Galitor/releases/latest).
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

El lanzador crea la biblioteca en la carpeta **Documentos** del usuario, incluso cuando Windows la ha redirigido a OneDrive.

```text
Documentos\Galitor\
├── bienvenida.md
└── imagenes\
```

La configuración de la aplicación instalada sigue en `%APPDATA%\Galitor\config.json`. Si usabas la ruta predeterminada, la primera apertura copia los documentos y las imágenes anteriores sin borrar originales ni sobrescribir archivos existentes. Las rutas personalizadas se mantienen.

Para escribir en disco usa el lanzador o ejecuta `editor.py`. Al abrir `index.html` directamente, el navegador necesita autorización para escribir en una carpeta.

## Cómo se usa

1. Abre Galitor desde el menú Inicio o el acceso directo del escritorio.
2. Escribe en el panel izquierdo o cambia a **Visual** para editar con formato.
3. Usa **Nuevo** para elegir documento o carpeta y su ubicación. Usa **Abrir carpeta** para cargar una carpeta real del disco o **Importar** para añadir archivos.
4. Pulsa **Guardar** o `Ctrl + S` para guardar el documento actual.
5. Usa **Exportar** para descargar el documento en `.md`, `.html` o `.txt`, o toda la biblioteca en `.json`.
6. Cambia el tema desde el selector de temas de la barra superior.
7. En **Insertar**, elige **Imagen** para abrir un archivo o **Imagen web** para usar una URL. También puedes pegar o arrastrar una imagen.
8. Haz clic en la imagen y mueve el control de ancho. Galitor guarda el tamaño con una etiqueta HTML `<img width="…%">` dentro del Markdown. Algunos lectores externos pueden ignorar el ancho.

### Ejecutar desde el código

También puedes ejecutar Galitor desde el código fuente:

```powershell
python editor.py
```

Se abrirá el servidor local en `http://127.0.0.1:8756/` y el navegador predeterminado. Si vuelves a abrir la misma versión desde esa ubicación, Galitor reutiliza el servidor. Al cerrar la última pestaña o ventana, espera cuatro segundos antes de liberar el puerto para permitir recargas.

## Estructura del proyecto

```text
Galitor/
├── assets/
│   ├── galitor.png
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
pyinstaller --noconfirm --clean --onefile --noconsole `
  --name Galitor --icon assets\ICONOMD.ico `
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
dist\Galitor-Setup-1.1.3.exe
```

## Notas

- Galitor funciona sin conexión para editar y previsualizar. La descarga de imágenes desde URL y las fuentes de Google pueden necesitar internet.
- KaTeX se incluye localmente en `vendor/katex` para que las fórmulas funcionen sin depender de la red.
- Los documentos y las imágenes se conservan al desinstalar el programa.

## Licencia

MIT © 2026 Guillermo Galindo López. Consulta el archivo [LICENSE](LICENSE).

Incluye KaTeX, distribuido bajo licencia MIT; su licencia está en `vendor/katex/LICENSE`.
