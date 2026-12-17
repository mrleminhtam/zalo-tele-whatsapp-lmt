' Chay ngam hoan toan khong hien cua so cmd (dieu khien 100% qua Web UI http://127.0.0.1:3801)
Set WshShell = CreateObject("WScript.Shell")
scriptDir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = scriptDir
WshShell.Run "cmd.exe /c """ & scriptDir & "\start-manager.bat""", 0, False
