Unicode true
RequestExecutionLevel user
ManifestSupportedOS all
SetCompressor /SOLID lzma
!include "x64.nsh"
!include "app.nsh"
!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APPID}"
!define DEST "$LOCALAPPDATA\Programs\${APPID}"
!define LINK "$SMPROGRAMS\${APPID}\${APPNAME}.lnk"
Name "${APPNAME} ${VERSION}"
OutFile "package.exe"
InstallDir "${DEST}"
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
!ifdef SIGN
  !uninstfinalize 'cmd.exe /d /c sign.cmd "%1"' = 0
!endif

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP|MB_OK "This app requires 64-bit Windows." /SD IDOK
    Abort
  ${EndIf}
  ; Ignore /D overrides. Never install over an existing directory.
  StrCpy $INSTDIR "${DEST}"
  IfFileExists "$INSTDIR\*.*" 0 ready
    MessageBox MB_ICONSTOP|MB_OK "Remove the previous installation at $INSTDIR first." /SD IDOK
    Abort
  ready:
  MessageBox MB_YESNO|MB_ICONQUESTION "Install ${APPNAME} for your user account?" /SD IDYES IDYES +2
    Abort
FunctionEnd

Section "Install"
  SetShellVarContext current
  SetRegView 64
  ClearErrors
  SetOutPath "$INSTDIR"
  File /r "payload\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateDirectory "$SMPROGRAMS\${APPID}"
  CreateShortcut "${LINK}" "$INSTDIR\${APPNAME}.exe"
  WriteRegStr HKCU "${REGKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${REGKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${REGKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${REGKEY}" "DisplayIcon" "$INSTDIR\${APPNAME}.exe"
  WriteRegStr HKCU "${REGKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${REGKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${REGKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${REGKEY}" "NoRepair" 1
  IfErrors 0 done
    MessageBox MB_ICONSTOP|MB_OK "Installation could not be completed." /SD IDOK
    Abort
  done:
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  SetRegView 64
  StrCpy $INSTDIR "${DEST}"
  ; If the app is running, stop before removing its resources.
  ClearErrors
  Delete "$INSTDIR\${APPNAME}.exe"
  IfErrors failed
  ; Remove only files from this build. Leave user-created files alone.
  !include "remove.nsh"
  Goto removed
  failed:
    MessageBox MB_ICONSTOP|MB_OK "Close ${APPNAME} and try again." /SD IDOK
    Abort
  removed:
  Delete "${LINK}"
  RMDir "$SMPROGRAMS\${APPID}"
  DeleteRegKey HKCU "${REGKEY}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
