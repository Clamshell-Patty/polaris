@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Restart-PPIS.ps1" -Action Start -Component Assembly
