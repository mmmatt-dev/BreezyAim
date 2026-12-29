; The Windows installer, for Inno Setup 6. tools/package.py runs this and says which Version it is.
; It installs for this user only, so it asks for no permission and the game can update its own file.
[Setup]
AppId={{6B2F0C7E-3A51-4D0B-9C0E-52B1B7A7E4D9}
AppName=BreezyAim
AppVersion={#Version}
AppPublisher=BreezyAim
; The game updates itself without the installer, so a version here would soon be wrong.
UninstallDisplayName=BreezyAim
UninstallDisplayIcon={app}\BreezyAim.exe
VersionInfoVersion={#Version}
DefaultDirName={autopf}\BreezyAim
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
DisableDirPage=yes
DisableProgramGroupPage=yes
SetupIconFile=..\..\assets\icon.ico
SourceDir=.
OutputDir=..\..\build\package
OutputBaseFilename=BreezyAim-Setup-{#Version}
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
; Explorer learns about `.breezy` at once.
ChangesAssociations=yes

[Tasks]
Name: desktop; Description: "Add an icon to the desktop"; Flags: unchecked

[Files]
Source: "..\..\build\windows\BreezyAim.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\THIRD-PARTY-NOTICES.md"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\BreezyAim"; Filename: "{app}\BreezyAim.exe"
Name: "{autodesktop}\BreezyAim"; Filename: "{app}\BreezyAim.exe"; Tasks: desktop

[Registry]
; Links from the website's leaderboards. `open` takes one word, so a link can't add options.
Root: HKCU; Subkey: "Software\Classes\breezyaim"; ValueType: string; ValueData: "URL:BreezyAim"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\breezyaim"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\breezyaim\DefaultIcon"; ValueType: string; ValueData: "{app}\BreezyAim.exe,0"
Root: HKCU; Subkey: "Software\Classes\breezyaim\shell\open\command"; ValueType: string; ValueData: """{app}\BreezyAim.exe"" open ""%1"""
; Replays and scenario groups that players send each other. `keep_registered` in src/update.blood writes the same for games installed before this.
Root: HKCU; Subkey: "Software\Classes\.breezy"; ValueType: string; ValueData: "BreezyAim.Replay"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\BreezyAim.Replay"; ValueType: string; ValueData: "BreezyAim file"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\BreezyAim.Replay\DefaultIcon"; ValueType: string; ValueData: "{app}\BreezyAim.exe,0"
Root: HKCU; Subkey: "Software\Classes\BreezyAim.Replay\shell\open\command"; ValueType: string; ValueData: """{app}\BreezyAim.exe"" open ""%1"""

[Run]
Filename: "{app}\BreezyAim.exe"; Description: "Open BreezyAim"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; What an update of the game leaves beside it.
Type: files; Name: "{app}\BreezyAim.old.exe"
Type: files; Name: "{app}\BreezyAim.new.exe"
