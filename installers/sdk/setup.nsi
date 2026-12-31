Unicode true
RequestExecutionLevel user
ManifestSupportedOS all
SetCompressor /SOLID lzma
SetDateSave off
!include "x64.nsh"
!include "WinMessages.nsh"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Dgtlss.Capillary"
!define ROOT "$LOCALAPPDATA\Programs\CapillarySDK"
Name "Capillary SDK ${VERSION}"
OutFile "capillary-sdk.exe"
InstallDir "${ROOT}"
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

Function .onInit
  ${IfNot} ${IsNativeAMD64}
    MessageBox MB_ICONSTOP|MB_OK "Capillary requires x64 Windows." /SD IDOK
    Abort
  ${EndIf}
  StrCpy $INSTDIR "${ROOT}"
  IfFileExists "$INSTDIR\*.*" 0 ready
    MessageBox MB_ICONSTOP|MB_OK "Uninstall Capillary SDK and move any remaining files from $INSTDIR first." /SD IDOK
    Abort
  ready:
FunctionEnd

!macro UpdatePath mode
  InitPluginsDir
  File "/oname=$PLUGINSDIR\path.ps1" "path.ps1"
  StrCpy $0 1
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\path.ps1" -Sdk "$INSTDIR\sdk" ${mode}' $0
  IfErrors failed
  StrCmp $0 0 0 failed
  SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=3000
!macroend

Section
  SetRegView 64
  SetOverwrite off
  ClearErrors
  SetOutPath "$INSTDIR\sdk"
  File /r "payload\*"
  SetOutPath "$TEMP"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "Capillary SDK"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "Publisher" "Nathan Langer"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  IfErrors failed
  !insertmacro UpdatePath ""
  Goto done
  failed:
    DeleteRegKey HKCU "${KEY}"
    Delete "$INSTDIR\Uninstall.exe"
    !include "remove.nsh"
    RMDir "$INSTDIR"
    MessageBox MB_ICONSTOP|MB_OK "Check Python 3.9+ and your user PATH before retrying installation." /SD IDOK
    SetErrorLevel 1
    Abort
  done:
SectionEnd

Section "Uninstall"
  SetRegView 64
  StrCpy $INSTDIR "${ROOT}"
  SetOutPath "$TEMP"
  ClearErrors
  !insertmacro UpdatePath "-Remove"
  !include "remove.nsh"
  DeleteRegKey HKCU "${KEY}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Goto done
  failed:
    MessageBox MB_ICONSTOP|MB_OK "Could not update your user PATH." /SD IDOK
    SetErrorLevel 1
    Abort
  done:
SectionEnd
