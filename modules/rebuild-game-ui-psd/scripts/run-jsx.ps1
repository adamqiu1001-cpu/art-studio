# run-jsx.ps1 - run a JSX file in Photoshop on Windows, without dialogs.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File run-jsx.ps1 <script.jsx> [arg1 arg2 ...]
#
# The script reads its arguments from the global array __jsxArgs.
# Prints "RESULT: <value returned by the script>" and exits 0, or "ERROR: ..." and exits 1.
# Exit 2 means Photoshop could not be reached.
#
# ASCII only: Windows PowerShell 5.1 reads a file without a BOM in the system code page.

param(
    [Parameter(Mandatory = $true, Position = 0)][string]$Script,
    [Parameter(ValueFromRemainingArguments = $true)][string[]]$ScriptArgs
)

$ErrorActionPreference = 'Stop'

function ConvertTo-JsString([string]$Value) {
    return (ConvertTo-Json -InputObject $Value -Compress).Replace([string][char]0x2028, '\u2028').Replace([string][char]0x2029, '\u2029')
}

try {
    $path = (Resolve-Path -LiteralPath $Script).Path
} catch {
    Write-Host "ERROR: script not found: $Script"
    exit 1
}

$list = @()
if ($ScriptArgs) {
    foreach ($a in $ScriptArgs) { $list += (ConvertTo-JsString $a) }
}

$code = '$.global.__jsxArgs=[' + ($list -join ',') + '];var __r;' +
        'try{__r=$.evalFile(new File(' + (ConvertTo-JsString $path) + '));if(__r instanceof Error) throw __r;}' +
        'finally{$.global.__jsxArgs=undefined;}String(__r);'

try {
    $photoshop = New-Object -ComObject Photoshop.Application
} catch {
    Write-Host "ERROR: cannot reach Photoshop through COM: $($_.Exception.Message)"
    exit 2
}

try {
    $result = $photoshop.DoJavaScript($code)
    Write-Host "RESULT: $result"
    exit 0
} catch {
    Write-Host "ERROR: $($_.Exception.Message)"
    exit 1
}
