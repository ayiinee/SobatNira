@echo off
setlocal
python --version >nul 2>&1 && goto :python
py -3 --version >nul 2>&1 && goto :py
"%LOCALAPPDATA%\Python\bin\python.exe" --version >nul 2>&1 && goto :local_python

echo Python 3 tidak ditemukan. Pasang Python 3 atau tambahkan instalasinya ke PATH. >&2
exit /b 1

:python
python "%~dp0tools\dev_mobile.py" %*
exit /b %errorlevel%

:py
py -3 "%~dp0tools\dev_mobile.py" %*
exit /b %errorlevel%

:local_python
"%LOCALAPPDATA%\Python\bin\python.exe" "%~dp0tools\dev_mobile.py" %*
exit /b %errorlevel%
