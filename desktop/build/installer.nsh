; Windows "Open with" and Settings > Default apps (PearOffice TODO, 2026-12-04).
; PearOffice is offered for the office types the phones take (app.json), and
; never made the default: no ".ext" default value is written, so whatever
; opens these files today keeps opening them until the person picks
; PearOffice. The file arrives as the first argument (desktop/main.js fileIn).
; Uninstalling takes every value back out.

!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Classes\PearOffice.File" "" "PearOffice file"
  WriteRegStr SHELL_CONTEXT "Software\Classes\PearOffice.File\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\PearOffice.File\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}" "FriendlyAppName" "PearOffice"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr SHELL_CONTEXT "Software\Classes\.xlsx\OpenWithProgids" "PearOffice.File" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".xlsx" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\.xls\OpenWithProgids" "PearOffice.File" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".xls" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\.ods\OpenWithProgids" "PearOffice.File" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".ods" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\.csv\OpenWithProgids" "PearOffice.File" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".csv" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\.tsv\OpenWithProgids" "PearOffice.File" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".tsv" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\.docx\OpenWithProgids" "PearOffice.File" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".docx" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\.odt\OpenWithProgids" "PearOffice.File" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".odt" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\.md\OpenWithProgids" "PearOffice.File" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".md" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\.pptx\OpenWithProgids" "PearOffice.File" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".pptx" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\.odp\OpenWithProgids" "PearOffice.File" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".odp" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\.pdf\OpenWithProgids" "PearOffice.File" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".pdf" ""
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  DeleteRegKey SHELL_CONTEXT "Software\Classes\PearOffice.File"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.xlsx\OpenWithProgids" "PearOffice.File"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.xls\OpenWithProgids" "PearOffice.File"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.ods\OpenWithProgids" "PearOffice.File"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.csv\OpenWithProgids" "PearOffice.File"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.tsv\OpenWithProgids" "PearOffice.File"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.docx\OpenWithProgids" "PearOffice.File"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.odt\OpenWithProgids" "PearOffice.File"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.md\OpenWithProgids" "PearOffice.File"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.pptx\OpenWithProgids" "PearOffice.File"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.odp\OpenWithProgids" "PearOffice.File"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.pdf\OpenWithProgids" "PearOffice.File"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
