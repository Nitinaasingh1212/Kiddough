@echo off
rem Keeps the website Mails screen in step with the ops mailbox. Leave this window open; close it to stop.
cd /d "%~dp0"
py watch.py %*
pause
