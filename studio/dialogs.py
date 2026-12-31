"""Native decisions outside the renderer. Scripts are fixed, data is never code."""
import os
from pathlib import Path
import subprocess
import sys


def dialog(message=None, *, creating=False, exporting=False):
    title = "Choose the parent folder for the new project" if creating else "Open a Capillary project"
    if exporting:
        title = "Choose a folder for the new profile JSON report"
    if sys.platform == "darwin":
        script = """on run argv
            activate
            if count of argv is 0 then
                return POSIX path of (choose folder with prompt (system attribute "STUDIO_PICKER"))
            end if
            display dialog (item 1 of argv) with title "Capillary Studio" buttons {"Cancel", "Continue"} default button "Cancel" cancel button "Cancel" with icon caution
            return "yes"
        end run"""
        command = ["/usr/bin/osascript", "-e", script, *([message] if message else [])]
    elif sys.platform == "win32":
        script = """
        Add-Type -AssemblyName System.Windows.Forms
        [Console]::OutputEncoding = [Text.Encoding]::UTF8
        if ($env:STUDIO_PROMPT) {
          if ([Windows.Forms.MessageBox]::Show($env:STUDIO_PROMPT, 'Capillary Studio',
              'OKCancel', 'Warning', 'Button2') -eq 'OK') { 'yes' }
        } else {
          $picker = New-Object Windows.Forms.FolderBrowserDialog
          $picker.Description = $env:STUDIO_PICKER
          if ($picker.ShowDialog() -eq 'OK') { $picker.SelectedPath }
        }"""
        command = [str(Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"),
               "-NoProfile", "-STA", "-NonInteractive", "-Command", script]
    else:
        command = ["zenity", "--title=" + ("Capillary Studio" if message else title)]
        command += (["--question", "--default-cancel", "--no-markup", "--text", message]
                if message else ["--file-selection", "--directory"])
    result = run_dialog(command, message, title)
    return "yes" if result is not None and message and sys.platform.startswith("linux") else result or None


def run_dialog(command, message, title=""):
    result = subprocess.run(command, env=dict(os.environ, STUDIO_PROMPT=message or "", STUDIO_PICKER=title),
                        capture_output=True, encoding="utf-8")
    if result.returncode:
        if result.returncode == 1 and (sys.platform != "darwin" or "-128" in result.stderr):
            return None
        raise ValueError("Cannot open the native dialog. Check desktop access and dialog dependencies.")
    return result.stdout.removesuffix("\n")


def choose_database():
    title = "Allow Studio to browse a local SQLite file read-only"
    if sys.platform == "darwin":
        command = ["/usr/bin/osascript", "-e", f'activate\nPOSIX path of (choose file with prompt "{title}")']
    elif sys.platform == "win32":
        script = """
        Add-Type -AssemblyName System.Windows.Forms
        [Console]::OutputEncoding = [Text.Encoding]::UTF8
        $picker = New-Object Windows.Forms.OpenFileDialog
        $picker.Title = $env:STUDIO_PROMPT
        if ($picker.ShowDialog() -eq 'OK') { $picker.FileName }
        """
        command = [str(Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"),
                   "-NoProfile", "-STA", "-NonInteractive", "-Command", script]
    else:
        command = ["zenity", "--file-selection", "--title=" + title]
    return run_dialog(command, title)
