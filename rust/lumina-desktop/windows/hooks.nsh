; Tauri NSIS installer hooks (tauri.windows.conf.json → bundle.windows.nsis.installerHooks).
; Put `lumina` on the user's PATH so typing it in cmd / PowerShell / Windows
; Terminal starts a Lumina Code chat (`lumina app` opens the window; bin\lumina.cmd).
; Per-user PATH, no admin needed.
!include "WordFunc.nsh"
!insertmacro WordReplace
!insertmacro un.WordReplace

!macro NSIS_HOOK_POSTINSTALL
  ReadRegStr $0 HKCU "Environment" "Path"
  ; drop any earlier entry first so re-installs never duplicate it
  StrCmp $0 "$INSTDIR\bin" 0 +2
    StrCpy $0 ""
  ${WordReplace} "$0" ";$INSTDIR\bin" "" "+" $0
  ${WordReplace} "$0" "$INSTDIR\bin;" "" "+" $0
  StrCmp $0 "" 0 +3
    WriteRegExpandStr HKCU "Environment" "Path" "$INSTDIR\bin"
    Goto +2
  WriteRegExpandStr HKCU "Environment" "Path" "$0;$INSTDIR\bin"
  SendMessage ${HWND_BROADCAST} ${WM_WININICHANGE} 0 "STR:Environment" /TIMEOUT=5000
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ReadRegStr $0 HKCU "Environment" "Path"
  StrCmp $0 "$INSTDIR\bin" 0 +2
    StrCpy $0 ""
  ${un.WordReplace} "$0" ";$INSTDIR\bin" "" "+" $0
  ${un.WordReplace} "$0" "$INSTDIR\bin;" "" "+" $0
  WriteRegExpandStr HKCU "Environment" "Path" "$0"
  SendMessage ${HWND_BROADCAST} ${WM_WININICHANGE} 0 "STR:Environment" /TIMEOUT=5000
!macroend
