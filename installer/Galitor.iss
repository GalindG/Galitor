#define MyAppName "Galitor"
#define MyAppVersion "1.0.0"
#define MyAppPublisher "Guillermo Galindo López"
#define MyAppURL "https://github.com/GalindG/Galitor"
#define MyAppExeName "Galitor.exe"

[Setup]
AppId={{5B0A9C2E-7E7D-4F3B-9F3A-2D4C6B8E1A21}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
DefaultDirName={localappdata}\Programs\Galitor
DefaultGroupName=Galitor
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=Galitor-Setup-1.0.0
SetupIconFile=ICONOMD.ico
UninstallDisplayIcon={app}\Galitor.exe
UninstallDisplayName=Galitor
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=yes
RestartApplications=no
VersionInfoVersion=1.0.0.0
VersionInfoProductName=Galitor
VersionInfoProductVersion=1.0.0

[Languages]
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"

[Tasks]
Name: "desktopicon"; Description: "Crear un acceso directo en el escritorio"; GroupDescription: "Accesos directos:"

[Files]
Source: "..\dist\Galitor.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\index.html"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\styles.css"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\app.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\assets\ICONOMD.ico"; DestDir: "{app}\assets"; Flags: ignoreversion
Source: "..\vendor\*"; DestDir: "{app}\vendor"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\DOCUMENTOS\bienvenida.md"; DestDir: "{userappdata}\Galitor\DOCUMENTOS"; Flags: onlyifdoesntexist uninsneveruninstall
Source: "..\DOCUMENTOS\manifest.json"; DestDir: "{userappdata}\Galitor\DOCUMENTOS"; Flags: onlyifdoesntexist uninsneveruninstall

[Icons]
Name: "{group}\Galitor"; Filename: "{app}\Galitor.exe"; IconFilename: "{app}\Galitor.exe"; WorkingDir: "{app}"
Name: "{group}\Desinstalar Galitor"; Filename: "{uninstallexe}"; IconFilename: "{app}\Galitor.exe"
Name: "{autodesktop}\Galitor"; Filename: "{app}\Galitor.exe"; IconFilename: "{app}\Galitor.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\Galitor.exe"; Description: "Iniciar Galitor"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM Galitor.exe"; Flags: runhidden; RunOnceId: "CerrarGalitor"
