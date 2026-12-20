@echo off
chcp 65001 >nul
title Jellyseerr Media Manager - Port 5050
cd /d "%~dp0"

echo ==================================================
echo    Demarrage de Jellyseerr Media Manager
echo ==================================================
echo.

:: Libere le port 5050 si une ancienne instance tourne deja
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":5050 " ^| findstr "LISTENING"') do (
    echo [INFO] Arret de l'ancienne instance sur le port 5050 (PID %%a)...
    taskkill /F /PID %%a >nul 2>&1
)

:: Ouvre automatiquement le navigateur apres 3 secondes
start "" cmd /c "timeout /t 3 /nobreak >nul && start http://localhost:5050"

if exist "dist\server.cjs" (
    echo [INFO] Lancement en mode production (node dist\server.cjs)...
    set NODE_ENV=production
    node dist/server.cjs
) else (
    echo [INFO] Build absent, lancement en mode developpement (npm run dev)...
    call npm run dev
)

echo.
echo [INFO] Le serveur s'est arrete.
pause
