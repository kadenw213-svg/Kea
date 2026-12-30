; Kea starts with Windows (the service sets that itself). Removing Kea takes that entry out again.
!macro customUnInstall
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Kea Connector"
!macroend
