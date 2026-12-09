@echo off
echo ===================================================
echo Starting Universal Migration Engine (Local Dev Mode)
echo ===================================================

echo.
echo Starting FastAPI Backend on http://127.0.0.1:8000 ...
start "Fluxline Backend" cmd /k "cd /d "%~dp0" && call backend\venv\Scripts\activate.bat && python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload"

echo Starting React Frontend on http://localhost:5173 ...
start "Fluxline Frontend" cmd /k "cd /d "%~dp0frontend" && npm run dev"

echo.
echo Both services launched in separate windows!
echo - Frontend: http://localhost:5173
echo - Backend:  http://127.0.0.1:8000
echo - API Docs: http://127.0.0.1:8000/docs
echo.
pause
