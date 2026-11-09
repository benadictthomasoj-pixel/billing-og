; ==============================================================================
; ONAM Windows NSIS Custom Setup Script
; File: build/installer.nsh
; ==============================================================================
; Provides standard assisted installer wizard pages:
; 1. MUI_PAGE_WELCOME - Setup welcome screen with branding
; ==============================================================================

!macro customWelcomePage
  !insertmacro MUI_PAGE_WELCOME
!macroend

