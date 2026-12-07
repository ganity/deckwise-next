Unicode true
Name "DeckWise Next"
OutFile "${OUTPUT}"
Icon "${ICON}"
UninstallIcon "${ICON}"
InstallDir "$LOCALAPPDATA\Programs\DeckWise Next"
RequestExecutionLevel user
SetCompressor /SOLID lzma
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\DeckWise Next"

!macro LockDesktop
  ; This name is shared with desktop-launcher.rs.
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\DeckWiseNextDesktop") p.r0 ?e'
  Pop $1
  StrCmp $0 0 busy
  StrCmp $1 183 busy unlocked
busy:
  SetErrorLevel 1
  MessageBox MB_ICONSTOP|MB_OK "Close DeckWise Next and any other DeckWise Next installer first." /SD IDOK
  Abort
unlocked:
!macroend

Function .onInit
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\DeckWise Next"
  !insertmacro LockDesktop
FunctionEnd

Section
  RMDir /r "$INSTDIR\app.next"
  SetOutPath "$INSTDIR\app.next"
  ClearErrors
  File /r "${PAYLOAD}\*.*"
  IfErrors failed
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  IfErrors failed

  ; Extract first so a failed install leaves the previous application available.
  IfFileExists "$INSTDIR\app\*.*" upgrade
  Goto publish
upgrade:
  RMDir /r "$INSTDIR\app.old"
  ClearErrors
  Rename "$INSTDIR\app" "$INSTDIR\app.old"
  IfErrors failed
publish:
  ClearErrors
  Rename "$INSTDIR\app.next" "$INSTDIR\app"
  IfErrors rollback
  RMDir /r "$INSTDIR\app.old"
  SetOutPath "$INSTDIR\app"
  ClearErrors
  CreateShortCut "$SMPROGRAMS\DeckWise Next.lnk" "$INSTDIR\app\DeckWise Next.exe"
  CreateShortCut "$DESKTOP\DeckWise Next.lnk" "$INSTDIR\app\DeckWise Next.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "DeckWise Next"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\app\DeckWise Next.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  IfErrors failed
  Goto done
rollback:
  Rename "$INSTDIR\app.old" "$INSTDIR\app"
failed:
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\app.next"
  SetErrorLevel 1
  MessageBox MB_ICONSTOP|MB_OK "Installation failed. Close DeckWise Next before trying again." /SD IDOK
  Abort
done:
SectionEnd

Function un.onInit
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\DeckWise Next"
  !insertmacro LockDesktop
FunctionEnd

Section "Uninstall"
  SetOutPath "$TEMP"
  ClearErrors
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\app.next"
  RMDir /r "$INSTDIR\app.old"
  IfFileExists "$INSTDIR\app\*.*" failed
  IfFileExists "$INSTDIR\app.next\*.*" failed
  IfFileExists "$INSTDIR\app.old\*.*" failed
  Delete "$SMPROGRAMS\DeckWise Next.lnk"
  Delete "$DESKTOP\DeckWise Next.lnk"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Goto done
failed:
  SetErrorLevel 1
  MessageBox MB_ICONSTOP|MB_OK "Close DeckWise Next before uninstalling." /SD IDOK
  Abort
done:
SectionEnd
