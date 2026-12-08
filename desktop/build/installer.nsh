; Put `lumina` on the user's PATH so typing it in cmd / PowerShell / Windows
; Terminal starts a Lumina Code chat (`lumina app` opens the window; build/bin/lumina.cmd,
; shipped as resources\bin). Per-user PATH, no admin needed.
!include "WordFunc.nsh"
!insertmacro WordReplace
!insertmacro un.WordReplace

!macro customInstall
  ReadRegStr $0 HKCU "Environment" "Path"
  ; drop any earlier entry first so re-installs never duplicate it
  ${WordReplace} "$0" ";$INSTDIR\resources\bin" "" "+" $0
  ${WordReplace} "$0" "$INSTDIR\resources\bin;" "" "+" $0
  StrCmp $0 "" 0 +3
    WriteRegExpandStr HKCU "Environment" "Path" "$INSTDIR\resources\bin"
    Goto +2
  WriteRegExpandStr HKCU "Environment" "Path" "$0;$INSTDIR\resources\bin"
  SendMessage ${HWND_BROADCAST} ${WM_WININICHANGE} 0 "STR:Environment" /TIMEOUT=5000
!macroend

!macro customUnInstall
  ReadRegStr $0 HKCU "Environment" "Path"
  ${un.WordReplace} "$0" ";$INSTDIR\resources\bin" "" "+" $0
  ${un.WordReplace} "$0" "$INSTDIR\resources\bin;" "" "+" $0
  WriteRegExpandStr HKCU "Environment" "Path" "$0"
  SendMessage ${HWND_BROADCAST} ${WM_WININICHANGE} 0 "STR:Environment" /TIMEOUT=5000
!macroend
