@echo off
setlocal
chcp 65001 >nul

set "src=%~dp0年会抽奖程序源码"
set "dest=%~dp0年会抽奖程序"
set "result=1"

if not exist "%src%\LotteryDesktop.csproj" (
    echo 找不到抽奖程序源码。请把此批处理放在「输出」文件夹中。
    goto finish
)
if not exist "%dest%\LotteryTest.exe" (
    echo 找不到原来的抽奖程序。请检查「年会抽奖程序」文件夹。
    goto finish
)

echo 正在编译抽奖程序……
dotnet build "%src%\LotteryDesktop.csproj" -c Release -r win-x64 --self-contained true --no-restore
if errorlevel 1 (
    echo 编译失败，未替换原程序。
    goto finish
)

copy /y "%src%\bin\Release\net8.0-windows\win-x64\LotteryTest.dll" "%dest%\LotteryTest.dll" >nul
if errorlevel 1 (
    echo 替换失败。请关闭抽奖程序后再试，并检查上面的错误。
    goto finish
)

xcopy "%src%\Web\*" "%dest%\Web\" /E /I /Y /Q >nul
if errorlevel 1 (
    echo 网页文件更新失败，请检查程序目录。
    goto finish
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%src%\Packaging\Verify.ps1" -GenerateFor "%dest%"
if errorlevel 1 goto finish

echo 更新成功。可以从原来的 PPT 按钮启动抽奖程序。
set "result=0"

:finish
pause
exit /b %result%
