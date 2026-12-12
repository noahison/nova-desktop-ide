; Optional data removal. Program files are always removed by NSIS.
; App data and downloaded models are deleted only after an explicit Yes.
!macro customUnInstall
  MessageBox MB_YESNO|MB_ICONQUESTION "NOVA Desktop IDE entfernen.$\n$\nSollen App-Daten und Diagnose-Logs gelöscht werden?$\n$\nJa = Profil, SQLite und Logs löschen$\nNein = Profil behalten" IDYES novaRemoveData IDNO novaAskModels
  novaRemoveData:
    RMDir /r "$APPDATA\NOVA Desktop IDE"
    RMDir /r "$APPDATA\Local Agent Command Center"
  novaAskModels:
  MessageBox MB_YESNO|MB_ICONQUESTION "Sollen heruntergeladene Modelle unter %USERPROFILE%\.nova ebenfalls gelöscht werden?$\n$\nJa = Modelle löschen$\nNein = Modelle behalten" IDYES novaRemoveModels IDNO novaUninstallDone
  novaRemoveModels:
    RMDir /r "$PROFILE\.nova"
  novaUninstallDone:
!macroend
