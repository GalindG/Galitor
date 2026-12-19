@echo off
cd /d "%~dp0"
if exist "Galitor.exe" (
    start "" "Galitor.exe"
    exit /b 0
)
where py >nul 2>nul
if %errorlevel% equ 0 (
    py editor.py
    exit /b 0
)
where python >nul 2>nul
if %errorlevel% equ 0 (
    python editor.py
    exit /b 0
)
echo No se encontro Galitor.exe ni Python.
pause
