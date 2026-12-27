; Quidtill-Setup.exe. build.sh gives VERSION, NUMBER, ROOT, HERE and OUT.
; Without questions (help from afar, and the build's own check):
;   Quidtill-Setup.exe /S [/TILLONLY=on|off]
Unicode true
ManifestDPIAware true
ManifestSupportedOS Win10
RequestExecutionLevel admin
SetCompressor /SOLID lzma
Name "Quidtill"
OutFile "${OUT}"
InstallDir "$PROGRAMFILES64\Quidtill"
BrandingText "Quidtill ${VERSION}"
VIProductVersion "${NUMBER}"
VIAddVersionKey ProductName "Quidtill"
VIAddVersionKey CompanyName "Une Solutions"
VIAddVersionKey FileDescription "Quidtill till"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey LegalCopyright "Une Solutions"

!include MUI2.nsh
!include LogicLib.nsh
!include nsDialogs.nsh
!include x64.nsh
!include WinVer.nsh
!include FileFunc.nsh

!define UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\Quidtill"
!define MUI_ICON "${HERE}\quidtill.ico"
!define MUI_UNICON "${HERE}\quidtill.ico"
!define MUI_ABORTWARNING
Page custom askUse keepUse
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "Quidtill is ready"
!define MUI_FINISHPAGE_TEXT "The till opens in a moment. The first time it shows a code: type it in Named Devices."
!define MUI_FINISHPAGE_TEXT_REBOOT "Restart the computer: it then opens as a till. The first time it shows a code: type it in Named Devices."
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE English

Var TillOnly ; on, off, or keep (an update)
Var Platform
Var Choice
Var First

Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP "Quidtill needs Windows 10 or 11 (64-bit)." /SD IDOK
    Abort
  ${EndIf}
  SetRegView 64
  SetShellVarContext all
  StrCpy $First yes
  ReadRegStr $0 HKLM "SOFTWARE\Quidtill" "TillOnly"
  ${If} $0 != ""
    StrCpy $First no
  ${EndIf}
  ReadRegStr $0 HKLM "SOFTWARE\Quidtill" "Folder"
  ${If} $0 != ""
    StrCpy $INSTDIR $0
  ${EndIf}
  ${If} $First == yes
    StrCpy $TillOnly on
  ${Else}
    StrCpy $TillOnly keep
  ${EndIf}
  ; For the build's own check, as on Linux.
  ReadEnvStr $0 QUIDTILL_PLATFORM
  ${If} $0 != ""
    StrCpy $Platform '--platform "$0"'
  ${EndIf}
  ${GetParameters} $1
  ClearErrors
  ${GetOptions} $1 "/TILLONLY=" $0
  ${IfNot} ${Errors}
    StrCpy $TillOnly $0
  ${EndIf}
FunctionEnd

Function askUse
  ${If} $First != yes
    Abort ; an update asks nothing
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "Quidtill" "What is this computer for?"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateRadioButton} 0 10u 100% 12u "Only a till (best for a shop counter)"
  Pop $Choice
  ${NSD_CreateLabel} 12u 24u -12u 34u "It opens as a till when it is turned on, with no Windows screen and no password. For Windows itself: Ctrl+Alt+Del, Sign out, and choose your own account."
  Pop $0
  ${NSD_CreateRadioButton} 0 68u 100% 12u "A till, and other things too"
  Pop $1
  ${NSD_CreateLabel} 12u 82u -12u 34u "Windows stays as it is. Quidtill opens when you sign in, and has an icon on the desktop. To close it: Device settings, Go to Windows."
  Pop $0
  ${If} $TillOnly == off
    ${NSD_Check} $1
  ${Else}
    ${NSD_Check} $Choice
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function keepUse
  ${NSD_GetState} $Choice $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $TillOnly on
  ${Else}
    StrCpy $TillOnly off
  ${EndIf}
FunctionEnd

Section
  SetRegView 64
  SetShellVarContext all
  ${If} ${FileExists} "$INSTDIR\quidtill.exe"
    DetailPrint "Closing the till"
    nsExec::ExecToLog '"$INSTDIR\quidtill.exe" stop-all'
    Pop $0
    RMDir /r "$INSTDIR\pg"
    RMDir /r "$INSTDIR\till"
    RMDir /r "$INSTDIR\net"
  ${EndIf}
  SetOutPath "$INSTDIR"
  File /r "${ROOT}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKLM "${UNINSTALL}" DisplayName "Quidtill"
  WriteRegStr HKLM "${UNINSTALL}" DisplayVersion "${VERSION}"
  WriteRegStr HKLM "${UNINSTALL}" Publisher "Une Solutions"
  WriteRegStr HKLM "${UNINSTALL}" DisplayIcon "$INSTDIR\quidtill.ico"
  WriteRegStr HKLM "${UNINSTALL}" UninstallString '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKLM "${UNINSTALL}" QuietUninstallString '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKLM "${UNINSTALL}" NoModify 1
  WriteRegDWORD HKLM "${UNINSTALL}" NoRepair 1
  CreateShortcut "$SMPROGRAMS\Quidtill.lnk" "$INSTDIR\QuidtillService.exe" "session" "$INSTDIR\quidtill.ico"
  CreateShortcut "$DESKTOP\Quidtill.lnk" "$INSTDIR\QuidtillService.exe" "session" "$INSTDIR\quidtill.ico"
  DetailPrint "Making this computer a till (the first time takes a minute or two)"
  nsExec::ExecToLog '"$INSTDIR\quidtill.exe" install --version "${VERSION}" --till-only $TillOnly $Platform'
  Pop $0
  ${If} $0 != 0
    SetDetailsView show
    SetErrorLevel 2
    MessageBox MB_ICONSTOP "Quidtill did not start. The list in this window says why." /SD IDOK
    Abort "Quidtill did not start"
  ${EndIf}
  ${If} $TillOnly == on
    SetRebootFlag true
  ${EndIf}
SectionEnd

Function un.onInit
  SetRegView 64
  SetShellVarContext all
FunctionEnd

Section Uninstall
  SetRegView 64
  SetShellVarContext all
  nsExec::ExecToLog '"$INSTDIR\quidtill.exe" uninstall'
  Pop $0
  Delete "$SMPROGRAMS\Quidtill.lnk"
  Delete "$DESKTOP\Quidtill.lnk"
  RMDir /r "$INSTDIR\pg"
  RMDir /r "$INSTDIR\till"
  RMDir /r "$INSTDIR\net"
  Delete "$INSTDIR\quidtill.exe"
  Delete "$INSTDIR\QuidtillService.exe"
  Delete "$INSTDIR\quidtill.ico"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKLM "${UNINSTALL}"
  DetailPrint "The till's sales are kept in $APPDATA\Quidtill"
SectionEnd
