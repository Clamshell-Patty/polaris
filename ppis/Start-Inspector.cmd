@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Run-PPIS.ps1" -Component Inspector
pause
