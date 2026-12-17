@echo off
cd /d "%~dp0"
node scripts/sql-local.mjs
if errorlevel 1 pause
