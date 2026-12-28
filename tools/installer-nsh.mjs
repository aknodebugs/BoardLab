// Zusatz für den Installer (NSIS): prüft nach dem Kopieren, ob das Programm wirklich ersetzt wurde.
// Die Vorlage von electron-builder (extractAppPackage.nsh) überschreibt nach fünf vergeblichen Versuchen im stillen Lauf ohne
// Fehlerprüfung. Hält dann noch ein Prozess BoardLab.exe offen, bleibt die alte Datei neben der neuen app.asar liegen, und die
// Installation gilt als gelungen. Eingebunden von tools/dist.mjs.

/** Name wie INCOMPLETE_FILE in src/update/core.ts */
const MARK = '$INSTDIR\\resources\\update-unvollstaendig.txt'
/** So oft wird bei einer alten Datei neu entpackt */
const TRIES = 5

/**
 * Dateiversion der exe: Windows kennt dort nur Zahlen. Eine Vorabkennung wird zur vierten („0.15.3-rc.2" → 0.15.3.2);
 * „3-rc" läse electron-builder sonst als 0.
 */
export function fileVersion(version) {
  const m = /^(\d+\.\d+\.\d+)(?:-(.+))?$/.exec(version)
  if (!m) throw new Error('Unbrauchbare Version: ' + version)
  return m[2] ? `${m[1]}.${/\d+$/.exec(m[2])?.[0] ?? 1}` : m[1]
}
/** Text der Einbindung */
export function installerInclude(version) {
  const want = [...fileVersion(version).split('.'), '0'].slice(0, 4).join('.')
  return `!macro customInstall
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  StrCpy $R4 0
  \${Do}
    StrCpy $R3 ""
    ClearErrors
    GetDLLVersion "$INSTDIR\\\${APP_EXECUTABLE_FILENAME}" $R0 $R1
    \${IfNot} \${Errors}
      IntOp $R2 $R0 >> 16
      IntOp $R0 $R0 & 0xFFFF
      IntOp $R5 $R1 & 0xFFFF
      IntOp $R1 $R1 >> 16
      StrCpy $R3 "$R2.$R0.$R1.$R5"
    \${EndIf}
    \${If} $R3 == "${want}"
    \${OrIf} $R4 >= ${TRIES}
      \${ExitDo}
    \${EndIf}
    IntOp $R4 $R4 + 1
    !insertmacro KILL_PROCESS "\${APP_EXECUTABLE_FILENAME}" 1
    Sleep 2000
    SetOutPath $INSTDIR
    Nsis7z::Extract "$PLUGINSDIR\\app-$packageArch.7z"
  \${Loop}
  \${If} $R3 == "${want}"
    Delete "${MARK}"
    ClearErrors
  \${Else}
    FileOpen $R0 "${MARK}" w
    FileWrite $R0 "${version}"
    FileClose $R0
    SetErrorLevel 2
    MessageBox MB_OK|MB_ICONSTOP "\${APP_EXECUTABLE_FILENAME} ließ sich nicht ersetzen, weil ein anderes Programm die Datei offen hält (zum Beispiel ein Virenscanner oder Claude). Bitte diese Programme schließen und den Installer noch einmal starten." /SD IDOK
    # Still geht es weiter: BoardLab startet wie gewünscht neu und zeigt den Fehlschlag selbst
    \${IfNot} \${Silent}
      Quit
    \${EndIf}
  \${EndIf}
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
!macroend
`
}
